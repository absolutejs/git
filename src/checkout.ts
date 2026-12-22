import { lstat, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  gitFailureKind,
  recordGitProblem,
  recordGitSuccess,
  type GitFailureKind,
} from "./healthLog";
import { GitIngestionError, parseGitRevision, type GitRevision } from "./index";

const DEFAULT_MAX_BYTES = 536_870_912;
const DEFAULT_MAX_FILES = 100_000;
const ERROR_LIMIT = 1_000;
/* A transfer slower than this many bytes a second for this long is stalled:
 * git gives up instead of hanging, while a big repository still clones. */
const LOW_SPEED_BYTES = 1_000;
const LOW_SPEED_SECONDS = 60;

/** What a checkout failure means, as `reason`: refused credentials, the
 *  repository or commit is gone (deleted, or force-pushed away), the host
 *  can't be reached, the transfer stalled, the disk is full, the source is
 *  over its limits or holds an unsafe entry, or it was cancelled. */
export type GitCheckoutFailure =
  | Extract<
      GitFailureKind,
      | "credentials"
      | "missing"
      | "down"
      | "timeout"
      | "full"
      | "limits"
      | "unsafe"
      | "configuration"
      | "error"
    >
  | "cancelled";

export class GitCheckoutError extends GitIngestionError {
  readonly reason: GitCheckoutFailure;

  constructor(message: string, reason: GitCheckoutFailure, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "GitCheckoutError";
    this.reason = reason;
  }
}

/* What git's own words say. Its messages are stable across versions and
 * hosts (the HTTP status is quoted for smart HTTP). */
const GIT_WORDS: ReadonlyArray<[RegExp, GitCheckoutFailure]> = [
  [/No space left|Disk quota exceeded/iu, "full"],
  [
    /Authentication failed|could not read (Username|Password)|Invalid username or password|Access denied|terminal prompts disabled|returned error: 40[13]/iu,
    "credentials",
  ],
  [
    /Repository not found|repository '[^']*' not found|couldn't find remote ref|not our ref|unadvertised object|does not appear to be a git repository|returned error: 404/iu,
    "missing",
  ],
  [/Operation too slow|timed out/iu, "timeout"],
  [
    /Could not resolve host|Failed to connect|Connection (refused|reset)|unable to access|returned error: 5\d\d|early EOF|RPC failed/iu,
    "down",
  ],
];

const failureOfGit = (stderr: string): GitCheckoutFailure =>
  GIT_WORDS.find(([pattern]) => pattern.test(stderr))?.[1] ?? "error";

export type GitCheckout = {
  bytes: number;
  dispose: () => Promise<void>;
  files: number;
  revision: GitRevision;
  sourceRoot: string;
};

type RunOptions = {
  cwd: string;
  env?: Record<string, string>;
  signal?: AbortSignal;
};

type Run = (
  command: readonly string[],
  options: RunOptions,
) => Promise<{ exitCode: number; stderr: string; stdout: string }>;

const defaultRun: Run = async (command, options) => {
  const process = Bun.spawn([...command], {
    cwd: options.cwd,
    env: { ...processEnv(), ...options.env },
    stderr: "pipe",
    stdout: "pipe",
  });
  const abort = () => process.kill();
  options.signal?.addEventListener("abort", abort, { once: true });
  try {
    const [exitCode, stderr, stdout] = await Promise.all([
      process.exited,
      new Response(process.stderr).text(),
      new Response(process.stdout).text(),
    ]);

    return { exitCode, stderr, stdout };
  } finally {
    options.signal?.removeEventListener("abort", abort);
  }
};

const processEnv = () =>
  Object.fromEntries(
    Object.entries(Bun.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );

const cancelled = (signal: AbortSignal) =>
  new GitCheckoutError(
    "Git checkout was cancelled",
    "cancelled",
    signal.reason,
  );

const runGit = async (
  run: Run,
  args: readonly string[],
  options: RunOptions,
) => {
  if (options.signal?.aborted) throw cancelled(options.signal);
  let result: Awaited<ReturnType<Run>>;
  try {
    result = await run(["git", ...args], options);
  } catch (error) {
    // git itself didn't start: not installed, or no room to spawn it.
    const kind = gitFailureKind(error);
    throw new GitCheckoutError(
      `git ${args[0]} could not run`,
      kind === "full" || kind === "permission" ? "full" : "configuration",
      error,
    );
  }
  // Killed because the caller gave up, not because git failed.
  if (options.signal?.aborted) throw cancelled(options.signal);
  if (result.exitCode !== 0)
    throw new GitCheckoutError(
      `git ${args[0]} failed (${result.exitCode}): ${result.stderr.slice(0, ERROR_LIMIT)}`,
      failureOfGit(result.stderr),
    );

  return result.stdout.trim();
};

const measureCheckout = async (
  root: string,
  limits: { maxBytes: number; maxFiles: number },
) => {
  let bytes = 0;
  let files = 0;
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory)) {
      const target = path.join(directory, entry);
      const stats = await lstat(target);
      if (stats.isSymbolicLink() || (!stats.isDirectory() && !stats.isFile()))
        throw new GitCheckoutError(
          "Git checkout contains an unsafe entry",
          "unsafe",
        );
      if (stats.isDirectory()) await visit(target);
      else {
        files += 1;
        bytes += stats.size;
        if (files > limits.maxFiles || bytes > limits.maxBytes)
          throw new GitCheckoutError(
            "Git checkout exceeds source limits",
            "limits",
          );
      }
    }
  };
  await visit(root);

  return { bytes, files };
};

