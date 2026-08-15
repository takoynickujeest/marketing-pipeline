/**
 * Tests for config parsing and discovery.
 *
 *   npm run pipeline:test
 */

import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { test } from "node:test";

import {
  CONFIG_FILENAME,
  findConfigFile,
  loadEnvFile,
  parseConfig,
} from "./config.mts";

const MINIMAL = {
  project: "demo",
  buffer: { organizationId: "org-1" },
};

test("parseConfig fills defaults for paths and ranking", () => {
  const config = parseConfig(MINIMAL);
  assert.equal(config.project, "demo");
  assert.equal(config.buffer.organizationId, "org-1");
  assert.equal(config.paths.data, "data/pipeline");
  assert.equal(config.paths.reports, "docs/marketing/weekly");
  assert.equal(config.ranking.minViewsForRanking, 50);
});

test("parseConfig honours overrides", () => {
  const config = parseConfig({
    ...MINIMAL,
    productUrl: "https://example.com",
    paths: { data: "var/pipe", reports: "reports" },
    ranking: { minViewsForRanking: 250 },
  });
  assert.equal(config.productUrl, "https://example.com");
  assert.equal(config.paths.data, "var/pipe");
  assert.equal(config.paths.reports, "reports");
  assert.equal(config.ranking.minViewsForRanking, 250);
});

test("parseConfig rejects a config missing its identity, with a fixable message", () => {
  assert.throws(() => parseConfig({}), /missing a non-empty "project"/);
  assert.throws(() => parseConfig({ project: "  " }), /missing a non-empty "project"/);
  assert.throws(
    () => parseConfig({ project: "demo" }),
    /missing "buffer.organizationId"/,
  );
});

test("parseConfig does not read secrets from the config file", () => {
  // A key placed here must be ignored — secrets belong in the environment only.
  const config = parseConfig({
    ...MINIMAL,
    buffer: { organizationId: "org-1", apiKey: "leaked" },
  });
  assert.deepEqual(config.buffer, { organizationId: "org-1" });
});

test("findConfigFile walks up from a nested directory", async () => {
  const root = path.resolve("/repo");
  const exists = async (file: string): Promise<boolean> =>
    file === path.join(root, CONFIG_FILENAME);

  assert.equal(
    await findConfigFile(path.join(root, "a", "b", "c"), exists),
    path.join(root, CONFIG_FILENAME),
  );
});

test("findConfigFile returns undefined rather than looping forever", async () => {
  const exists = async (): Promise<boolean> => false;
  assert.equal(await findConfigFile("/some/deep/path", exists), undefined);
});

test("loadEnvFile is a no-op when the file does not exist", () => {
  // The key may legitimately come from the environment instead.
  assert.doesNotThrow(() => loadEnvFile("/nonexistent/.env.local"));
});

test("loadEnvFile lets a real environment variable beat the file", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "env-test-"));
  const file = path.join(dir, ".env.local");
  await writeFile(file, 'PIPELINE_TEST_KEY="from-file"\nPIPELINE_TEST_ONLY="file-only"\n');

  process.env.PIPELINE_TEST_KEY = "from-environment";
  loadEnvFile(file);

  assert.equal(process.env.PIPELINE_TEST_KEY, "from-environment");
  assert.equal(process.env.PIPELINE_TEST_ONLY, "file-only");

  delete process.env.PIPELINE_TEST_KEY;
  delete process.env.PIPELINE_TEST_ONLY;
});
