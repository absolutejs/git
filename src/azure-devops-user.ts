import type { LinkedProviderCredentialResolver } from "@absolutejs/linked-providers";
import {
  getAzureDevOpsRepository,
  listAzureDevOpsRepositoriesForUser,
  type AzureDevOpsRepository,
} from "./azure-devops";
import { GitIngestionError } from "./index";
import { createLinkedIdentities } from "./linked-identities";

type Fetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/** An Azure DevOps repository reached through a customer's own linked
 *  account.
 *
 *  `account` is the organization, so a picker can group by it the way it
 *  groups the other hosts by owner. The project is not the account: several
 *  projects share one organization, and it is already in `fullName`. */
export type AzureDevOpsUserRepository = AzureDevOpsRepository & {
  account: { id: string; login: string };
  /** Which linked account this was reached through. Not the organization
   *  above: a customer may have authorized two Entra accounts, and only the
   *  one that can see a repository can clone it. */
  linkedAccountId: string;
};

export class AzureDevOpsUserCredentialUnavailableError extends GitIngestionError {}

const withAccount = (
  repository: AzureDevOpsRepository,
  linkedAccountId: string,
): AzureDevOpsUserRepository => ({
  ...repository,
  account: { id: repository.organization, login: repository.organization },
  linkedAccountId,
});

export const createAzureDevOpsUserClient = (options: {
  connectorProvider?: string;
  credentials: LinkedProviderCredentialResolver;
  fetch?: Fetch;
  minTokenValidityMs?: number;
}) => {
  const identities = createLinkedIdentities({
    fetch: options.fetch,
    connectorProvider: options.connectorProvider ?? "azure-devops",
    credentials: options.credentials,
    /* An Entra access token lives an hour -- short enough that a large clone
     * can outlast one -- so a generous validity window is asked for rather
     * than the usual minute. */
    minTokenValidityMs: options.minTokenValidityMs ?? 300_000,
    unavailable: (message) =>
      new AzureDevOpsUserCredentialUnavailableError(message),
  });
  const rest = {};

  const listForOne = (ownerRef: string, externalAccountId?: string) =>
    identities.withToken(
      ownerRef,
      async (accessToken, credential, request) =>
        (
          await listAzureDevOpsRepositoriesForUser({
            accessToken,
            ...rest,
            fetch: request,
          })
        ).map((repository) =>
          withAccount(repository, credential.externalAccountId),
        ),
      externalAccountId,
    );

  /** Every repository this owner can reach, across every Azure DevOps account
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
          await getAzureDevOpsRepository({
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
