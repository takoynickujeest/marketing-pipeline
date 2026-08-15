/**
 * Tests for asset reconciliation.
 *
 *   npm run pipeline:test
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isDeliverable,
  isVideo,
  reconcile,
  toSlug,
  withDurations,
} from "./assets.mts";
import type { AssetsConfig } from "./config.mts";
import type { CreativeMapping } from "./scoreboard.mts";

const REMOTION: AssetsConfig = {
  kind: "remotion",
  outputDir: "out/ads",
  deliverySuffix: "-delivery",
  ignoredSuffixes: ["-sfx"],
  checkAudio: true,
};

const BARE: AssetsConfig = { kind: "generic", outputDir: "out" };

test("toSlug strips the delivery suffix and intermediate suffixes", () => {
  assert.equal(toSlug("feature-launch-sfx-delivery.mp4", REMOTION), "feature-launch");
  assert.equal(toSlug("invoice-card-delivery.mp4", REMOTION), "invoice-card");
  assert.equal(toSlug("comparison-chart.mp4", REMOTION), "comparison-chart");
});

test("toSlug leaves names alone when no suffixes are configured", () => {
  assert.equal(toSlug("feature-launch-delivery.mp4", BARE), "feature-launch-delivery");
});

test("isDeliverable rejects the raw render when a delivery suffix is set", () => {
  // The whole point: posting the raw render ships an audibly weak file.
  assert.equal(isDeliverable("feature-launch.mp4", REMOTION), false);
  assert.equal(isDeliverable("feature-launch-sfx.mp4", REMOTION), false);
  assert.equal(isDeliverable("feature-launch-sfx-delivery.mp4", REMOTION), true);
});

test("isDeliverable accepts everything when no delivery suffix is configured", () => {
  assert.equal(isDeliverable("anything.mp4", BARE), true);
});

test("isVideo recognises common containers and ignores stray files", () => {
  assert.equal(isVideo("a.mp4"), true);
  assert.equal(isVideo("a.MOV"), true);
  assert.equal(isVideo("a.webm"), true);
  assert.equal(isVideo("thumb.png"), false);
  assert.equal(isVideo(".DS_Store"), false);
});

const map = (creative: string): CreativeMapping => ({
  creative,
  captionIncludes: `TODO-${creative}`,
});

test("reconcile separates ready, unrendered and unclaimed assets", () => {
  const status = reconcile(
    ["feature-launch", "orphan"],
    [map("feature-launch"), map("invoice-card")],
  );

  assert.deepEqual(status.ready, ["feature-launch"]);
  assert.deepEqual(status.missingAsset, ["invoice-card"]);
  assert.deepEqual(status.unmapped, ["orphan"]);
});

test("reconcile handles an empty map and an empty output directory", () => {
  assert.deepEqual(reconcile([], []), {
    ready: [],
    missingAsset: [],
    unmapped: [],
  });
});

test("withDurations updates only measured entries and preserves the rest", () => {
  const pinned: readonly CreativeMapping[] = [
    { creative: "a", captionIncludes: "cap-a", bufferPostId: "post-1" },
    { creative: "b", captionIncludes: "cap-b", durationSeconds: 9.9 },
  ];

  const updated = withDurations(pinned, new Map([["a", 16.73]]));

  assert.equal(updated[0]?.durationSeconds, 16.73);
  assert.equal(updated[0]?.bufferPostId, "post-1", "must not drop pinned ids");
  assert.equal(updated[1]?.durationSeconds, 9.9, "must not clear an unmeasured entry");
});

test("withDurations does not mutate its input", () => {
  const original: readonly CreativeMapping[] = [{ creative: "a", captionIncludes: "x" }];
  withDurations(original, new Map([["a", 5]]));
  assert.equal(original[0]?.durationSeconds, undefined);
});
