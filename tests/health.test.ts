import { createHmac } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { createGitCheckout, GitCheckoutError } from "../src/checkout";
import { verifyGitHubWebhookEnvelope } from "../src/github";
import {
  clearGitHealthLog,
  createGitHealthChecks,
  type GitHealthCheckName,
} from "../src/health";
import { providerFetch } from "../src/providerFetch";

const run = async (name: GitHealthCheckName) => {
  const check = createGitHealthChecks({ graceMs: 0 }).find(
    (candidate) => candidate.name === name,
  );
  if (!check) throw new Error(`no ${name}`);
  return check.check();
};

const commitSha = "c".repeat(40);
const revision = (cloneUrl = "https://github.com/absolutejs/example.git") => ({
  commitSha,
  ref: "refs/heads/main",
  repository: {
    cloneUrl,
    fullName: "absolutejs/example",
    provider: "github" as const,
    webUrl: "https://github.com/absolutejs/example",
  },
});
const failingGit = (stderr: string) => async (command: readonly string[]) => ({
  exitCode: command[1] === "fetch" ? 128 : 0,
  stderr: command[1] === "fetch" ? stderr : "",
  stdout: "",
});

beforeEach(clearGitHealthLog);

describe("provider calls", () => {
  test("get a deadline, and each provider is judged by its answers", async () => {
    const hang = providerFetch(
      "github",
      (_input, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () =>
            reject(init.signal?.reason),
          ),
        ),
      50,
    );
    await expect(hang("https://api.github.test/")).rejects.toThrow();
    const answer = (status: number, headers: Record<string, string> = {}) =>
      providerFetch(
        "gitlab",
        async () => new Response(null, { headers, status }),
      )("https://gitlab.test/");
    await answer(404); // about the request, not GitLab
    await answer(200);
    expect(await run("git_providers")).toMatchObject({
      observed: { failing: ["github"] },
      status: "warn",
    });
    await answer(401);
    expect(await run("git_providers")).toMatchObject({
      message: "A Git provider failed: it refuses the app's credentials",
      status: "fail",
    });
  });

  test("GitHub's exhausted rate limit is busy, not refused", async () => {
    await providerFetch(
      "github",
      async () =>
        new Response(null, {
          headers: { "x-ratelimit-remaining": "0" },
          status: 403,
        }),
    )("https://api.github.test/");
    expect((await run("git_providers")).message).toContain(
      "rate limiting or out of capacity",
    );
  });
});

