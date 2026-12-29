import { linkedRequest, type LinkedFetch } from "./linked-request";
import type {
  LinkedProviderCredentialResolver,
  ResolvedLinkedProviderCredential,
} from "@absolutejs/linked-providers";
import { GitIngestionError } from "./index";
import type { LinkedListing } from "./linked-identities";
import {
  createGitHubPullRequest,
  createGitHubRepository,
  getGitHubUser,
  listGitHubAppInstallationsForUser,
  listGitHubAppRepositoriesForUser,
  type GitHubAppRepository,
  reviewGitHubPullRequest,
} from "./github-app";

type Fetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export type GitHubAppUserRepository = GitHubAppRepository & {
  account: { id: number; login: string };
  installationId: number;
  /** Which linked account this was reached through. Not the installation
   *  account above: an installation on an organisation is reachable through
   *  whichever member authorized, and only that account can list it again. */
  linkedAccountId: string;
  /**
   * What the installation this repository came through was granted: every
   * repository on the account, or only the ones somebody chose.
   *
   * Carried onto each repository because listing flattens the installations
   * away, and a caller that wants to say "anything you add later will appear"
   * has nowhere else to learn it from without repeating the installation
   * call.
   */
  repositorySelection: "all" | "selected";
  /** Where the installation this came through is configured on GitHub, or
   *  null when the response carried no link. */
  installationUrl: string | null;
};

export class GitHubUserCredentialUnavailableError extends GitIngestionError {}

