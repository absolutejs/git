import { recordGitProblem, recordGitSuccess } from "./healthLog";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  GitIngestionError,
  parseGitPushEvent,
  type GitPushEvent,
} from "./index";

type HeaderSource = Headers | Record<string, string | undefined>;

type GitHubWebhookOptions = {
  body: string | Uint8Array;
  headers: HeaderSource;
  now?: () => Date;
  secret: string;
};

const header = (headers: HeaderSource, name: string) => {
  if (headers instanceof Headers) return headers.get(name);
  const match = Object.entries(headers).find(
    ([key]) => key.toLowerCase() === name.toLowerCase(),
  );

  return match?.[1] ?? null;
};

const bodyBytes = (body: string | Uint8Array) =>
  typeof body === "string" ? new TextEncoder().encode(body) : body;

const verifySignature = (
  body: Uint8Array,
  signature: string,
  secret: string,
) => {
  if (!signature.startsWith("sha256=")) return false;
  const suppliedHex = signature.slice("sha256=".length);
  if (!/^[a-f0-9]{64}$/.test(suppliedHex)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  const supplied = Buffer.from(suppliedHex, "hex");

  return (
    expected.length === supplied.length && timingSafeEqual(expected, supplied)
  );
};

const object = (value: unknown, label: string) => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new GitIngestionError(`${label} is invalid`);

  return value as Record<string, unknown>;
};

const string = (value: unknown, label: string) => {
  if (typeof value !== "string" || value.length === 0)
    throw new GitIngestionError(`${label} is invalid`);

  return value;
};

/** `eventName` may list several events the caller reads alike; the one the
 *  delivery is comes back as `event`. */
export const verifyGitHubWebhookEnvelope = (
  options: GitHubWebhookOptions,
  eventName: string | readonly string[],
) => {
  if (options.secret.length < 16) {
    recordGitProblem("webhook", "github", "configuration");
    throw new GitIngestionError("GitHub webhook secret is too short");
  }
  const accepted = typeof eventName === "string" ? [eventName] : eventName;
  const event = header(options.headers, "x-github-event");
  if (event === null || !accepted.includes(event))
    throw new GitIngestionError(
      `GitHub webhook is not a ${accepted.join(" or ")} event`,
    );
  const deliveryId = header(options.headers, "x-github-delivery");
  if (!deliveryId)
    throw new GitIngestionError("GitHub webhook delivery id is missing");
  const signature = header(options.headers, "x-hub-signature-256");
  const bytes = bodyBytes(options.body);
  if (!signature || !verifySignature(bytes, signature, options.secret)) {
    // Anyone can send one; every delivery failing means our secret is wrong.
    recordGitProblem("webhook", "github", "rejected");
    throw new GitIngestionError("GitHub webhook signature is invalid");
  }
  recordGitSuccess("webhook", "github");

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new GitIngestionError("GitHub webhook body is invalid JSON");
  }

  return {
    deliveryId,
    event,
    payload: object(payload, `GitHub ${event} payload`),
    receivedAt: (options.now ?? (() => new Date()))().toISOString(),
  };
};

export const verifyGitHubPushWebhook = (
  options: GitHubWebhookOptions,
): GitPushEvent => {
  const { deliveryId, payload, receivedAt } = verifyGitHubWebhookEnvelope(
    options,
    "push",
  );
  const repository = object(payload.repository, "GitHub repository");
  const pusher = object(payload.pusher, "GitHub pusher");
  const fullName = string(repository.full_name, "GitHub repository full name");
  const [owner, name, extra] = fullName.split("/");
  if (!owner || !name || extra)
    throw new GitIngestionError("GitHub repository full name is invalid");
  const ref = string(payload.ref, "GitHub push ref");
  const after = string(payload.after, "GitHub push revision").toLowerCase();
  const before = string(payload.before, "GitHub prior revision").toLowerCase();
  const deleted = payload.deleted === true;
  if (deleted)
    throw new GitIngestionError("Deleted GitHub refs cannot be deployed");

  return parseGitPushEvent({
    after,
    before,
    deleted,
    deliveryId,
    forced: payload.forced === true,
    pusher: {
      ...(typeof pusher.email === "string" ? { email: pusher.email } : {}),
      name: string(pusher.name, "GitHub pusher name"),
    },
    receivedAt,
    revision: {
      commitSha: after,
      ref,
      repository: {
        cloneUrl: `https://github.com/${owner}/${name}.git`,
        ...(typeof repository.default_branch === "string"
          ? { defaultBranch: repository.default_branch }
          : {}),
        fullName,
        provider: "github",
        webUrl: `https://github.com/${owner}/${name}`,
      },
    },
  });
};