describe("checkouts say what went wrong", () => {
  for (const [stderr, reason] of [
    ["fatal: Authentication failed for 'https://…'", "credentials"],
    [
      "fatal: could not read Username for 'https://…': terminal prompts disabled",
      "credentials",
    ],
    ["fatal: remote error: upload-pack: not our ref cccc", "missing"],
    ["error: RPC failed; curl 28 Operation too slow", "timeout"],
    ["fatal: unable to access '…': Could not resolve host: github.com", "down"],
    ["fatal: write error: No space left on device", "full"],
    ["fatal: something new", "error"],
  ] as const)
    test(reason + ": " + stderr.slice(0, 40), async () => {
      const failure = await createGitCheckout({
        revision: revision(),
        run: failingGit(stderr),
      }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(GitCheckoutError);
      expect((failure as GitCheckoutError).reason).toBe(reason);
    });

  test("a cancelled checkout is cancelled, and not a failure", async () => {
    const controller = new AbortController();
    const failure = await createGitCheckout({
      revision: revision(),
      run: async (command) => {
        if (command[1] === "fetch")
          controller.abort(new Error("deploy cancelled"));
        return {
          exitCode: command[1] === "fetch" ? 143 : 0,
          stderr: "",
          stdout: "",
        };
      },
      signal: controller.signal,
    }).catch((error: unknown) => error);
    expect((failure as GitCheckoutError).reason).toBe("cancelled");
    expect((await run("git_checkout")).observed).toMatchObject({ failures: 0 });
  });

  test("refused credentials fail at once; a source over its limits only warns", async () => {
    await createGitCheckout({
      revision: revision(),
      run: failingGit("fatal: Authentication failed"),
    }).catch(() => undefined);
    expect((await run("git_checkout")).status).toBe("fail");
    clearGitHealthLog();
    const tooBig = async (
      command: readonly string[],
      options: { cwd: string },
    ) => {
      if (command[1] === "checkout") {
        await mkdir(path.join(options.cwd, "src"), { recursive: true });
        await writeFile(path.join(options.cwd, "src", "a"), "aa");
        await writeFile(path.join(options.cwd, "src", "b"), "bb");
      }
      return {
        exitCode: 0,
        stderr: "",
        stdout: command[1] === "rev-parse" ? commitSha : "",
      };
    };
    for (let index = 0; index < 3; index += 1)
      await createGitCheckout({
        maxFiles: 1,
        revision: revision(),
        run: tooBig,
      }).catch(() => undefined);
    expect(await run("git_checkout")).toMatchObject({
      observed: { failing: ["source"] },
      status: "warn",
    });
  });

  test("stalled transfers give up instead of hanging", async () => {
    let environment: Record<string, string> | undefined;
    await createGitCheckout({
      revision: revision(),
      run: async (command, options) => {
        environment ??= options.env;
        return failingGit("fatal: x")(command);
      },
    }).catch(() => undefined);
    const config = Object.fromEntries(
      Array.from(
        { length: Number(environment?.GIT_CONFIG_COUNT) },
        (_, index) => [
          environment?.[`GIT_CONFIG_KEY_${index}`],
          environment?.[`GIT_CONFIG_VALUE_${index}`],
        ],
      ),
    );
    expect(config).toMatchObject({
      "http.lowSpeedLimit": "1000",
      "http.lowSpeedTime": "60",
    });
  });
});

describe("real git's own words", () => {
  let server: ReturnType<typeof Bun.serve>;
  beforeAll(() => {
    server = Bun.serve({
      fetch: (request) =>
        new Response("no", {
          status: new URL(request.url).pathname.startsWith("/locked")
            ? 401
            : 404,
          ...(new URL(request.url).pathname.startsWith("/locked")
            ? { headers: { "www-authenticate": 'Basic realm="git"' } }
            : {}),
        }),
      port: 0,
    });
  });
  afterAll(() => server.stop(true));
  const reasonFor = async (cloneUrl: string) => {
    const failure = await createGitCheckout({
      credential: { token: "wrong" },
      revision: revision(cloneUrl),
    }).catch((error: unknown) => error);
    return (failure as GitCheckoutError).reason;
  };

  test("refused, missing, unreachable", async () => {
    expect(
      await reasonFor(`http://127.0.0.1:${server.port}/locked/repo.git`),
    ).toBe("credentials");
    expect(
      await reasonFor(`http://127.0.0.1:${server.port}/gone/repo.git`),
    ).toBe("missing");
    const closed = Bun.serve({ fetch: () => new Response(), port: 0 });
    const port = closed.port;
    closed.stop(true);
    expect(await reasonFor(`http://127.0.0.1:${port}/repo.git`)).toBe("down");
  });
});

describe("GitHub webhooks", () => {
  const secret = "a-webhook-secret-long-enough";
  const delivery = (signWith: string) => {
    const body = JSON.stringify({ zen: "x" });
    return {
      body,
      headers: new Headers({
        "x-github-delivery": crypto.randomUUID(),
        "x-github-event": "push",
        "x-hub-signature-256": `sha256=${createHmac("sha256", signWith).update(body).digest("hex")}`,
      }),
      secret,
    };
  };

  test("one forged delivery says nothing; a run of them warns, never fails", async () => {
    const forged = () =>
      expect(() =>
        verifyGitHubWebhookEnvelope(delivery("someone-else-entirely"), "push"),
      ).toThrow("signature is invalid");
    forged();
    verifyGitHubWebhookEnvelope(delivery(secret), "push");
    verifyGitHubWebhookEnvelope(delivery(secret), "push");
    forged();
    expect((await run("git_webhooks")).status).toBe("pass");
    for (let index = 0; index < 4; index += 1) forged();
    expect(await run("git_webhooks")).toMatchObject({
      message:
        "GitHub webhooks failed verification 5 times in a row: is the app's webhook secret the one GitHub has?",
      status: "warn",
    });
  });
});
