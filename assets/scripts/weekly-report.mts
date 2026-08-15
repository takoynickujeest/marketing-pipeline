/**
 * Builds the numbers half of the weekly report.
 *
 *   npm run pipeline:report
 *
 * Reads the two most recent snapshots, diffs them, and writes
 * <reports>/<date>.md. The weekly skill appends judgment beneath.
 *
 * Read-only against Buffer. Writes only inside the repo.
 */

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

import { fetchBufferPosts, partitionPosts, toBufferConfig } from "./buffer.mts";
import { loadConfig } from "./config.mts";
import { buildReport, unmappedCreatives } from "./report.mts";
import type { UpcomingPost } from "./report.mts";
import { buildScoreboard } from "./scoreboard.mts";
import type { CreativeMapping } from "./scoreboard.mts";
import type { InsightsSnapshot, Scoreboard } from "./types.mts";

const titleCase = (slug: string): string =>
  slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

const main = async (): Promise<void> => {
  const resolved = await loadConfig();
  const { config, repoRoot, rawDir, creativeMapPath, reportsDir } = resolved;

  const entries = await readdir(rawDir).catch(() => [] as string[]);
  const snapshotFiles = entries.filter((file) => file.endsWith(".json")).sort();
  if (snapshotFiles.length === 0) {
    throw new Error("No snapshots yet. Run `npm run pipeline:sync` first.");
  }

  const mappings = await readFile(creativeMapPath, "utf8")
    .then((raw) => JSON.parse(raw) as readonly CreativeMapping[])
    .catch(() => [] as readonly CreativeMapping[]);

  const toScoreboard = async (file: string): Promise<Scoreboard> =>
    buildScoreboard(
      JSON.parse(
        await readFile(path.join(rawDir, file), "utf8"),
      ) as InsightsSnapshot,
      mappings,
    );

  const latest = snapshotFiles[snapshotFiles.length - 1];
  const prior = snapshotFiles[snapshotFiles.length - 2];
  if (!latest) {
    throw new Error("No snapshot to report on.");
  }

  const current = await toScoreboard(latest);
  const previous = prior ? await toScoreboard(prior) : undefined;

  // Upcoming posts are live state, not history, so they come straight from Buffer.
  let upcoming: readonly UpcomingPost[] = [];
  try {
    const posts = await fetchBufferPosts(toBufferConfig(resolved));
    upcoming = partitionPosts(posts).upcoming.map((post) => ({
      status: post.status,
      text: post.text ?? "",
    }));
  } catch (error) {
    console.warn(
      `Could not read upcoming posts from Buffer: ${error instanceof Error ? error.message : error}`,
    );
  }

  const weekOf = new Date().toISOString().slice(0, 10);
  const report = buildReport({
    projectName: titleCase(config.project),
    current,
    previous,
    upcoming,
    unmapped: unmappedCreatives(mappings),
    weekOf,
    minViews: config.ranking.minViewsForRanking,
    dataPath: path.posix.join(config.paths.data, "scoreboard.json"),
  });

  await mkdir(reportsDir, { recursive: true });
  const reportPath = path.join(reportsDir, `${weekOf}.md`);
  await writeFile(reportPath, report, "utf8");

  console.log(report);
  console.log(`Report → ${path.relative(repoRoot, reportPath)}`);
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
