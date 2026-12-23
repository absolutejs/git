import { test, expect } from "bun:test";
import { createGitHubIssueReceiver } from "../src/github-app";
const key = "a".repeat(64);
function fixture() {
  const c = {
    ref: null as string | null,
    writes: 0,
    leases: 0,
    repo: 1,
    change: {} as Record<string, unknown>,
    lost: false,
    large: false,
  };
  const receiver = createGitHubIssueReceiver({
    request: async () => ({
      repositoryFullName: "org/repo",
      repositoryId: 1,
      authorId: 2,
      title: "task",
      body: "description",
    }),
    lease: async () => {
      c.leases++;
      return { installationToken: "private", expiresAt: Date.now() + 10000 };
    },
    references: {
      async remember(_, ref) {
        c.ref = ref;
      },
      async read() {
        return c.ref;
      },
    },
    fetch: async (url, init) => {
      expect(init?.redirect).toBe("error");
      const root = "https://api.github.com/repos/org/repo";
      if (url === root)
        return Response.json({ id: c.repo, full_name: "org/repo" });
      const post = init?.method === "POST";
      if (post) {
        c.writes++;
        if (c.lost) throw Error("private");
      }
      if (c.large) return new Response("x".repeat(524289));
      const row = {
        id: 3,
        number: 4,
        repository_url: root,
        url: root + "/issues/4",
        user: { id: 2 },
        title: "task",
        body: "description\n\n<!-- absolutejs-operation:" + key + " -->",
        ...c.change,
      };
      if (post)
        expect(JSON.parse(String(init?.body))).toEqual({
          title: "task",
          body: row.body,
        });
      return Response.json(row, { status: post ? 201 : 200 });
    },
  });
  return { c, ...receiver };
}
test("created ID is confirmed independently with fresh leases and exact content", async () => {
  const { c, submit, lookup } = fixture();
  await submit(key, new AbortController().signal);
  expect(await lookup(key)).toEqual({
    status: "confirmed",
    operation: key,
    evidence: "3:4",
  });
  expect(c.leases).toBe(4);
  for (const change of [
    { user: { id: 1 } },
    { body: "changed" },
    { title: "other" },
    { id: 4 },
    { number: 5 },
    { repository_url: "elsewhere" },
    { pull_request: {} },
  ]) {
    c.change = change;
    expect((await lookup(key)).status).toBe("unknown");
  }
  c.change = {};
  c.large = true;
  expect((await lookup(key)).status).toBe("unknown");
  c.large = false;
  c.repo = 4;
  expect((await lookup(key)).status).toBe("unknown");
  expect(c.writes).toBe(1);
});
test("lost creation requires independently supplied ID, no retry", async () => {
  const { c, submit, lookup } = fixture();
  c.lost = true;
  await expect(submit(key, new AbortController().signal)).rejects.toThrow(
    "GitHub issue outcome requires verification",
  );
  expect((await lookup(key)).status).toBe("unknown");
  c.ref = "3:4";
  expect((await lookup(key)).status).toBe("confirmed");
  await expect(submit(key, new AbortController().signal)).rejects.toThrow();
  expect(c.writes).toBe(1);
});
test("approval loss or a changed request during credential lookup stops creation", async () => {
  for (const changed of [true, false]) {
    let posts = 0,
      allowed = true;
    const g = createGitHubIssueReceiver({
      request: async (_, purpose) => {
        if (!allowed && !changed) throw Error("revoked");
        if (!allowed) expect(purpose).toBe("dispatch");
        return {
          repositoryFullName: "org/repo",
          repositoryId: 1,
          authorId: 2,
          title: allowed ? "title" : "other",
          body: "body",
        };
      },
      references: {
        async read() {
          return null;
        },
        async remember() {},
      },
      lease: async (_, method) => {
        if (method === "POST") allowed = false;
        return { installationToken: "mock", expiresAt: Date.now() + 5000 };
      },
      fetch: async (_, i) => {
        if (i?.method === "POST") posts++;
        return Response.json({ id: 1, full_name: "org/repo" });
      },
    });
    await expect(g.submit(key, new AbortController().signal)).rejects.toThrow(
      "requires verification",
    );
    expect(allowed).toBe(false);
    expect(posts).toBe(0);
  }
});
