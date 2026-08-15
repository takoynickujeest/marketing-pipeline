/**
 * Tests for the Buffer ingest's pure mapping layer.
 *
 *   npm run pipeline:test
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  inferProductType,
  isPublished,
  partitionPosts,
  toBufferConfig,
  toMediaSnapshot,
  toMetricValues,
} from "./buffer.mts";

test("toMetricValues maps Buffer's metric vocabulary onto ours", () => {
  const mapped = toMetricValues([
    { type: "views", value: 251 },
    { type: "reach", value: 197 },
    { type: "shares", value: 6 },
    { type: "saves", value: 2 },
    { type: "reactions", value: 11 },
    { type: "comments", value: 1 },
  ]);

  assert.deepEqual(mapped, {
    views: 251,
    reach: 197,
    shares: 6,
    saved: 2,
    likes: 11,
    comments: 1,
  });
});

test("toMetricValues ignores metrics we have no slot for", () => {
  // engagementRate is a Buffer-only derived metric; we recompute ranking ourselves.
  const mapped = toMetricValues([
    { type: "engagementRate", value: 53.33 },
    { type: "views", value: 27 },
  ]);
  assert.deepEqual(mapped, { views: 27 });
});

test("toMetricValues tolerates a post with no metrics", () => {
  assert.deepEqual(toMetricValues(undefined), {});
  assert.deepEqual(toMetricValues([]), {});
});

test("inferProductType reads Reels from the Instagram permalink shape", () => {
  assert.equal(
    inferProductType("https://www.instagram.com/reel/Xy7ZaBcDeFg/"),
    "REELS",
  );
  assert.equal(inferProductType("https://www.instagram.com/p/DaF3wyg/"), "FEED");
  assert.equal(inferProductType(undefined), "FEED");
});

test("isPublished requires both a sent status and a send time", () => {
  assert.equal(
    isPublished({ id: "a", status: "sent", sentAt: "2026-06-27T13:58:21.000Z" }),
    true,
  );
  assert.equal(isPublished({ id: "b", status: "scheduled" }), false);
  // A 'sent' status with no timestamp is treated as not yet published rather
  // than ranked with an empty date.
  assert.equal(isPublished({ id: "c", status: "sent" }), false);
});

test("partitionPosts keeps scheduled posts out of the ranked set", () => {
  const { published, upcoming } = partitionPosts([
    { id: "a", status: "sent", sentAt: "2026-06-27T13:58:21.000Z" },
    { id: "b", status: "scheduled" },
    { id: "c", status: "draft" },
  ]);

  assert.deepEqual(
    published.map((p) => p.id),
    ["a"],
  );
  assert.deepEqual(
    upcoming.map((p) => p.id),
    ["b", "c"],
  );
});

test("toMediaSnapshot carries caption, permalink and timestamp through", () => {
  const snapshot = toMediaSnapshot({
    id: "post-abc123",
    text: "Try the free plan today",
    status: "sent",
    sentAt: "2026-06-27T13:58:21.000Z",
    externalLink: "https://www.instagram.com/reel/Xy7ZaBcDeFg/",
    metrics: [{ type: "views", value: 27 }],
  });

  assert.equal(snapshot.media.id, "post-abc123");
  assert.equal(snapshot.media.caption, "Try the free plan today");
  assert.equal(snapshot.media.mediaProductType, "REELS");
  assert.equal(snapshot.media.timestamp, "2026-06-27T13:58:21.000Z");
  assert.equal(snapshot.metrics.views, 27);
});

test("toBufferConfig pairs the secret key with the non-secret org id", () => {
  assert.deepEqual(
    toBufferConfig({
      bufferApiKey: "key",
      config: { buffer: { organizationId: "org" } },
    }),
    { apiKey: "key", organizationId: "org" },
  );
});
