/**
 * Tests for the pure report layer.
 *
 *   npm run pipeline:test
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DEFAULT_MIN_VIEWS_FOR_RANKING,
  buildReport,
  diffPosts,
  label,
  rankable,
  unmappedCreatives,
} from "./report.mts";
import { parseProposals } from "./push-ideas.mts";
import type { ScoredPost, Scoreboard } from "./types.mts";

const post = (overrides: Partial<ScoredPost> & { mediaId: string }): ScoredPost => ({
  permalink: `https://instagram.com/reel/${overrides.mediaId}`,
  postedAt: "2026-08-11T17:00:00.000Z",
  mediaProductType: "REELS",
  views: 100,
  reach: 80,
  shares: 0,
  saved: 0,
  likes: 0,
  comments: 0,
  sharesPerMille: 0,
  ...overrides,
});

const board = (posts: readonly ScoredPost[]): Scoreboard => ({
  builtAt: "2026-08-15T09:00:00.000Z",
  igUserId: "buffer:org",
  posts,
});

test("diffPosts reports growth against the previous run", () => {
  const [delta] = diffPosts(
    [post({ mediaId: "a", views: 100, shares: 2 })],
    [post({ mediaId: "a", views: 175, shares: 5 })],
  );

  assert.equal(delta?.viewsDelta, 75);
  assert.equal(delta?.sharesDelta, 3);
  assert.equal(delta?.isNew, false);
});

test("diffPosts treats an unseen post as new with its full total as the delta", () => {
  const [delta] = diffPosts([], [post({ mediaId: "fresh", views: 40, shares: 1 })]);

  assert.equal(delta?.isNew, true);
  assert.equal(delta?.viewsDelta, 40);
  assert.equal(delta?.sharesDelta, 1);
});

test("diffPosts ignores posts that vanished from the current run", () => {
  const deltas = diffPosts(
    [post({ mediaId: "gone" }), post({ mediaId: "kept" })],
    [post({ mediaId: "kept" })],
  );

  assert.deepEqual(
    deltas.map((d) => d.post.mediaId),
    ["kept"],
  );
});

test("rankable excludes posts below the view floor where noise dominates", () => {
  const kept = rankable([
    post({ mediaId: "loud", views: DEFAULT_MIN_VIEWS_FOR_RANKING }),
    post({ mediaId: "quiet", views: DEFAULT_MIN_VIEWS_FOR_RANKING - 1 }),
  ]);

  assert.deepEqual(
    kept.map((p) => p.mediaId),
    ["loud"],
  );
});

test("label prefers the creative slug and falls back to the caption", () => {
  assert.equal(label(post({ mediaId: "a", creative: "chat-mockup" })), "chat-mockup");
  assert.equal(label(post({ mediaId: "a", caption: "hello  there" })), "hello there");
  assert.equal(label(post({ mediaId: "a" })), "(no caption)");
});

test("unmappedCreatives finds the TODO placeholders blocking attribution", () => {
  assert.deepEqual(
    unmappedCreatives([
      { creative: "caution-card", captionIncludes: "High risk of an addiction" },
      { creative: "invoice-card", captionIncludes: "TODO-fill-once-posted:invoice-card" },
    ]),
    ["invoice-card"],
  );
});

test("buildReport renders without a previous snapshot on the first run", () => {
  const report = buildReport({
    projectName: "Testproj",
    current: board([post({ mediaId: "a", views: 200, shares: 4, sharesPerMille: 20 })]),
    upcoming: [],
    unmapped: [],
    weekOf: "2026-08-15",
  });

  assert.match(report, /# Testproj weekly — 2026-08-15/);
  assert.match(report, /First run — no previous snapshot/);
  assert.match(report, /All creatives are attributable\./);
});

test("buildReport surfaces unmapped creatives and upcoming posts", () => {
  const report = buildReport({
    projectName: "Testproj",
    current: board([post({ mediaId: "a", views: 200 })]),
    previous: board([post({ mediaId: "a", views: 100 })]),
    upcoming: [{ status: "scheduled", text: "how many outages per month?" }],
    unmapped: ["invoice-card", "comparison-chart"],
    weekOf: "2026-08-15",
  });

  assert.match(report, /invoice-card, comparison-chart/);
  assert.match(report, /how many outages per month/);
  assert.match(report, /\+100/);
});

test("buildReport keeps sub-floor posts out of the leaderboard but counts them", () => {
  const report = buildReport({
    projectName: "Testproj",
    current: board([
      post({ mediaId: "loud", creative: "chat-mockup", views: 500 }),
      post({ mediaId: "quiet", creative: "invoice-card", views: 3 }),
    ]),
    upcoming: [],
    unmapped: [],
    weekOf: "2026-08-15",
  });

  const leaderboard = report.slice(report.indexOf("## Leaderboard"));
  assert.match(leaderboard, /chat-mockup/);
  assert.doesNotMatch(leaderboard.slice(0, leaderboard.indexOf("## Not yet sent")), /invoice-card/);
  assert.match(report, /ranking floor: \*\*1\*\*/);
});

test("parseProposals rejects malformed proposals rather than pushing junk to Buffer", () => {
  assert.deepEqual(parseProposals('[{"title":"a","text":"b"}]'), [
    { title: "a", text: "b" },
  ]);
  assert.throws(() => parseProposals('{"title":"a"}'), /must contain a JSON array/);
  assert.throws(() => parseProposals('[{"text":"b"}]'), /missing a non-empty "title"/);
  assert.throws(() => parseProposals('[{"title":"a","text":"  "}]'), /missing a non-empty "text"/);
});
