/**
 * Tests for the pure scoring layer. Run with:
 *
 *   npm run pipeline:test
 *
 * Uses node:test so the repo gains no test-framework dependency.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildScoreboard,
  findMapping,
  normaliseSkipRate,
  rankPosts,
  scorePost,
} from "./scoreboard.mts";
import type { CreativeMapping } from "./scoreboard.mts";
import type { InsightsSnapshot, MediaSnapshot, ScoredPost } from "./types.mts";

const reel = (
  id: string,
  metrics: MediaSnapshot["metrics"],
  caption?: string,
): MediaSnapshot => ({
  media: {
    id,
    caption,
    mediaType: "VIDEO",
    mediaProductType: "REELS",
    permalink: `https://instagram.com/reel/${id}`,
    timestamp: "2026-08-11T17:00:00+0000",
  },
  metrics,
  unsupported: [],
});

/** A fully-formed ScoredPost, so ranking tests only state the fields they care about. */
const scored = (overrides: Partial<ScoredPost> & { mediaId: string }): ScoredPost => ({
  permalink: `https://instagram.com/reel/${overrides.mediaId}`,
  postedAt: "2026-08-11T17:00:00+0000",
  mediaProductType: "REELS",
  views: 1000,
  reach: 900,
  shares: 0,
  saved: 0,
  likes: 0,
  comments: 0,
  sharesPerMille: 0,
  ...overrides,
});

const MAPPINGS: readonly CreativeMapping[] = [
  {
    creative: "chat-mockup",
    captionIncludes: "beats a spreadsheet",
    durationSeconds: 20,
  },
  { creative: "invoice-card", captionIncludes: "the real monthly cost" },
];

test("scorePost converts watch time from milliseconds to seconds", () => {
  const scored = scorePost(reel("a", { ig_reels_avg_watch_time: 7350 }), []);
  assert.equal(scored.avgWatchTimeSeconds, 7.35);
});

test("scorePost computes shares per 1,000 views", () => {
  const scored = scorePost(reel("a", { views: 4000, shares: 30 }), []);
  assert.equal(scored.sharesPerMille, 7.5);
});

test("scorePost does not divide by zero on a post with no views", () => {
  const scored = scorePost(reel("a", { views: 0, shares: 0 }), []);
  assert.equal(scored.sharesPerMille, 0);
});

test("scorePost derives hold rate only when the creative duration is known", () => {
  const withDuration = scorePost(
    reel("a", { ig_reels_avg_watch_time: 10000 }, "Beats a spreadsheet, no?"),
    MAPPINGS,
  );
  assert.equal(withDuration.creative, "chat-mockup");
  assert.equal(withDuration.holdRate, 0.5);

  const withoutDuration = scorePost(
    reel("b", { ig_reels_avg_watch_time: 10000 }, "The real monthly cost"),
    MAPPINGS,
  );
  assert.equal(withoutDuration.creative, "invoice-card");
  assert.equal(withoutDuration.holdRate, undefined);
});

test("scorePost tolerates a media item the API returned no metrics for", () => {
  const scored = scorePost(reel("a", {}), []);
  assert.equal(scored.views, 0);
  assert.equal(scored.shares, 0);
  assert.equal(scored.avgWatchTimeSeconds, undefined);
  assert.equal(scored.skipRate, undefined);
});

test("normaliseSkipRate accepts both percentage and fraction forms", () => {
  assert.equal(normaliseSkipRate(45), 0.45);
  assert.equal(normaliseSkipRate(0.45), 0.45);
  assert.equal(normaliseSkipRate(undefined), undefined);
});

test("findMapping prefers a pinned post id over the caption", () => {
  const pinned: readonly CreativeMapping[] = [
    { creative: "outage-notice", captionIncludes: "how many outages", bufferPostId: "post-1" },
    { creative: "invoice-card", captionIncludes: "Save your weekend" },
  ];

  // Caption was edited after scheduling; the id still resolves it correctly.
  assert.equal(
    findMapping("Save your weekend with the new planner", pinned, "post-1")?.creative,
    "outage-notice",
  );
  // With no id, it falls back to the caption and resolves to the other creative.
  assert.equal(
    findMapping("Save your weekend with the new planner", pinned)?.creative,
    "invoice-card",
  );
  // An unknown id falls through to caption matching rather than returning nothing.
  assert.equal(
    findMapping("how many outages per month", pinned, "unknown")?.creative,
    "outage-notice",
  );
});

test("findMapping matches captions case-insensitively", () => {
  const found = findMapping("BEATS A SPREADSHEET", MAPPINGS);
  assert.equal(found?.creative, "chat-mockup");
  assert.equal(findMapping(undefined, MAPPINGS), undefined);
  assert.equal(findMapping("unrelated caption", MAPPINGS), undefined);
});

test("rankPosts orders by shares per mille, not by likes", () => {
  const posts: readonly ScoredPost[] = [
    scored({ mediaId: "popular", sharesPerMille: 2, likes: 9000 }),
    scored({ mediaId: "shared", sharesPerMille: 9, likes: 12 }),
  ];

  assert.deepEqual(
    rankPosts(posts).map((p) => p.mediaId),
    ["shared", "popular"],
  );
});

test("rankPosts breaks ties deterministically", () => {
  const tied: readonly ScoredPost[] = [
    scored({ mediaId: "zzz", sharesPerMille: 5 }),
    scored({ mediaId: "aaa", sharesPerMille: 5 }),
  ];

  assert.deepEqual(
    rankPosts(tied).map((p) => p.mediaId),
    ["aaa", "zzz"],
  );
  // Reversing the input must not change the output.
  assert.deepEqual(
    rankPosts([...tied].reverse()).map((p) => p.mediaId),
    ["aaa", "zzz"],
  );
});

test("rankPosts does not mutate its input", () => {
  const posts: readonly ScoredPost[] = [
    scored({ mediaId: "a", sharesPerMille: 1 }),
    scored({ mediaId: "b", sharesPerMille: 9 }),
  ];
  const before = posts.map((p) => p.mediaId);
  rankPosts(posts);
  assert.deepEqual(
    posts.map((p) => p.mediaId),
    before,
  );
});

test("buildScoreboard is deterministic across repeated builds", () => {
  const snapshot: InsightsSnapshot = {
    fetchedAt: "2026-08-13T09:00:00.000Z",
    igUserId: "17841400000000000",
    snapshots: [
      reel("a", { views: 1000, shares: 5 }),
      reel("b", { views: 1000, shares: 20 }),
      reel("c", { views: 1000, shares: 20 }),
    ],
  };

  const first = buildScoreboard(snapshot, MAPPINGS);
  const second = buildScoreboard(snapshot, MAPPINGS);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.deepEqual(
    first.posts.map((p) => p.mediaId),
    ["b", "c", "a"],
  );
});
