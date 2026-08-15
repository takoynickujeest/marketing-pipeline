/**
 * Pulls every Buffer post with its per-post metrics, writes an append-only
 * snapshot, and rebuilds the scoreboard.
 *
 *   npm run pipeline:sync
 *
 * Read-only: never creates, edits, schedules or publishes anything.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

import {
  fetchBufferPosts,
  partitionPosts,
  toBufferConfig,
  toMediaSnapshot,
} from "./buffer.mts";
import { loadConfig } from "./config.mts";
import { buildScoreboard } from "./scoreboard.mts";
import type { CreativeMapping } from "./scoreboard.mts";
import type { InsightsSnapshot } from "./types.mts";

const pad = (value: string | number, width: number): string =>
  String(value).padStart(width);

const main = async (): Promise<void> => {
  const resolved = await loadConfig();
  const { config, repoRoot, rawDir, scoreboardPath, creativeMapPath } = resolved;

  const mappings = await readFile(creativeMapPath, "utf8")
    .then((raw) => JSON.parse(raw) as readonly CreativeMapping[])
    .catch(() => [] as readonly CreativeMapping[]);

  console.log(`Fetching posts from Buffer for "${config.project}"…`);
  const posts = await fetchBufferPosts(toBufferConfig(resolved));
  const { published, upcoming } = partitionPosts(posts);
  console.log(
    `${posts.length} posts — ${published.length} sent, ${upcoming.length} not yet sent.`,
  );

  const snapshot: InsightsSnapshot = {
    fetchedAt: new Date().toISOString(),
    igUserId: `buffer:${config.buffer.organizationId}`,
    snapshots: published.map(toMediaSnapshot),
  };

  await mkdir(rawDir, { recursive: true });
  const rawPath = path.join(
    rawDir,
    `buffer-${snapshot.fetchedAt.replace(/[:.]/g, "-")}.json`,
  );
  await writeFile(rawPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");

  const scoreboard = buildScoreboard(snapshot, mappings);
  await writeFile(
    scoreboardPath,
    `${JSON.stringify(scoreboard, null, 2)}\n`,
    "utf8",
  );

  console.log("\nTop posts by shares per 1,000 views:\n");
  console.log("  date        views  shares  saves  sh/1k  creative / caption");
  for (const post of scoreboard.posts.slice(0, 10)) {
    const label =
      post.creative ?? (post.caption ?? "").replace(/\s+/g, " ").slice(0, 38);
    console.log(
      `  ${post.postedAt.slice(0, 10)} ${pad(post.views, 6)} ${pad(post.shares, 7)} ${pad(post.saved, 6)} ${pad(post.sharesPerMille, 6)}  ${label}`,
    );
  }

  if (upcoming.length > 0) {
    console.log(`\nNot yet sent (${upcoming.length}):`);
    for (const post of upcoming) {
      console.log(
        `  [${post.status}] ${(post.text ?? "").replace(/\s+/g, " ").slice(0, 60)}`,
      );
    }
  }

  console.log(`\nSnapshot  → ${path.relative(repoRoot, rawPath)}`);
  console.log(`Scoreboard → ${path.relative(repoRoot, scoreboardPath)}`);
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
