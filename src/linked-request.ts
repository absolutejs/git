import {
  requireScopedResolver,
  type LinkedProviderCredentialResolver,
  type ResolvedLinkedProviderCredential,
} from "@absolutejs/linked-providers";
export type LinkedFetch = (
  input: string | Request | URL,
  init?: RequestInit,
) => Promise<Response>;
export async function linkedRequest<T>(
  resolver: LinkedProviderCredentialResolver,
  resolve: () => Promise<ResolvedLinkedProviderCredential>,
  minimum: number,
  transport: LinkedFetch | undefined,

  work: (
    marker: string,
    credential: ResolvedLinkedProviderCredential,
    request: LinkedFetch,
  ) => Promise<T>,
) {
  requireScopedResolver(resolver);
  const first = await resolve();
  const marker = "linked-request";
  let unused = true;
  const request: LinkedFetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    if (
      headers.get("authorization") !== "Bearer " + marker ||
      new URL(url instanceof Request ? url.url : url).protocol !== "https:"
    )
      throw Error("Invalid linked Git request");
    const current = unused ? first : await resolve();
    unused = false;
    if (
      current.grantId !== first.grantId ||
      current.bindingId !== first.bindingId ||
      current.externalAccountId !== first.externalAccountId
    )
      throw Error("Linked Git account changed");
    const lease = await resolver.getAccessToken(current, {
      minValidityMs: minimum,
    });
    init?.signal?.throwIfAborted();
    headers.set("authorization", "Bearer " + lease.accessToken);
    const response = await (transport ?? fetch)(url, {
      ...init,
      headers,
      redirect: "error",
    });
    if (!response.ok) {
      const code =
        response.status === 401
          ? "unauthorized"
          : response.status === 403
            ? "insufficient_scope"
            : response.status === 429
              ? "rate_limited"
              : "provider_error";
      await resolver.reportFailure(current, { code });
    }
    return response;
  };
  return work(marker, first, request);
}
