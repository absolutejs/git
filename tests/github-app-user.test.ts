import { describe, expect, test } from "bun:test";
import type {
  LinkedProviderCredentialFailureReport,
  LinkedProviderCredentialResolver,
  ResolvedLinkedProviderCredential,
} from "@absolutejs/linked-providers";
import {
  createGitHubAppUserClient,
  GitHubUserCredentialUnavailableError,
} from "../src/github-app-user";

/** The repositories out of a listing, for the assertions that only care about
 *  those. The accounts a listing could not reach are checked where that is the
 *  point. */
const listing = async <Repository>(
  client: {
    listRepositories: (
      ownerRef: string,
    ) => Promise<{ repositories: Repository[] }>;
  },
  ownerRef: string,
) => (await client.listRepositories(ownerRef)).repositories;

const credential: ResolvedLinkedProviderCredential = {
  authProviderKey: "github",
  bindingId: "binding-1",
  connectorProvider: "github",
  externalAccountId: "octocat",
  externalAccountType: "user",
  grantId: "grant-1",
  ownerRef: "user-1",
  providerFamily: "github",
  scopes: [],
};

const resolver = (reports: LinkedProviderCredentialFailureReport[] = []) =>
  ({
    mode: "synthetic" as const,
    getAccessToken: async () => ({
      accessToken: "ghu_token",
      grantedScopes: [],
    }),
    listBindings: async () => [],
    reportFailure: async (_credential, report) => {
      reports.push(report);
    },
    resolveCredential: async ({ ownerRef, connectorProvider }) =>
      ownerRef === "user-1" && connectorProvider === "github"
        ? credential
        : null,
  }) satisfies LinkedProviderCredentialResolver;

const githubFetch = async (input: string | URL | Request) => {
  const url = String(input);
  if (url.includes("/user/installations?"))
    return Response.json({
      installations: [
        {
          account: { id: 7, login: "absolutejs" },
          id: 11,
          html_url: "https://github.com/settings/installations/11",
          repository_selection: "selected",
        },
      ],
    });
  if (url.includes("/user/installations/11/repositories?"))
    return Response.json({
      repositories: [
        {
          clone_url: "https://github.com/absolutejs/PAAS.git",
          default_branch: "main",
          full_name: "absolutejs/PAAS",
          html_url: "https://github.com/absolutejs/PAAS",
          id: 23,
          private: true,
        },
      ],
    });

  return new Response("not found", { status: 404 });
};

