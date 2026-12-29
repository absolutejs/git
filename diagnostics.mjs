// Static checks only. Never evaluate caller expressions or report option values.
const targets = [
  {
    name: "createAzureDevOpsUserClient",
    from: "@absolutejs/git/azure-devops-user",
    fields: {
      connectorProvider: "string",
      fetch: "function",
      minTokenValidityMs: "number",
    },
  },
  {
    name: "createBitbucketUserClient",
    from: "@absolutejs/git/bitbucket-user",
    fields: {
      baseUrl: "string",
      fetch: "function",
      minTokenValidityMs: "number",
    },
  },
  {
    name: "createGiteaUserClient",
    from: "@absolutejs/git/gitea-user",
    fields: {
      baseUrl: "string",
      connectorProvider: "string",
      fetch: "function",
      minTokenValidityMs: "number",
    },
  },
  {
    name: "createGitHubAppUserClient",
    from: "@absolutejs/git/github-app-user",
    fields: { fetch: "function", minTokenValidityMs: "number" },
  },
  {
    name: "createGitLabUserClient",
    from: "@absolutejs/git/gitlab-user",
    fields: {
      baseUrl: "string",
      connectorProvider: "string",
      fetch: "function",
      minTokenValidityMs: "number",
    },
  },
];
function inspectGit(review, { absent, unknown }) {
  const { call, errors, pending } = review;
  const target = targets.find(
    (entry) => entry.name === call.name && entry.from === call.from,
  );
  for (const [key, kind] of Object.entries(target.fields)) {
    const field = call.argumentField?.(0, key);
    if (!field || field.literal === absent) {
      continue;
    }
    const { literal: value, callback } = field;
    if (value === unknown && callback === unknown) {
      pending.add(key);
      continue;
    }
    const valid = Array.isArray(kind)
      ? kind.includes(value)
      : kind === "function"
        ? callback === true
        : typeof value === kind;
    if (!valid) {
      errors.add(
        "Set " +
          key +
          " to " +
          (Array.isArray(kind) ? "one of " + kind.join(", ") : "a " + kind),
      );
      continue;
    }
    if (["baseUrl"].includes(key) && !(value.trim().length > 0))
      errors.add("Use nonblank text for " + key);
    if (
      ["minTokenValidityMs"].includes(key) &&
      !(Number.isSafeInteger(value) && value >= 0)
    )
      errors.add("Use a nonnegative integer for " + key);
  }
}
export default {
  contract: 1,
  check(context) {
    if (!context.reviewSource)
      return [
        {
          id: "source",
          label: "git diagnostics",
          status: "skip",
          detail: "Use Doctor 0.147.0 or later for package source checks.",
        },
      ];
    return context.reviewSource(targets, inspectGit);
  },
};
