/**
 * `@absolutejs/git/health` — the health checks of Git source ingestion, for
 * `@absolutejs/health`. Each check is described, so a status page can import
 * it. All of them are for the team.
 *
 *   const checker = createHealthChecker({ checks: createGitHealthChecks() });
 *
 * Nothing to wire: provider API calls (each with a deadline) record their
 * answers under the provider's name, checkouts record how they went, and
 * GitHub webhook verification records each delivery. Messages name
 * providers, steps and outcome kinds only: never a repository, ref, token
 * or git's own output.
 */
import type {
  CheckResult,
  HealthCheckDefinition,
  HealthDescription,
  HealthStatus,
} from "@absolutejs/health";
import {
  gitCounts,
  gitHealthEvents,
  type GitFailureKind,
  type GitHealthEvent,
  type GitHealthSeries,
} from "./healthLog";

export {
  clearGitHealthLog,
  recordGitFailure,
  recordGitProblem,
  recordGitSuccess,
  GIT_FAILURE,
  gitFailure,
  gitFailureKind,
  watchGitCalls,
  type GitFailureKind,
  type GitHealthEvent,
  type GitHealthSeries,
} from "./healthLog";

export type GitHealthCheckName =
  "git_providers" | "git_checkout" | "git_webhooks";

export type GitHealthOptions = {
  /** Suggested status page heading, for checks you make public. */
  group?: string;
  /** The window failures are counted over. Default 15 min. */
  windowMs?: number;
  /** Failures in a row, with no success between, that fail a check. Default 3. */
  failAfter?: number;
  /** After the checks are created, how long a failing check passes (with
   *  `observed.wouldBe`). Default 2 min. */
  graceMs?: number;
  /** Leave out checks for parts the app doesn't use. */
  exclude?: readonly GitHealthCheckName[];
  /** Per check: change its title, impact, audience, group or summary. */
  describe?: Partial<Record<GitHealthCheckName, Partial<HealthDescription>>>;
  /** Clock, for tests. */
  now?: () => number;
};

const SOURCE = "@absolutejs/git";
const MINUTE = 60_000;
const DEFAULT_WINDOW_MS = 15 * MINUTE;
const DEFAULT_GRACE_MS = 2 * MINUTE;
const DEFAULT_FAIL_AFTER = 3;
/* Half of them failing is broken, even when others get through. */
const BROKEN_SHARE = 0.5;
const ATTEMPTS_TO_JUDGE = 5;

/* Refused credentials or missing tables stop everything until fixed. */
const LASTING: readonly GitHealthEvent["kind"][] = [
  "configuration",
  "credentials",
];
const REASONS: Partial<Record<GitFailureKind, string>> = {
  busy: ": it is rate limiting or out of capacity",
  conflict: ": writes keep colliding",
  credentials: ": it refuses the app's credentials",
  down: ": it can't be reached",
  full: ": it is out of space",
  permission: ": it refuses the app's role",
  limits: ": sources are over their size or file limits",
  missing: ": repositories or commits are gone (deleted, or force-pushed away)",
  protocol: ": it answers in a way the app doesn't expect",
  readonly: ": it only accepts reads",
  rejected: ": it refuses the request",
  schema: ": its tables are missing or out of date",
  timeout: ": it doesn't answer in time, or the transfer stalls",
  unsafe: ": sources hold links or special files",
};

/* Over-limit or unsafe sources come from the repository, not the host. */
const onlySource = (failing: unknown) =>
  Array.isArray(failing) &&
  failing.length > 0 &&
  failing.every((key) => key === "source");

const verdict = (
  status: HealthStatus,
  message: string,
  observed?: Record<string, unknown>,
): CheckResult => ({ message, status, ...(observed && { observed }) });

const failuresInRow = (events: readonly GitHealthEvent[]) =>
  events.slice(events.findLastIndex((event) => event.ok) + 1);

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;
const times = (count: number) => plural(count, "time", "times");

const reason = (events: readonly GitHealthEvent[]) => {
  const [first] = events;
  return first &&
    first.kind !== "success" &&
    events.every((event) => event.kind === first.kind)
    ? (REASONS[first.kind] ?? "")
    : "";
};