describe("GitHub App user client", () => {
  test("discovers repositories through a linked credential lease", async () => {
    const client = createGitHubAppUserClient({
      credentials: resolver(),
      fetch: githubFetch,
    });

    expect(await listing(client, "user-1")).toEqual([
      {
        account: { id: 7, login: "absolutejs" },
        cloneUrl: "https://github.com/absolutejs/PAAS.git",
        defaultBranch: "main",
        fullName: "absolutejs/PAAS",
        id: 23,
        installationId: 11,
        installationUrl: "https://github.com/settings/installations/11",
        linkedAccountId: "octocat",
        private: true,
        repositorySelection: "selected",
        webUrl: "https://github.com/absolutejs/PAAS",
      },
    ]);
  });

  test("carries what each installation was granted onto its repositories", async () => {
    /* Two installations, granted differently. Listing flattens them into one
       array, so without this on each repository a caller cannot tell which
       account will show a repository added tomorrow and which will not. */
    const twoInstallations = async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/user/installations?"))
        return Response.json({
          installations: [
            {
              account: { id: 7, login: "absolutejs" },
              id: 11,
              html_url: "https://github.com/settings/installations/11",
              repository_selection: "selected",
            },
            {
              account: { id: 8, login: "acme" },
              id: 12,
              html_url: "https://github.com/settings/installations/11",
              repository_selection: "all",
            },
          ],
        });
      const repository = (id: number, fullName: string) => ({
        clone_url: `https://github.com/${fullName}.git`,
        default_branch: "main",
        full_name: fullName,
        html_url: `https://github.com/${fullName}`,
        id,
        private: false,
      });
      if (url.includes("/user/installations/11/repositories?"))
        return Response.json({
          repositories: [repository(23, "absolutejs/PAAS")],
        });
      if (url.includes("/user/installations/12/repositories?"))
        return Response.json({ repositories: [repository(24, "acme/site")] });

      return new Response("not found", { status: 404 });
    };
    const client = createGitHubAppUserClient({
      credentials: resolver(),
      fetch: twoInstallations,
    });

    expect(
      (await listing(client, "user-1")).map((entry) => [
        entry.fullName,
        entry.repositorySelection,
      ]),
    ).toEqual([
      ["absolutejs/PAAS", "selected"],
      ["acme/site", "all"],
    ]);
  });

  test("validates installation and repository access", async () => {
    const client = createGitHubAppUserClient({
      credentials: resolver(),
      fetch: githubFetch,
    });

    expect(
      await client.getRepository("user-1", {
        installationId: 11,
        repositoryId: 23,
      }),
    ).toMatchObject({
      fullName: "absolutejs/PAAS",
      installationId: 11,
      repositorySelection: "selected",
    });
  });

  test("requires a linked GitHub credential", async () => {
    const client = createGitHubAppUserClient({
      credentials: resolver(),
      fetch: githubFetch,
    });

    expect(client.listRepositories("missing-user")).rejects.toBeInstanceOf(
      GitHubUserCredentialUnavailableError,
    );
  });

  test("reports GitHub authorization failures to the resolver", async () => {
    const reports: LinkedProviderCredentialFailureReport[] = [];
    const client = createGitHubAppUserClient({
      credentials: resolver(reports),
      fetch: async () => new Response("unauthorized", { status: 401 }),
    });

    await expect(client.listRepositories("user-1")).rejects.toThrow(
      "GitHub status 401",
    );
    expect(reports).toEqual([{ code: "unauthorized" }]);
  });

  test("lists across every linked GitHub identity, not just the first", async () => {
    /* A GitHub App installation belongs to an account, and
       `/user/installations` only returns the ones that token's own user can
       reach. Two personal accounts share none of each other's, so a customer
       who links both sees one account's repositories unless each identity is
       asked separately. */
    const tokens: Record<string, string> = {
      "binding-a": "ghu_a",
      "binding-b": "ghu_b",
    };
    const perToken: Record<string, { account: string; id: number }> = {
      ghu_a: { account: "absolutejs", id: 11 },
      ghu_b: { account: "alexkahndev", id: 22 },
    };
    const many: LinkedProviderCredentialResolver = {
      mode: "synthetic" as const,
      getAccessToken: async (used: ResolvedLinkedProviderCredential) => ({
        accessToken: tokens[used.bindingId] ?? "ghu_none",
        grantedScopes: [],
      }),
      listBindings: async () => [
        { connectorProvider: "github", id: "binding-a" },
        { connectorProvider: "github", id: "binding-b" },
      ],
      reportFailure: async () => undefined,
      resolveCredential: async ({ bindingId }: { bindingId?: string }) => ({
        ...credential,
        bindingId: bindingId ?? "binding-a",
      }),
    } as unknown as LinkedProviderCredentialResolver;
    const byToken = async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const auth = String(
        new Headers(init?.headers).get("authorization") ?? "",
      ).replace("Bearer ", "");
      const who = perToken[auth];
      if (!who) return new Response("unauthorized", { status: 401 });
      const url = String(input);
      if (url.includes("/user/installations?"))
        return Response.json({
          installations: [
            {
              account: { id: who.id, login: who.account },
              html_url: `https://github.com/settings/installations/${who.id}`,
              id: who.id,
              repository_selection: "all",
            },
          ],
        });

      return Response.json({
        repositories: [
          {
            clone_url: `https://github.com/${who.account}/only.git`,
            default_branch: "main",
            full_name: `${who.account}/only`,
            html_url: `https://github.com/${who.account}/only`,
            id: who.id * 100,
            private: false,
          },
        ],
      });
    };

    const client = createGitHubAppUserClient({
      credentials: many,
      fetch: byToken,
    });

    expect(
      (await listing(client, "user-1")).map((r) => r.fullName).sort(),
    ).toEqual(["absolutejs/only", "alexkahndev/only"]);
  });
});

describe("acting as the person", () => {
  test("opens a pull request and reviews with the person's own token", async () => {
    const seen: Array<{ token: string | null; url: string }> = [];
    const asPerson = async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      seen.push({
        token: new Headers(init?.headers).get("authorization"),
        url: String(input),
      });
      if (String(input).endsWith("/pulls"))
        return Response.json({
          base: { ref: "main" },
          draft: true,
          head: { ref: "studio/dana", sha: "b".repeat(40) },
          html_url: "https://github.com/absolutejs/app/pull/9",
          node_id: "PR_9",
          number: 9,
          state: "open",
          title: "Dana's change",
        });
      return Response.json({ id: 3, state: "APPROVED" });
    };
    const client = createGitHubAppUserClient({
      credentials: resolver(),
      fetch: asPerson,
    });
    const opened = await client.createPullRequest("user-1", {
      base: "main",
      draft: true,
      head: "studio/dana",
      repositoryFullName: "absolutejs/app",
      title: "Dana's change",
    });
    expect(opened.number).toBe(9);
    await client.reviewPullRequest("user-1", {
      event: "APPROVE",
      number: 9,
      repositoryFullName: "absolutejs/app",
    });
    expect(seen.map((entry) => entry.url)).toEqual([
      "https://api.github.com/repos/absolutejs/app/pulls",
      "https://api.github.com/repos/absolutejs/app/pulls/9/reviews",
    ]);
    // The linked credential, not an installation token.
    expect(new Set(seen.map((entry) => entry.token)).size).toBe(1);
    expect(seen[0]?.token).not.toContain("ghs_");
  });
});

