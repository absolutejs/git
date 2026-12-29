// Review static wiring without reading credentials or contacting a host.
const targets = [
  {
    name: "createAzureDevOpsUserClient",
    from: "@absolutejs/git/azure-devops-user",
    methods: ["getRepository", "listRepositories"],
  },
  {
    name: "getAzureDevOpsProfile",
    from: "@absolutejs/git/azure-devops",
    requiredText: ["accessToken"],
  },
  {
    name: "listAzureDevOpsOrganizations",
    from: "@absolutejs/git/azure-devops",
    requiredText: ["accessToken", "memberId"],
  },
  {
    name: "listAzureDevOpsRepositoriesForOrganization",
    from: "@absolutejs/git/azure-devops",
    requiredText: ["accessToken", "organization"],
  },
  {
    name: "listAzureDevOpsRepositoriesForUser",
    from: "@absolutejs/git/azure-devops",
    requiredText: ["accessToken"],
  },
  {
    name: "getAzureDevOpsRepository",
    from: "@absolutejs/git/azure-devops",
    requiredText: ["accessToken", "fullName"],
  },
  {
    name: "createBitbucketUserClient",
    from: "@absolutejs/git/bitbucket-user",
    methods: ["getRepository", "listRepositories"],
  },
  {
    name: "listBitbucketWorkspacesForUser",
    from: "@absolutejs/git/bitbucket",
    requiredText: ["accessToken"],
  },
  {
    name: "getBitbucketUser",
    from: "@absolutejs/git/bitbucket",
    requiredText: ["accessToken"],
  },
  {
    name: "listBitbucketRepositoriesForUser",
    from: "@absolutejs/git/bitbucket",
    requiredText: ["accessToken"],
  },
  {
    name: "getBitbucketRepository",
    from: "@absolutejs/git/bitbucket",
    requiredText: ["accessToken", "fullName"],
  },
  { name: "createGitCheckout", from: "@absolutejs/git/checkout" },
  {
    name: "createGiteaUserClient",
    from: "@absolutejs/git/gitea-user",
    methods: ["getRepository", "listRepositories"],
    requiredText: ["baseUrl"],
  },
  {
    name: "getGiteaUser",
    from: "@absolutejs/git/gitea",
    requiredText: ["accessToken", "baseUrl"],
  },
  {
    name: "listGiteaRepositoriesForUser",
    from: "@absolutejs/git/gitea",
    requiredText: ["accessToken", "baseUrl"],
  },
  {
    name: "getGiteaRepository",
    from: "@absolutejs/git/gitea",
    requiredText: ["accessToken", "baseUrl", "fullName"],
  },
  {
    name: "createGitHubAppUserClient",
    from: "@absolutejs/git/github-app-user",
    methods: [
      "getRepository",
      "listRepositories",
      "createPullRequest",
      "reviewPullRequest",
      "createRepository",
    ],
  },
  {
    name: "createGitHubCheckRun",
    from: "@absolutejs/git/github-app",
    requiredText: [
      "headSha",
      "installationToken",
      "name",
      "repositoryFullName",
    ],
  },
  {
    name: "updateGitHubCheckRun",
    from: "@absolutejs/git/github-app",
    requiredText: ["installationToken", "name", "repositoryFullName"],
  },
  {
    name: "listGitHubCommitCheckRuns",
    from: "@absolutejs/git/github-app",
    requiredText: ["headSha", "installationToken", "repositoryFullName"],
  },
  {
    name: "createGitHubAppJwt",
    from: "@absolutejs/git/github-app",
    requiredText: ["privateKey"],
  },
  {
    name: "getGitHubAppInstallation",
    from: "@absolutejs/git/github-app",
    requiredText: ["appJwt"],
  },
  {
    name: "createGitHubAppInstallationToken",
    from: "@absolutejs/git/github-app",
    requiredText: ["appJwt"],
  },
  {
    name: "listGitHubAppRepositories",
    from: "@absolutejs/git/github-app",
    requiredText: ["installationToken"],
  },
  {
    name: "getGitHubUser",
    from: "@absolutejs/git/github-app",
    requiredText: ["userAccessToken"],
  },
  {
    name: "listGitHubAppInstallationsForUser",
    from: "@absolutejs/git/github-app",
    requiredText: ["userAccessToken"],
  },
  {
    name: "listGitHubAppRepositoriesForUser",
    from: "@absolutejs/git/github-app",
    requiredText: ["userAccessToken"],
  },
  {
    name: "createGitHubRepository",
    from: "@absolutejs/git/github-app",
    requiredText: ["name", "userAccessToken"],
  },
  {
    name: "verifyGitHubAppPushWebhook",
    from: "@absolutejs/git/github-app",
    requiredText: ["secret"],
  },
  {
    name: "verifyGitHubAppCheckSuiteWebhook",
    from: "@absolutejs/git/github-app",
    requiredText: ["secret"],
  },
  {
    name: "verifyGitHubAppCheckRerunWebhook",
    from: "@absolutejs/git/github-app",
    requiredText: ["secret"],
  },
  {
    name: "verifyGitHubAppPullRequestWebhook",
    from: "@absolutejs/git/github-app",
    requiredText: ["secret"],
  },
  {
    name: "findGitHubPullRequest",
    from: "@absolutejs/git/github-app",
    requiredText: ["base", "head", "installationToken", "repositoryFullName"],
  },
  {
    name: "getGitHubPullRequest",
    from: "@absolutejs/git/github-app",
    requiredText: ["installationToken", "repositoryFullName"],
  },
  {
    name: "compareGitHubCommits",
    from: "@absolutejs/git/github-app",
    requiredText: ["base", "head", "installationToken", "repositoryFullName"],
  },
  {
    name: "createGitHubPullRequest",
    from: "@absolutejs/git/github-app",
    requiredText: [
      "base",
      "head",
      "installationToken",
      "repositoryFullName",
      "title",
    ],
  },
  {
    name: "updateGitHubPullRequest",
    from: "@absolutejs/git/github-app",
    requiredText: ["installationToken", "repositoryFullName"],
  },
  {
    name: "mergeGitHubPullRequest",
    from: "@absolutejs/git/github-app",
    requiredText: ["installationToken", "repositoryFullName", "sha"],
  },
  {
    name: "markGitHubPullRequestReady",
    from: "@absolutejs/git/github-app",
    requiredText: ["installationToken", "nodeId"],
  },
  {
    name: "listGitHubBranchRules",
    from: "@absolutejs/git/github-app",
    requiredText: ["branch", "installationToken", "repositoryFullName"],
  },
  {
    name: "getGitHubRepositoryMergeSettings",
    from: "@absolutejs/git/github-app",
    requiredText: ["installationToken", "repositoryFullName"],
  },
  {
    name: "commentOnGitHubPullRequest",
    from: "@absolutejs/git/github-app",
    requiredText: ["body", "installationToken", "repositoryFullName"],
  },
  {
    name: "reviewGitHubPullRequest",
    from: "@absolutejs/git/github-app",
    requiredText: ["repositoryFullName", "token"],
  },
  {
    name: "getGitHubPullRequestReadiness",
    from: "@absolutejs/git/github-app",
    requiredText: ["installationToken", "nodeId"],
  },
  {
    name: "createGitLabUserClient",
    from: "@absolutejs/git/gitlab-user",
    methods: ["getRepository", "listRepositories"],
  },
  {
    name: "getGitLabUser",
    from: "@absolutejs/git/gitlab",
    requiredText: ["accessToken"],
  },
  {
    name: "listGitLabProjectsForUser",
    from: "@absolutejs/git/gitlab",
    requiredText: ["accessToken"],
  },
  {
    name: "getGitLabProject",
    from: "@absolutejs/git/gitlab",
    requiredText: ["accessToken"],
  },
  { name: "verifyGitHubPushWebhook", from: "@absolutejs/git/github" },
  { name: "verifyGitHubWebhookEnvelope", from: "@absolutejs/git/github" },
  {
    name: "createGitHubIssueReceiver",
    from: "@absolutejs/git/github-app",
    methods: ["submit", "lookup"],
  },
  { name: "createGitHealthChecks", from: "@absolutejs/git/health" },
  { name: "parseGitRevision", from: "@absolutejs/git" },
  { name: "parseGitRepository", from: "@absolutejs/git" },
  { name: "assertGitRevisionAuthorized", from: "@absolutejs/git" },
];
function inspectGit(r, { absent, unknown }) {
  const {
    call,
    get,
    errors,
    pending,
    warnings,
    prod,
    optionalText,
    limit,
    callback,
  } = r;
  const name = call.name,
    method = call.method;
  const target = targets.find((t) => t.name === name);
  const text = (v) => typeof v === "string" && v.trim().length > 0;
  const id = (v) => Number.isSafeInteger(v) && v > 0;
  const project = (v) => text(v) || id(v);
  const bool = (v) => typeof v === "boolean";
  const repo = (v) => text(v) && /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/u.test(v);
  const full = (v) =>
    text(v) &&
    v.split("/").length === (name.includes("AzureDevOps") ? 3 : 2) &&
    v.split("/").every(text);
  function check(v, key, valid = text, optional = false) {
    if (v === unknown) pending.add(key);
    else if (!(optional && v === absent) && !valid(v))
      errors.add("Check " + key);
  }
  const field = (key, ...args) => check(get(key), key, ...args);
  const arg = (index, key, ...args) =>
    check(call.argumentLiteral(index), key, ...args);
  function list(key, valid) {
    const entries = call.members(key, "list");
    if (entries) {
      for (const entry of entries) check(entry.literal("$self"), key, valid);
      return entries;
    }
    if (get(key) !== absent) {
      if (get(key) === unknown && !call.objectLiteral(key)) pending.add(key);
      else errors.add("Supply an array for " + key);
    }
  }
  function repository(prefix, policy = false) {
    field(prefix + "provider", (v) =>
      ["github", "gitlab", "bitbucket", "generic"].includes(v),
    );
    field(
      prefix + "fullName",
      (v) =>
        text(v) &&
        v.length <= 201 &&
        /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/u.test(v),
    );
    if (!policy)
      for (const key of ["cloneUrl", "webUrl"]) {
        const k = prefix + key;
        r.text(k);
        r.endpoint(k);
        const v = get(k);
        if (
          text(v) &&
          !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/u.test(
            v,
          )
        )
          errors.add("Use HTTPS or a loopback host for " + k);
      }
  }
  function revision(prefix) {
    repository(prefix + "repository.");
    field(prefix + "commitSha", (v) => text(v) && /^[a-f0-9]{40,64}$/u.test(v));
    field(
      prefix + "ref",
      (v) =>
        text(v) && v.startsWith("refs/") && v.length >= 6 && v.length <= 512,
    );
  }
  function pull(index) {
    const read = (key) =>
      index === 0 ? get(key) : call.argumentLiteral(index, key);
    const item = (key, ...args) => check(read(key), key, ...args);
    item("repositoryFullName", repo);
    if (method === "createPullRequest" || name === "createGitHubPullRequest") {
      for (const key of ["base", "head", "title"]) item(key);
      item("draft", bool, true);
    } else {
      item("number", id);
      item("event", (v) =>
        ["APPROVE", "COMMENT", "REQUEST_CHANGES"].includes(v),
      );
      if (["COMMENT", "REQUEST_CHANGES"].includes(read("event"))) item("body");
    }
  }
  if (method) {
    if (name === "createGitHubIssueReceiver") {
      arg(0, "approved operation", (v) => text(v) && /^[a-f0-9]{64}$/u.test(v));
      if (method === "submit" && call.argumentLiteral(1) !== unknown)
        errors.add("Provide an AbortSignal for submission");
      return;
    }
    arg(0, "ownerRef");
    const second = (key, ...args) =>
      check(call.argumentLiteral(1, key), key, ...args);
    if (method === "listRepositories") return;
    if (method === "reviewPullRequest" || method === "createPullRequest")
      return pull(1);
    second("externalAccountId", text, true);
    if (name.includes("GitHub")) {
      second("installationId", id);
      if (method === "createRepository") {
        second("name");
        second("private", bool);
      } else second("repositoryId", id);
    } else if (name.includes("GitLab")) second("projectId", project);
    else second("fullName", full);
    return;
  }
  for (const key of target.requiredText ?? []) r.text(key);
  if (name === "createGitHealthChecks") {
    optionalText("group");
    limit("windowMs");
    limit("graceMs", 0);
    limit("failAfter");
    callback("now", true);
    list("exclude", (v) =>
      ["git_checkout", "git_providers", "git_webhooks"].includes(v),
    );
    return;
  }
  if (name === "parseGitRevision") return revision("");
  if (name === "parseGitRepository") return repository("");
  if (name === "assertGitRevisionAuthorized") {
    repository("repository.", true);
    const refs = list("allowedRefs", (v) => text(v) && v.startsWith("refs/"));
    if (prod && (refs?.length === 0 || get("allowedRefs") === absent))
      warnings.add("An empty or omitted allowedRefs permits every ref");
    for (const key of ["provider", "fullName"]) {
      const expected = get("repository." + key),
        actual = call.argumentLiteral(1, "repository." + key);
      check(actual, key);
      if (
        text(expected) &&
        text(actual) &&
        expected.toLowerCase() !== actual.toLowerCase()
      )
        errors.add("Match the authorized repository " + key);
    }
    const ref = call.argumentLiteral(1, "ref");
    check(ref, "ref");
    if (
      refs?.length &&
      text(ref) &&
      refs.every((e) => text(e.literal("$self")) && e.literal("$self") !== ref)
    )
      errors.add("Choose an allowed ref");
    return;
  }
  callback("fetch", true);
  if (name === "createGitCheckout") {
    revision("revision.");
    limit("maxFiles", 0);
    limit("maxBytes", 0);
    callback("run", true);
    optionalText("temporaryRoot");
    if (get("credential") !== absent && r.object("credential")) {
      r.text("credential.token");
      field("credential.scheme", (v) => ["basic", "bearer"].includes(v), true);
      optionalText("credential.username");
      if (prod && text(get("credential.token")))
        warnings.add("Load checkout credentials dynamically");
    }
    return;
  }
  if (name === "createGitHubIssueReceiver") {
    callback("request");
    callback("lease");
    r.methods("references", "read", "remember");
    return;
  }
  if (name.endsWith("UserClient")) {
    r.methods(
      "credentials",
      "resolveCredential",
      "getAccessToken",
      "reportFailure",
      "listBindings",
    );
    limit("minTokenValidityMs", 0);
    optionalText("connectorProvider");
    if (prod && get("credentials.mode") === "synthetic")
      warnings.add("Use a durable scoped resolver in production");
  }
  r.endpoint("baseUrl");
  if (text(get("baseUrl"))) {
    if (/[?#]/u.test(get("baseUrl")))
      errors.add("Remove query or fragment from baseUrl");
    if (name.endsWith("UserClient") && !/^https:\/\//iu.test(get("baseUrl")))
      errors.add("Linked requests require HTTPS for baseUrl");
  }
  if (prod)
    for (const key of [
      "accessToken",
      "userAccessToken",
      "installationToken",
      "token",
      "appJwt",
      "secret",
      "privateKey",
    ])
      if (text(get(key)))
        warnings.add("Load " + key + " from a credential source");
  if (name.startsWith("verifyGitHub")) {
    field("secret", (v) => text(v) && v.length >= 16);
    if (get("body") === unknown) pending.add("raw webhook body");
    else r.text("body");
    if (get("headers") !== unknown)
      errors.add("Provide original webhook headers");
    callback("now", true);
    if (
      name === "verifyGitHubWebhookEnvelope" &&
      call.argumentLiteral(1) !== unknown
    )
      arg(1, "event name");
    return;
  }
  if (target.requiredText?.includes("fullName")) field("fullName", full);
  if (target.requiredText?.includes("repositoryFullName"))
    field("repositoryFullName", repo);
  if (name === "getGitLabProject") field("projectId", project);
  if (name === "createGitHubAppJwt") {
    field("appId", project);
    callback("now", true);
  }
  if (
    [
      "getGitHubAppInstallation",
      "createGitHubAppInstallationToken",
      "listGitHubAppRepositoriesForUser",
    ].includes(name)
  )
    field("installationId", id);
  if (name === "createGitHubAppInstallationToken") {
    const ids = list("repositoryIds", id);
    if (prod && (ids?.length === 0 || get("repositoryIds") === absent))
      warnings.add("Review installation-wide repository access");
  }
  if (name === "createGitHubRepository") {
    field("private", bool);
    field("owner.kind", (v) => ["organization", "user"].includes(v));
    field("owner.login", (v) => text(v) && /^[a-zA-Z0-9-]{1,39}$/u.test(v));
  }
  if (["createGitHubCheckRun", "listGitHubCommitCheckRuns"].includes(name))
    field("headSha", (v) => text(v) && /^[a-f0-9]{40}$/u.test(v));
  if (["createGitHubCheckRun", "updateGitHubCheckRun"].includes(name)) {
    if (name === "updateGitHubCheckRun") field("checkRunId", id);
    const status = get("status");
    field("status", (v) => ["completed", "in_progress", "queued"].includes(v));
    field(
      "conclusion",
      (v) =>
        [
          "action_required",
          "cancelled",
          "failure",
          "neutral",
          "skipped",
          "stale",
          "success",
          "timed_out",
        ].includes(v),
      status !== "completed",
    );
    if (
      status !== unknown &&
      status !== "completed" &&
      get("conclusion") !== absent &&
      get("conclusion") !== unknown
    )
      errors.add("Only completed checks can have a conclusion");
    r.endpoint("detailsUrl");
    if (get("output") !== absent && r.object("output")) {
      r.text("output.title");
      r.text("output.summary");
    }
  }
  if (["createGitHubPullRequest", "reviewGitHubPullRequest"].includes(name))
    pull(0);
  if (
    [
      "getGitHubPullRequest",
      "updateGitHubPullRequest",
      "commentOnGitHubPullRequest",
      "mergeGitHubPullRequest",
    ].includes(name)
  )
    field("number", id);
  if (
    name === "updateGitHubPullRequest" &&
    get("body") === absent &&
    get("title") === absent
  )
    warnings.add("Supply a title or body change");
  if (name === "mergeGitHubPullRequest") {
    field("method", (v) => ["merge", "squash", "rebase"].includes(v), true);
    field("sha", (v) => text(v) && /^[a-f0-9]{40}$/u.test(v));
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
