import type { LinkedProviderCredentialResolver } from "@absolutejs/linked-providers";
import {
  getBitbucketRepository,
  listBitbucketRepositoriesForUser,
  type BitbucketRepository,
} from "./bitbucket";
import { GitIngestionError } from "./index";
import { createLinkedIdentities } from "./linked-identities";

type Fetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/** A Bitbucket repository reached through a customer's own linked account.
 *
 *  `workspace` is repeated as `account` so this and the GitHub and GitLab
 *  clients hand back the same shape: a consumer grouping a picker by account
 *  should not have to know which host it is talking to. The id is a string
 *  because Bitbucket numbers nothing — it is UUIDs all the way down. */
export type BitbucketUserRepository = BitbucketRepository & {
  account: { id: string; login: string };
  /** Which linked account this was reached through. Not the workspace above:
   *  a customer may have authorized two Bitbucket accounts, and only the one
   *  that can see a repository can clone it. */
  linkedAccountId: string;
};

export class BitbucketUserCredentialUnavailableError extends GitIngestionError {}

const withAccount = (
  repository: BitbucketRepository,
  linkedAccountId: string,
): BitbucketUserRepository => ({
  ...repository,
  account: {
    id: repository.workspace.uuid,
    login: repository.workspace.slug,
  },
  linkedAccountId,
});

export const createBitbucketUserClient = (options: {
  /** Where the API lives. Bitbucket Data Center serves the same shape at
   *  another origin, which is why this is a parameter rather than a
   *  constant. */
  baseUrl?: string;
  credentials: LinkedProviderCredentialResolver;
  fetch?: Fetch;
  minTokenValidityMs?: number;
}) => {
  const identities = createLinkedIdentities({
    fetch: options.fetch,
    connectorProvider: "bitbucket",
    credentials: options.credentials,
    minTokenValidityMs: options.minTokenValidityMs ?? 60_000,
    unavailable: (message) =>
      new BitbucketUserCredentialUnavailableError(message),
  });
  const rest = {
    ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
  };

  const listForOne = (ownerRef: string, externalAccountId?: string) =>
    identities.withToken(
      ownerRef,
      async (accessToken, credential, request) =>
        (
          await listBitbucketRepositoriesForUser({
            accessToken,
            ...rest,
            fetch: request,
          })
        ).map((repository) =>
          withAccount(repository, credential.externalAccountId),
        ),
      externalAccountId,
    );

  /** Every repository this owner can reach, across every Bitbucket account
   *  they have linked. */
  const listRepositories = (ownerRef: string) =>
    identities.across(ownerRef, listForOne, (repository) => repository.id);

  const getForOne = (
    ownerRef: string,
    input: { fullName: string },
    externalAccountId?: string,
  ) =>
    identities.withToken(
      ownerRef,
      async (accessToken, credential, request) =>
        withAccount(
          await getBitbucketRepository({
            accessToken,
            fullName: input.fullName,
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
       *  first that admits to the repository answers. */
      externalAccountId?: string;
      fullName: string;
    },
  ) =>
    input.externalAccountId
      ? getForOne(ownerRef, input, input.externalAccountId)
      : identities.firstAnswering(ownerRef, (ref, accountId) =>
          getForOne(ref, input, accountId),
        );

  return { getRepository, listRepositories };
};