describe("createRepository", () => {
  /* GitHub as the person "octocat" sees it: one installation on the
   * absolutejs organization (selected repositories), and on POST a new
   * repository that the installation lists only when `listed` is set. */
  const creationFetch =
    (options: { listed: boolean; seen: string[] }) =>
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      options.seen.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "https://api.github.com/user")
        return Response.json({
          email: null,
          id: 9,
          login: "octocat",
          name: null,
        });
      if (url.includes("/orgs/absolutejs/repos") && init?.method === "POST")
        return Response.json(
          {
            clone_url: "https://github.com/absolutejs/shop.git",
            default_branch: "main",
            full_name: "absolutejs/shop",
            html_url: "https://github.com/absolutejs/shop",
            id: 501,
            private: true,
          },
          { status: 201 },
        );
      if (url.includes("/user/installations/11/repositories?"))
        return Response.json({
          repositories: options.listed
            ? [
                {
                  clone_url: "https://github.com/absolutejs/shop.git",
                  default_branch: "main",
                  full_name: "absolutejs/shop",
                  html_url: "https://github.com/absolutejs/shop",
                  id: 501,
                  private: true,
                },
              ]
            : [],
        });

      return githubFetch(input);
    };

  test("creates under the organization the installation belongs to", async () => {
    const seen: string[] = [];
    const client = createGitHubAppUserClient({
      credentials: resolver(),
      fetch: creationFetch({ listed: true, seen }),
    });
    const created = await client.createRepository("user-1", {
      installationId: 11,
      name: "shop",
      private: true,
    });
    expect(seen).toContain("POST https://api.github.com/orgs/absolutejs/repos");
    expect(created.accessible).toBe(true);
    expect(created.repository).toMatchObject({
      account: { login: "absolutejs" },
      fullName: "absolutejs/shop",
      id: 501,
      installationId: 11,
      linkedAccountId: "octocat",
      repositorySelection: "selected",
    });
  });

  test("says when a selected-repositories installation cannot see it yet", async () => {
    const client = createGitHubAppUserClient({
      credentials: resolver(),
      fetch: creationFetch({ listed: false, seen: [] }),
    });
    const created = await client.createRepository("user-1", {
      installationId: 11,
      name: "shop",
      private: true,
    });
    expect(created.accessible).toBe(false);
    expect(created.repository.installationUrl).toBe(
      "https://github.com/settings/installations/11",
    );
  });

  test("an installation this identity cannot reach is refused before creating", async () => {
    const seen: string[] = [];
    const client = createGitHubAppUserClient({
      credentials: resolver(),
      fetch: creationFetch({ listed: true, seen }),
    });
    await expect(
      client.createRepository("user-1", {
        installationId: 999,
        name: "shop",
        private: true,
      }),
    ).rejects.toThrow("not reachable");
    expect(seen.some((entry) => entry.startsWith("POST"))).toBe(false);
  });
});

test("GitHub lookup preserves the linked identity used for the selected repository", async () => {
  const client = createGitHubAppUserClient({
    credentials: resolver(),
    fetch: githubFetch,
  });
  const repo = await client.getRepository("user-1", {
    installationId: 11,
    repositoryId: 23,
  });
  expect(repo).toHaveProperty("linkedAccountId", "octocat");
});
test("GitHub creation refuses a different selected account before any provider call", async () => {
  let requests = 0;
  const client = createGitHubAppUserClient({
    credentials: resolver(),
    fetch: async () => {
      requests++;
      return Response.json({ installations: [] });
    },
  });
  await expect(
    client.createRepository("user-1", {
      externalAccountId: "unavailable",
      installationId: 11,
      name: "example",
      private: true,
    }),
  ).rejects.toBeInstanceOf(GitHubUserCredentialUnavailableError);
  expect(requests).toBe(0);
});
test("GitHub validates the returned binding even with one listed account", async () => {
  let requests = 0;
  const credentials = {
    ...resolver(),
    listBindings: async () => [
      {
        id: "selected",
        connectorProvider: "github",
        externalAccountId: "octocat",
      },
    ],
  } as unknown as LinkedProviderCredentialResolver;
  const client = createGitHubAppUserClient({
    credentials,
    fetch: async () => {
      requests++;
      return Response.json({ installations: [] });
    },
  });
  await expect(client.listRepositories("user-1")).rejects.toBeInstanceOf(
    GitHubUserCredentialUnavailableError,
  );
  expect(requests).toBe(0);
});