export const createGitHubAppUserClient = (options: {
  credentials: LinkedProviderCredentialResolver;
  fetch?: Fetch;
  minTokenValidityMs?: number;
}) => {
  const credentialFor = async (ownerRef: string, bindingId?: string) => {
    const credential = await options.credentials.resolveCredential({
      connectorProvider: "github",
      ownerRef,
      purpose: "interactive_test",
      ...(bindingId ? { bindingId } : {}),
    });
    if (
      !credential ||
      credential.ownerRef !== ownerRef ||
      credential.connectorProvider !== "github" ||
      (bindingId !== undefined && credential.bindingId !== bindingId)
    )
      throw new GitHubUserCredentialUnavailableError(
        "A linked GitHub user credential is unavailable",
      );

    return credential;
  };

  /**
   * Every GitHub identity this owner has linked, or nothing when the resolver
   * does not keep more than one.
   *
   * A GitHub App installation belongs to an account, and `/user/installations`
   * only ever returns the installations the token's own user can reach. Two
   * personal accounts share none of each other's, so a caller with one
   * credential sees one account's repositories and has no way to know the
   * others exist. Asking for the bindings is how it finds out.
   */
  const githubBindings = async (ownerRef: string) => {
    const bindings = await options.credentials.listBindings({
      connectorProvider: "github",
      ownerRef,
      status: "active",
    });

    return bindings.filter((binding) => binding.connectorProvider === "github");
  };

  const withToken = <Result>(
    ownerRef: string,
    operation: (
      marker: string,
      credential: ResolvedLinkedProviderCredential,
      request: LinkedFetch,
    ) => Promise<Result>,
    bindingId?: string,
  ) =>
    linkedRequest(
      options.credentials,
      () => credentialFor(ownerRef, bindingId),
      options.minTokenValidityMs ?? 60000,
      options.fetch,
      operation,
    );
  const forOneIdentity = (ownerRef: string, bindingId?: string) =>
    withToken(
      ownerRef,
      async (userAccessToken, credential, request) => {
        const installations = await listGitHubAppInstallationsForUser({
          fetch: request,
          userAccessToken,
        });
        const repositories = await Promise.all(
          installations.map(async (installation) =>
            (
              await listGitHubAppRepositoriesForUser({
                fetch: request,
                installationId: installation.id,
                userAccessToken,
              })
            ).map((repository) => ({
              ...repository,
              account: installation.account,
              installationId: installation.id,
              installationUrl: installation.installationUrl,
              linkedAccountId: credential.externalAccountId,
              repositorySelection: installation.repositorySelection,
            })),
          ),
        );

        return repositories.flat();
      },
      bindingId,
    );

  /**
   * Every repository this owner can reach, across every GitHub identity they
   * have linked.
   *
   * One identity was the old behaviour and is still the fallback, for a
   * resolver that keeps one credential and returns no bindings. With more
   * than one, each is asked separately -- there is no endpoint that spans
   * them, because the question "which installations can you see" is only ever
   * asked of one token.
   *
   * Deduplicated by repository id: two people who have both linked, and who
   * both belong to the same organisation, reach the same installation and
   * would otherwise list its repositories twice. One failing identity does
   * not lose the others, but a failure with no successes at all is raised
   * rather than passed off as an empty account.
   */
  const listRepositories = async (
    ownerRef: string,
  ): Promise<LinkedListing<GitHubAppUserRepository>> => {
    const bindings = await githubBindings(ownerRef);
    if (bindings.length <= 1)
      return {
        repositories: await forOneIdentity(ownerRef, bindings[0]?.id),
        unreachable: [],
      };
    const settled = await Promise.allSettled(
      bindings.map((binding) => forOneIdentity(ownerRef, binding.id)),
    );
    const reached = settled.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    if (reached.length === 0) {
      const [first] = settled;
      throw first && first.status === "rejected"
        ? first.reason
        : new GitHubUserCredentialUnavailableError(
            "No linked GitHub identity could be reached",
          );
    }
    const seen = new Map<number, GitHubAppUserRepository>();
    for (const repository of reached.flat())
      if (!seen.has(repository.id)) seen.set(repository.id, repository);

    return {
      repositories: [...seen.values()],
      /* Named rather than dropped. An identity whose authorization has been
       * revoked takes its account's repositories with it, and a list that is
       * quietly short reads as repositories that have gone missing. */
      unreachable: settled.flatMap((result, index) => {
        const binding = bindings[index];
        if (result.status !== "rejected" || !binding) return [];

        return [
          {
            externalAccountId: binding.externalAccountId,
            reason:
              result.reason instanceof Error
                ? result.reason.message
                : String(result.reason),
            username: binding.username,
          },
        ];
      }),
    };
  };

  const oneRepository = (
    ownerRef: string,
    input: { installationId: number; repositoryId: number },
    bindingId?: string,
  ) =>
    withToken(
      ownerRef,
      async (userAccessToken, credential, request) => {
        const installations = await listGitHubAppInstallationsForUser({
          fetch: request,
          userAccessToken,
        });
        const installation = installations.find(
          (candidate) => candidate.id === input.installationId,
        );
        if (!installation)
          throw new GitIngestionError(
            "GitHub installation is not accessible to this user",
          );
        const repositories = await listGitHubAppRepositoriesForUser({
          fetch: request,
          installationId: installation.id,
          userAccessToken,
        });
        const repository = repositories.find(
          (candidate) => candidate.id === input.repositoryId,
        );
        if (!repository)
          throw new GitIngestionError(
            "GitHub repository is not accessible to this installation and user",
          );

        return {
          ...repository,
          linkedAccountId: credential.externalAccountId,
          account: installation.account,
          installationId: installation.id,
          installationUrl: installation.installationUrl,
          repositorySelection: installation.repositorySelection,
        };
      },
      bindingId,
    );

  /**
   * The installation belongs to one account, and only the identities with
   * access to that account can see it -- so with several linked, this is a
   * search for the one that can rather than a lookup through whichever
   * credential happened to resolve first.
   */
  const getRepository = async (
    ownerRef: string,
    input: { installationId: number; repositoryId: number },
  ) => {
    const bindings = await githubBindings(ownerRef);
    if (bindings.length <= 1)
      return oneRepository(ownerRef, input, bindings[0]?.id);
    let failure: unknown;
    for (const binding of bindings)
      try {
        return await oneRepository(ownerRef, input, binding.id);
      } catch (error) {
        failure = error;
      }
    throw failure instanceof Error
      ? failure
      : new GitIngestionError(
          "GitHub repository is not accessible to any linked identity",
        );
  };

  /** Reviews a pull request as the person themselves, with their linked
   *  GitHub App user credential: on GitHub it is their review. Throws
   *  GitHubUserCredentialUnavailableError when they have none linked. */
  const reviewPullRequest = (
    ownerRef: string,
    review: Omit<
      Parameters<typeof reviewGitHubPullRequest>[0],
      "fetch" | "token"
    >,
  ) =>
    withToken(ownerRef, (token, _credential, request) =>
      reviewGitHubPullRequest({
        ...review,
        fetch: request,
        token,
      }),
    );

  /** Opens a pull request as the person, with their linked GitHub App user
   *  credential, so GitHub shows them as its author. Throws
   *  GitHubUserCredentialUnavailableError when they have none linked. */
  const createPullRequest = (
    ownerRef: string,
    pullRequest: Omit<
      Parameters<typeof createGitHubPullRequest>[0],
      "fetch" | "installationToken"
    >,
  ) =>
    withToken(ownerRef, (token, _credential, request) =>
      createGitHubPullRequest({
        ...pullRequest,
        fetch: request,
        installationToken: token,
      }),
    );

  /**
   * Creates an empty repository as the person and says whether the App can
   * already reach it. The identity is the one that reached `installationId`
   * (`externalAccountId`, a repository listing's `linkedAccountId`), so with
   * two GitHub accounts linked the repository lands where it was asked for.
   * Under that identity's own account it is a personal repository; under any
   * other account the installation belongs to, an organization's. An
   * installation limited to selected repositories may not include it yet:
   * `accessible` is false then, and `installationUrl` is where to add it.
   */
  const createRepository = async (
    ownerRef: string,
    input: {
      externalAccountId?: string;
      installationId: number;
      name: string;
      private: boolean;
    },
  ): Promise<{ accessible: boolean; repository: GitHubAppUserRepository }> => {
    const bindings = await githubBindings(ownerRef);
    const binding = input.externalAccountId
      ? bindings.find(
          (entry) => entry.externalAccountId === input.externalAccountId,
        )
      : undefined;

    return withToken(
      ownerRef,
      async (userAccessToken, credential, request) => {
        if (
          input.externalAccountId !== undefined &&
          input.externalAccountId !== credential.externalAccountId
        )
          throw new GitHubUserCredentialUnavailableError(
            "The selected GitHub account is unavailable",
          );
        const installations = await listGitHubAppInstallationsForUser({
          fetch: request,
          userAccessToken,
        });
        const installation = installations.find(
          (entry) => entry.id === input.installationId,
        );
        if (!installation)
          throw new GitIngestionError(
            "That GitHub account is not reachable through this identity",
          );
        const user = await getGitHubUser({ fetch: request, userAccessToken });
        const created = await createGitHubRepository({
          fetch: request,
          name: input.name,
          owner: {
            kind:
              user.login.toLowerCase() ===
              installation.account.login.toLowerCase()
                ? "user"
                : "organization",
            login: installation.account.login,
          },
          private: input.private,
          userAccessToken,
        });
        const visible = await listGitHubAppRepositoriesForUser({
          fetch: request,
          installationId: installation.id,
          userAccessToken,
        });

        return {
          accessible: visible.some((entry) => entry.id === created.id),
          repository: {
            ...created,
            account: installation.account,
            installationId: installation.id,
            installationUrl: installation.installationUrl,
            linkedAccountId: credential.externalAccountId,
            repositorySelection: installation.repositorySelection,
          },
        };
      },
      binding?.id,
    );
  };

  return {
    createPullRequest,
    createRepository,
    getRepository,
    listRepositories,
    reviewPullRequest,
  };
};
