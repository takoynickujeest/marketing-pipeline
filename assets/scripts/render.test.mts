/**
 * Tests for render planning and artifact verification.
 *
 *   npm run pipeline:test
 */

import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import type { RenderConfig } from "./config.mts";
import { planRender, substitute, verifyArtifact } from "./render.mts";

const REMOTION: RenderConfig = {
  command: "npx remotion render {{composition}} {{output}}",
  output: "out/ads/{{slug}}.mp4",
  postProcess: [
    {
      command: "bash scripts/sfx/normalize.sh {{input}}",
      produces: "out/ads/{{slug}}-delivery.mp4",
    },
  ],
};

test("substitute fills known placeholders", () => {
  assert.equal(
    substitute("render {{composition}} to {{output}}", {
      composition: "MyComp",
      output: "a.mp4",
    }),
    "render MyComp to a.mp4",
  );
});

test("substitute leaves unknown placeholders alone rather than emptying them", () => {
  // Silently blanking an unknown placeholder would produce a subtly wrong command.
  assert.equal(substitute("x {{nope}} y", { slug: "s" }), "x {{nope}} y");
});

test("planRender chains post-processing, feeding each step the previous output", () => {
  const plan = planRender(REMOTION, "feature-launch", "FeatureLaunch9x16");

  assert.deepEqual(plan.steps, [
    {
      command: "npx remotion render FeatureLaunch9x16 out/ads/feature-launch.mp4",
      produces: "out/ads/feature-launch.mp4",
    },
    {
      command: "bash scripts/sfx/normalize.sh out/ads/feature-launch.mp4",
      produces: "out/ads/feature-launch-delivery.mp4",
    },
  ]);
});

test("planRender treats the LAST post-process output as the postable file", () => {
  const plan = planRender(REMOTION, "invoice-card", "InvoiceCard");
  assert.equal(plan.finalArtifact, "out/ads/invoice-card-delivery.mp4");
  assert.notEqual(plan.finalArtifact, "out/ads/invoice-card.mp4");
});

test("planRender exposes {{produces}} to post-process commands", () => {
  const plan = planRender(
    {
      command: "render {{slug}}",
      output: "o/{{slug}}.mp4",
      postProcess: [
        {
          command: "ffmpeg -i {{input}} {{produces}}",
          produces: "o/{{slug}}-final.mp4",
        },
      ],
    },
    "clip",
    "clip",
  );

  assert.equal(plan.steps[1]?.command, "ffmpeg -i o/clip.mp4 o/clip-final.mp4");
});

test("planRender falls back to the raw render when there is no post-processing", () => {
  const plan = planRender(
    { command: "make {{slug}}", output: "out/{{slug}}.mp4" },
    "plain",
    "plain",
  );
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.finalArtifact, "out/plain.mp4");
});

test("planRender composes a three-stage chain correctly", () => {
  const plan = planRender(
    {
      command: "render {{slug}}",
      output: "o/{{slug}}.mp4",
      postProcess: [
        { command: "sfx {{input}}", produces: "o/{{slug}}-sfx.mp4" },
        { command: "norm {{input}}", produces: "o/{{slug}}-sfx-delivery.mp4" },
      ],
    },
    "x",
    "x",
  );

  assert.equal(plan.steps[1]?.command, "sfx o/x.mp4");
  assert.equal(plan.steps[2]?.command, "norm o/x-sfx.mp4");
  assert.equal(plan.finalArtifact, "o/x-sfx-delivery.mp4");
});

test("verifyArtifact reports a missing file rather than assuming success", async () => {
  const result = await verifyArtifact("/nonexistent/nope.mp4", false);
  assert.equal(result.ok, false);
  assert.match(result.problems[0] ?? "", /was not produced/);
});

test("verifyArtifact rejects a zero-byte render", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "render-test-"));
  const file = path.join(dir, "empty.mp4");
  await writeFile(file, "");

  const result = await verifyArtifact(file, false);
  assert.equal(result.ok, false);
  assert.match(result.problems[0] ?? "", /zero bytes/);
});

test("verifyArtifact passes a non-empty file when audio is not checked", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "render-test-"));
  const file = path.join(dir, "ok.mp4");
  await writeFile(file, "not really video, but non-empty");

  assert.deepEqual(await verifyArtifact(file, false), { ok: true, problems: [] });
});
