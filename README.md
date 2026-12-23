# @absolutejs/git

Authenticated Git source ingestion for Bun control planes and AbsoluteJS.

The package turns a signed provider webhook into a normalized, authorized exact
revision, checks that revision out without a shell, strips Git metadata, applies
source-size and file-count limits, and emits portable provenance. It does not
own credentials, databases, queues, build sandboxes, deployment, or UI.
GitHub App installations can also create and update normalized Check Runs so a
control plane reports exact-revision deployment posture without hand-writing
provider payloads.

```ts
import { assertGitRevisionAuthorized, gitProvenanceFor } from "@absolutejs/git";
import { createGitCheckout } from "@absolutejs/git/checkout";
import { verifyGitHubPushWebhook } from "@absolutejs/git/github";

const event = verifyGitHubPushWebhook({
  body: rawBody,
  headers: request.headers,
  secret: webhookSecret,
});

assertGitRevisionAuthorized(
  {
    allowedRefs: ["refs/heads/main"],
    repository: { provider: "github", fullName: "acme/site" },
  },
  event.revision,
);

const checkout = await createGitCheckout({
  credential: { token: installationToken },
  revision: event.revision,
});
try {
  await isolatedBuild(checkout.sourceRoot, gitProvenanceFor(event));
} finally {
  await checkout.dispose();
}
```

## Security boundary

- Verify signatures against the untouched request bytes before parsing JSON.
- Derive canonical provider URLs instead of trusting webhook clone URLs.
- Authorize both repository identity and full ref before checkout.
- Fetch and verify the exact commit, never a moving branch tip.
- Pass Git arguments as an array; credentials use child-process environment
  configuration and are never embedded in repository URLs or errors.
- Remove `.git`, reject links and special files, and enforce source bounds before
  handing a tree to a build system.
- Run installation and builds in a separate sandbox with network, CPU, memory,
  time, and output limits. That policy belongs to the host control plane.

`@absolutejs/deploy/release-artifact` remains the ecosystem owner of immutable
deployment archives and their SHA-256 integrity contract.

## When something fails

Provider API calls get a 30-second deadline unless you pass your own `signal`
on the request. A checkout's `git` gives up on a transfer slower than 1 KB a
second for a minute, so a stalled host doesn't hang a build. A failed checkout
throws `GitCheckoutError` with a `reason`:

| `reason`        | Meaning                                                          |
| --------------- | ---------------------------------------------------------------- |
| `credentials`   | the host refused the credential                                  |
| `missing`       | the repository or commit is gone (deleted, or force-pushed away) |
| `down`          | the host can't be reached                                        |
| `timeout`       | the transfer stalled                                             |
| `full`          | no disk left for the working directory or the fetch              |
| `limits`        | the source is over `maxBytes` or `maxFiles`                      |
| `unsafe`        | the source holds links or special files                          |
| `cancelled`     | your `signal` aborted it                                         |
| `configuration` | `git` couldn't run here                                          |
| `error`         | anything else                                                    |

## Health

`@absolutejs/git/health` has checks for `@absolutejs/health`. Nothing to wire:
provider calls, checkouts and GitHub webhook verification record themselves.

```ts
import { createHealthChecker } from "@absolutejs/health";
import { createGitHealthChecks } from "@absolutejs/git/health";

const checker = createHealthChecker({ checks: createGitHealthChecks() });
```

| Check           | Warns                                                                        | Fails                                                             |
| --------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `git_providers` | a provider failed, refused, rate limited (each provider is judged by itself) | 3 in a row or half of at least 5; at once for refused credentials |
| `git_checkout`  | a checkout failed; sources over their limits only ever warn                  | 3 in a row or half of at least 5; at once for refused credentials |
| `git_webhooks`  | 3 deliveries in a row, or half of at least 5, failed their signature         | never: anyone can send one                                        |

A provider's 404 or 422 is an answer about the request, not the provider, and
counts as working. Messages name providers, steps and outcome kinds only: never
a repository, ref, token or git's own output.

## Migrating linked accounts

Supply a trusted ScopedLinkedResolver from @absolutejs/linked-providers 0.1 for each tenant, owner, grant, binding, external account and purpose. Set exact scopes and a lease ceiling longer than the requested minimum validity. Recheck permissions on every lease. Stop old workers and adopt existing accounts offline through reviewLinkedAccount. Reauthorize any uncertain account. Pending rotations require reviewed recovery. Only offline test doubles may specify mode "synthetic".

Linked user clients no longer expose getAccessToken or getCloneCredential. Every linked REST call requires a new scoped lease and rejects redirects. Construct clients only with trusted provider origins and server-owned transports. Keep clone credentials in a separate trusted broker. Application credentials are unchanged.

### GitHub issue evidence

Use createGitHubIssueReceiver from @absolutejs/git/github-app inside a
single protected Queue dispatch. Bind request(operation) to an immutable
approved repository name and numeric ID, app bot author ID, title and body.
Use a current repository-scoped installation lease per HTTP call. Supply
durable insert-only references (Queue's PostgreSQL receiver supports this).
The operation is an opaque 64-character lowercase hex identifier. It is
public in an HTML comment appended to the issue body.

Call submit once inside the authorized handler. Use lookup for independent
verification. If a response is lost, review the exact issue and record its
verified numeric ID and number as ID:number for that operation. Missing,
edited, redirected or mismatched issues remain unknown. Neither a missing
search hit nor an HTTP error establishes no effect. Never retry submission
on that basis. This adapter does not provide its own dispatch claim.

### Request approval at dispatch

From 0.32.2 request(operation, purpose) runs at preparation and again after
each credential lookup. Provide Queue's managed request callback to enforce
live access and one-time dispatch. Only the dispatch purpose can authorize
the POST. Reconcile is strictly for GET requests and remains subject to
separate permission. Existing callbacks must allow repeated reads and
return the identical approved request. Never consume a write grant on
prepare or reconcile. A timeout after dispatch needs operator review.