export const createGitHealthChecks = (options: GitHealthOptions = {}) => {
  const now = options.now ?? Date.now;
  const createdAt = now();
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const failAfter = options.failAfter ?? DEFAULT_FAIL_AFTER;
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
  const excluded = new Set(options.exclude ?? []);
  const inWindow = `in the last ${Math.round(windowMs / MINUTE)} min`;

  const graced = (result: CheckResult): CheckResult =>
    result.status !== "pass" && now() - createdAt < graceMs
      ? verdict("pass", `Starting: ${result.message}`, {
          ...result.observed,
          wouldBe: result.status,
        })
      : result;

  const checks: HealthCheckDefinition[] = [];
  const add = (
    name: GitHealthCheckName,
    description: Omit<HealthDescription, "impact"> &
      Partial<Pick<HealthDescription, "impact">>,
    check: () => CheckResult | Promise<CheckResult>,
  ) => {
    if (excluded.has(name)) return;
    const audience =
      options.describe?.[name]?.audience ?? description.audience ?? "team";
    checks.push({
      check: async () => graced(await check()),
      describe: {
        impact: "degraded",
        ...(options.group && audience === "public" && { group: options.group }),
        ...description,
        ...options.describe?.[name],
        audience,
        source: SOURCE,
      },
      kind: "readiness",
      name,
    });
  };

  /* Each part is judged by itself, so one that always fails can't hide behind
   * the others. */
  const judge = (
    series: GitHealthSeries,
    words: { failed: string; working: string },
    settings: { quiet?: GitFailureKind; share?: number } = {},
  ) => {
    const since = now() - windowMs;
    const tolerated = settings.share ?? 0;
    const events = gitHealthEvents(series).filter((event) => event.at >= since);
    const byPart = Map.groupBy(events, (event) => event.key);
    const parts = [...byPart].map(([key, own]) => {
      const counts = gitCounts(series, key, since);
      return {
        counts,
        failures: own.filter((event) => !event.ok),
        key,
        row: failuresInRow(own),
        share: counts.failed / Math.max(1, counts.failed + counts.ok),
      };
    });
    const worst = parts.toSorted((a, b) => b.row.length - a.row.length);
    const observed = {
      failing: parts
        .filter((part) => part.failures.length > 0)
        .map((part) => part.key),
      failures: parts.reduce((sum, part) => sum + part.counts.failed, 0),
      failuresInRow: worst[0]?.row.length ?? 0,
      successes: parts.reduce((sum, part) => sum + part.counts.ok, 0),
      windowMs,
    };
    const stays = worst.find(({ row }) => {
      const last = row.at(-1);
      return last !== undefined && LASTING.includes(last.kind);
    });
    if (stays)
      return verdict(
        "fail",
        `${words.failed}${reason(stays.row.slice(-1))}`,
        observed,
      );
    const [longest] = worst;
    if (longest && longest.row.length >= failAfter)
      return verdict(
        "fail",
        `${words.failed} ${times(longest.row.length)} in a row${reason(longest.row)}`,
        observed,
      );
    const message = (part: (typeof parts)[number]) =>
      `${words.failed} ${times(part.counts.failed)} ${inWindow}${reason(part.failures)}`;
    const broken = parts.find(
      ({ counts, share }) =>
        counts.failed + counts.ok >= ATTEMPTS_TO_JUDGE && share >= BROKEN_SHARE,
    );
    if (broken) return verdict("fail", message(broken), observed);
    // A quiet kind only counts in a row or as a broken share: anyone can
    // send one forged request.
    const some = parts.find(
      ({ failures, share }) =>
        failures.some((event) => event.kind !== settings.quiet) &&
        share >= tolerated,
    );
    if (some) return verdict("warn", message(some), observed);
    return verdict("pass", words.working, observed);
  };

  add(
    "git_providers",
    {
      impact: "partial_outage",
      summary:
        "A Git provider's API fails, refuses the app's credentials or rate limits it, so pushes aren't picked up and check runs aren't reported. Each provider is judged by itself; refused credentials fail at once.",
      title: "Git providers",
    },
    () =>
      judge("provider", {
        failed: "A Git provider failed",
        working: "Git providers answer",
      }),
  );

  add(
    "git_checkout",
    {
      impact: "partial_outage",
      summary:
        "Checking out sources fails: the host refuses the credentials or can't be reached, the transfer stalls, or the disk is full, so nothing can be built. Sources over their limits only warn, since they come from the repository.",
      title: "Source checkout",
    },
    () => {
      const fetch = judge("checkout", {
        failed: "Checking out sources failed",
        working: "Sources check out",
      });
      return fetch.status === "fail" && onlySource(fetch.observed?.failing)
        ? { ...fetch, status: "warn" }
        : fetch;
    },
  );

  add(
    "git_webhooks",
    {
      summary:
        "GitHub webhook deliveries fail verification. Anyone can send one, so this warns; every delivery failing usually means the app's webhook secret is wrong.",
      title: "Git webhooks",
    },
    () => {
      // One forged delivery says nothing: only a run of them, or most.
      const result = judge(
        "webhook",
        {
          failed: "GitHub webhooks failed verification",
          working: "GitHub webhooks verify",
        },
        { quiet: "rejected" },
      );
      if (result.status === "pass") return result;
      return {
        ...result,
        message: (result.message ?? "").replace(
          REASONS.rejected ?? "",
          ": is the app's webhook secret the one GitHub has?",
        ),
        status: "warn",
      };
    },
  );

  return checks;
};
