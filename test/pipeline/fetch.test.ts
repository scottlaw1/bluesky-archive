import { beforeEach, describe, expect, it, vi } from "vitest";

// fetchAllMyPosts constructs its own AtpAgent for the public AppView, so we
// replace the AtpAgent class with a stub whose getAuthorFeed we control.
const { getAuthorFeed, constructedWith } = vi.hoisted(() => ({
  getAuthorFeed: vi.fn(),
  constructedWith: [] as unknown[],
}));

vi.mock("@atproto/api", () => ({
  AtpAgent: class {
    getAuthorFeed = getAuthorFeed;
    constructor(opts: unknown) {
      constructedWith.push(opts);
    }
  },
}));

const { fetchAllMyPosts } = await import("../../src/pipeline/fetch.js");

const MY_DID = "did:plc:me";

function authedAgent(did: string | null = MY_DID) {
  return { session: did ? { did } : undefined } as any;
}

function makePost(overrides: Record<string, unknown> = {}) {
  return {
    uri: "at://did:plc:me/app.bsky.feed.post/1",
    cid: "cid1",
    author: { did: MY_DID, handle: "me.bsky.social" },
    record: { text: "hello", createdAt: "2026-01-01T00:00:00.000Z" },
    indexedAt: "2026-01-01T00:00:05.000Z",
    replyCount: 1,
    repostCount: 2,
    likeCount: 3,
    quoteCount: 4,
    ...overrides,
  };
}

function page(posts: unknown[], cursor?: string) {
  return { data: { feed: posts.map((post) => ({ post })), cursor } };
}

describe("fetchAllMyPosts", () => {
  beforeEach(() => {
    getAuthorFeed.mockReset();
    constructedWith.length = 0;
  });

  it("throws when the agent has no session", async () => {
    await expect(fetchAllMyPosts(authedAgent(null))).rejects.toThrow(
      "Agent is not authenticated"
    );
    expect(getAuthorFeed).not.toHaveBeenCalled();
  });

  it("reads from the public AppView", async () => {
    getAuthorFeed.mockResolvedValueOnce(page([]));

    await fetchAllMyPosts(authedAgent());

    expect(constructedWith).toEqual([
      { service: "https://public.api.bsky.app" },
    ]);
  });

  it("requests the feed with replies included and no cursor on the first page", async () => {
    getAuthorFeed.mockResolvedValueOnce(page([]));

    await fetchAllMyPosts(authedAgent());

    expect(getAuthorFeed).toHaveBeenCalledTimes(1);
    expect(getAuthorFeed).toHaveBeenCalledWith({
      actor: MY_DID,
      limit: 100,
      filter: "posts_with_replies",
    });
  });

  it("maps a post into a FetchedPost", async () => {
    const post = makePost();
    getAuthorFeed.mockResolvedValueOnce(page([post]));

    const result = await fetchAllMyPosts(authedAgent());

    expect(result).toEqual([
      {
        uri: post.uri,
        cid: "cid1",
        authorHandle: "me.bsky.social",
        authorDid: MY_DID,
        text: "hello",
        createdAt: "2026-01-01T00:00:00.000Z",
        indexedAt: "2026-01-01T00:00:05.000Z",
        replyCount: 1,
        repostCount: 2,
        likeCount: 3,
        quoteCount: 4,
        raw: post,
      },
    ]);
  });

  it("applies defaults when record text, createdAt and counts are missing", async () => {
    const post = makePost({
      record: {},
      replyCount: undefined,
      repostCount: undefined,
      likeCount: undefined,
      quoteCount: undefined,
    });
    getAuthorFeed.mockResolvedValueOnce(page([post]));

    const [result] = await fetchAllMyPosts(authedAgent());

    expect(result).toMatchObject({
      text: "",
      createdAt: post.indexedAt,
      replyCount: 0,
      repostCount: 0,
      likeCount: 0,
      quoteCount: 0,
    });
  });

  it("skips posts authored by someone else (reposts)", async () => {
    const mine = makePost();
    const theirs = makePost({
      uri: "at://did:plc:other/app.bsky.feed.post/9",
      author: { did: "did:plc:other", handle: "other.bsky.social" },
    });
    getAuthorFeed.mockResolvedValueOnce(page([theirs, mine]));

    const result = await fetchAllMyPosts(authedAgent());

    expect(result.map((p) => p.uri)).toEqual([mine.uri]);
  });

  it("paginates until no cursor is returned", async () => {
    const p1 = makePost({ uri: "at://me/1", cid: "c1" });
    const p2 = makePost({ uri: "at://me/2", cid: "c2" });
    const p3 = makePost({ uri: "at://me/3", cid: "c3" });
    getAuthorFeed
      .mockResolvedValueOnce(page([p1], "cursor-a"))
      .mockResolvedValueOnce(page([p2], "cursor-b"))
      .mockResolvedValueOnce(page([p3]));

    const result = await fetchAllMyPosts(authedAgent());

    expect(result.map((p) => p.uri)).toEqual([p1.uri, p2.uri, p3.uri]);
    expect(getAuthorFeed).toHaveBeenCalledTimes(3);
    expect(getAuthorFeed.mock.calls[0]?.[0]).not.toHaveProperty("cursor");
    expect(getAuthorFeed.mock.calls[1]?.[0]).toMatchObject({
      cursor: "cursor-a",
      filter: "posts_with_replies",
    });
    expect(getAuthorFeed.mock.calls[2]?.[0]).toMatchObject({
      cursor: "cursor-b",
    });
  });

  it("propagates API errors", async () => {
    getAuthorFeed.mockRejectedValueOnce(new Error("rate limited"));

    await expect(fetchAllMyPosts(authedAgent())).rejects.toThrow(
      "rate limited"
    );
  });
});
