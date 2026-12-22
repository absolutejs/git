import {
  recordGitFailure,
  recordGitProblem,
  recordGitSuccess,
  type GitFailureKind,
} from "./healthLog";

/* Longer than any healthy provider API answer; a hung call must end. */
export const DEFAULT_PROVIDER_TIMEOUT_MS = 30_000;

type Fetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/* What a provider's answer says about the provider (or our credentials for
 * it). A 404 or 422 is an answer about the request, not the provider. */
const kindOf = (response: Response): GitFailureKind | null => {
  const { status } = response;
  // GitHub answers an exhausted rate limit with 403.
  if (status === 429 || response.headers.get("x-ratelimit-remaining") === "0")
    return status >= 400 ? "busy" : null;
  if (status === 401) return "credentials";
  if (status === 403) return "permission";
  if (status >= 500) return "down";
  return null;
};

/**
 * A provider API call with a deadline, unless the caller passes its own
 * signal, and its answer recorded under the provider's name for
 * `git_providers`.
 */
export const providerFetch =
  (
    provider: string,
    call: Fetch = fetch,
    timeoutMs = DEFAULT_PROVIDER_TIMEOUT_MS,
  ): Fetch =>
  async (input, init) => {
    let response: Response;
    try {
      response = await call(input, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      recordGitFailure("provider", provider, error);
      throw error;
    }
    const kind = kindOf(response);
    if (kind) recordGitProblem("provider", provider, kind);
    else recordGitSuccess("provider", provider);
    return response;
  };
