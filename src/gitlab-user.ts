import type { LinkedProviderCredentialResolver } from "@absolutejs/linked-providers";
import { GitIngestionError } from "./index";
import { createLinkedIdentities } from "./linked-identities";
import {
  getGitLabProject,
  listGitLabProjectsForUser,
  type GitLabRepository,
} from "./gitlab";

type Fetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/** A GitLab project reached through a customer's own linked account.
 *
 *  `namespace` is repeated as `account` so this and the GitHub App client
 *  hand back the same shape: a consumer grouping a picker by account should
 *  not have to know which host it is talking to. */
export type GitLabUserRepository = GitLabRepository & {
  account: { id: number; login: string };
  /** Which linked account this was reached through. Not the namespace above:
   *  a customer may have authorized two GitLab accounts, and only the one
   *  that can see a repository can clone it. */
  linkedAccountId: string;
};

export class GitLabUserCredentialUnavailableError extends GitIngestionError {}

const withAccount = (
  repository: GitLabRepository,
  linkedAccountId: string,
): GitLabUserRepository => ({
  ...repository,
  account: {
    id: repository.namespace.id,
    login: repository.namespace.fullPath,
  },
  linkedAccountId,
});

export const createGitLabUserClient = (options: {
  /** Where the instance lives. Defaults to gitlab.com; a self-managed server
   *  is the same API at a different origin, which is most of why this is a
   *  parameter rather than a constant. */
  baseUrl?: string;
  /** How this instance's credential is filed. Defaults to `gitlab`, which is
   *  gitlab.com. Required with any other `baseUrl`: without it a customer's
   *  gitlab.com token would be sent to that server. */
  connectorProvider?: string;
  credentials: LinkedProviderCredentialResolver;
  fetch?: Fetch;
  minTokenValidityMs?: number;
}) => {
  if (
    options.connectorProvider === undefined &&
    options.baseUrl !== undefined &&
    new URL(options.baseUrl).origin !== "https://gitlab.com"
  )
    throw new Error(
      "A GitLab instance other than gitlab.com needs its own connectorProvider",
    );
  const identities = createLinkedIdentities({
    fetch: options.fetch,
    connectorProvider: options.connectorProvider ?? "gitlab",
    credentials: options.credentials,
    minTokenValidityMs: options.minTokenValidityMs ?? 60_000,
    unavailable: (message) => new GitLabUserCredentialUnavailableError(message),
  });
  const rest = {
    ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
  };

  const listForOne = (ownerRef: string, externalAccountId?: string) =>
    identities.withToken(
      ownerRef,
      async (accessToken, credential, request) =>
        (
          await listGitLabProjectsForUser({
            accessToken,
            ...rest,
            fetch: request,
          })
        ).map((repository) =>
          withAccount(repository, credential.externalAccountId),
        ),
      externalAccountId,
    );

  /** Every project this owner can reach, across every GitLab account they
   *  have linked. */
  const listRepositories = (ownerRef: string) =>
    identities.across(ownerRef, listForOne, (repository) => repository.id);

  const getForOne = (
    ownerRef: string,
    input: { projectId: number | string },
    externalAccountId?: string,
  ) =>
    identities.withToken(
      ownerRef,
      async (accessToken, credential, request) =>
        withAccount(
          await getGitLabProject({
            accessToken,
            projectId: input.projectId,
            ...rest,
            fetch: request,
          }),
          credential.externalAccountId,
        ),
      externalAccountId,
    );

  const getRepository = (
    ownerRef: string,
    input: {
      /** Which linked account to ask. Omitted, every one is asked and the
       *  first that admits to the project answers. */
      externalAccountId?: string;
      projectId: number | string;
    },
  ) =>
    input.externalAccountId
      ? getForOne(ownerRef, input, input.externalAccountId)
      : identities.firstAnswering(ownerRef, (ref, accountId) =>
          getForOne(ref, input, accountId),
        );

  return { getRepository, listRepositories };
};