/**
 * How a host wants to be told who is asking.
 *
 * Almost everyone takes HTTP Basic with the token as the password and their
 * own username beside it. Azure DevOps documents a bearer header for an Entra
 * token instead — Basic with a JWT as the password is widely reported to work
 * there, but it is undocumented, and this is not the place to rely on that.
 */
export type GitCheckoutCredential =
  | { scheme?: "basic"; token: string; username?: string }
  | { scheme: "bearer"; token: string };

const authorizationHeader = (credential: GitCheckoutCredential) =>
  credential.scheme === "bearer"
    ? `Authorization: Bearer ${credential.token}`
    : `Authorization: Basic ${Buffer.from(
        `${credential.username ?? "x-access-token"}:${credential.token}`,
      ).toString("base64")}`;

export const createGitCheckout = async (options: {
  credential?: GitCheckoutCredential;
  maxBytes?: number;
  maxFiles?: number;
  revision: GitRevision;
  run?: Run;
  signal?: AbortSignal;
  temporaryRoot?: string;
}): Promise<GitCheckout> => {
  const revision = parseGitRevision(options.revision);
  let root: string;
  try {
    root = await mkdtemp(
      path.join(options.temporaryRoot ?? tmpdir(), "absolutejs-git-"),
    );
  } catch (error) {
    const reason = gitFailureKind(error) === "full" ? "full" : "configuration";
    recordGitProblem("checkout", "fetch", reason);
    throw new GitCheckoutError(
      "Git checkout could not make its working directory",
      reason,
      error,
    );
  }
  const run = options.run ?? defaultRun;
  const config: Array<[string, string]> = [
    ["http.lowSpeedLimit", String(LOW_SPEED_BYTES)],
    ["http.lowSpeedTime", String(LOW_SPEED_SECONDS)],
    ...(options.credential
      ? ([
          [
            `http.${new URL(revision.repository.cloneUrl).origin}/.extraheader`,
            authorizationHeader(options.credential),
          ],
        ] as Array<[string, string]>)
      : []),
  ];
  const environment: Record<string, string> = {
    GIT_CONFIG_COUNT: String(config.length),
    GIT_TERMINAL_PROMPT: "0",
    ...Object.fromEntries(
      config.flatMap(([key, value], index) => [
        [`GIT_CONFIG_KEY_${index}`, key],
        [`GIT_CONFIG_VALUE_${index}`, value],
      ]),
    ),
  };
  try {
    await runGit(run, ["init", "--quiet"], {
      cwd: root,
      env: environment,
      signal: options.signal,
    });
    await runGit(
      run,
      ["remote", "add", "origin", revision.repository.cloneUrl],
      { cwd: root, env: environment, signal: options.signal },
    );
    await runGit(
      run,
      [
        "fetch",
        "--quiet",
        "--depth=1",
        "--no-tags",
        "origin",
        revision.commitSha,
      ],
      { cwd: root, env: environment, signal: options.signal },
    );
    await runGit(run, ["checkout", "--quiet", "--detach", "FETCH_HEAD"], {
      cwd: root,
      env: environment,
      signal: options.signal,
    });
    const resolved = await runGit(run, ["rev-parse", "HEAD"], {
      cwd: root,
      env: environment,
      signal: options.signal,
    });
    if (resolved.toLowerCase() !== revision.commitSha)
      throw new GitCheckoutError(
        "Git checkout did not resolve the requested revision",
        "error",
      );
    await rm(path.join(root, ".git"), { force: true, recursive: true });
    const measured = await measureCheckout(root, {
      maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
      maxFiles: options.maxFiles ?? DEFAULT_MAX_FILES,
    });

    recordGitSuccess("checkout", "fetch");

    return {
      ...measured,
      dispose: () => rm(root, { force: true, recursive: true }),
      revision,
      sourceRoot: root,
    };
  } catch (error) {
    await rm(root, { force: true, recursive: true });
    // A cancelled checkout, or an over-limit or unsafe source, is about the
    // request; the rest is about the host or this machine.
    const reason =
      error instanceof GitCheckoutError ? error.reason : gitFailureKind(error);
    if (reason !== "cancelled")
      recordGitProblem(
        "checkout",
        reason === "limits" || reason === "unsafe" ? "source" : "fetch",
        reason,
      );
    throw error;
  }
};
