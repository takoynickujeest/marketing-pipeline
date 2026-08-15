/**
 * Reconciles rendered assets against the creative map.
 *
 *   npm run pipeline:assets           # report only
 *   npm run pipeline:assets --write   # also write durations into creative-map.json
 *
 * Answers three questions the weekly loop needs before proposing anything:
 *   - which creatives have a postable asset, and which are still unrendered
 *   - which rendered assets nobody has mapped to a creative
 *   - whether the postable file is actually postable (right variant, not silent)
 *
 * Read-only against Buffer. Touches only the creative map, and only with --write.
 */

import { execFile } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";

import { loadConfig } from "./config.mts";
import type { AssetsConfig } from "./config.mts";
import type { CreativeMapping } from "./scoreboard.mts";

const execFileAsync = promisify(execFile);

/** Digital silence. ffmpeg reports this when a track exists but carries nothing. */
export const SILENCE_DB = -90;

const VIDEO_EXTENSIONS = [".mp4", ".mov", ".webm"] as const;

export const isVideo = (file: string): boolean =>
  VIDEO_EXTENSIONS.some((extension) => file.toLowerCase().endsWith(extension));

/**
 * Derives the creative slug from a filename by stripping the delivery suffix
 * and any intermediate pipeline suffixes.
 *
 * `feature-launch-sfx-delivery.mp4` → `feature-launch`
 */
export const toSlug = (file: string, assets: AssetsConfig): string => {
  let slug = path.basename(file, path.extname(file));

  if (assets.deliverySuffix && slug.endsWith(assets.deliverySuffix)) {
    slug = slug.slice(0, -assets.deliverySuffix.length);
  }
  for (const suffix of assets.ignoredSuffixes ?? []) {
    if (slug.endsWith(suffix)) {
      slug = slug.slice(0, -suffix.length);
    }
  }
  return slug;
};

export const isDeliverable = (file: string, assets: AssetsConfig): boolean => {
  if (!assets.deliverySuffix) {
    return true;
  }
  const stem = path.basename(file, path.extname(file));
  return stem.endsWith(assets.deliverySuffix);
};

export type AssetReconciliation = {
  /** Creatives in the map that have a postable asset on disk. */
  readonly ready: readonly string[];
  /** Creatives in the map with no postable asset yet. */
  readonly missingAsset: readonly string[];
  /** Postable assets on disk that no creative claims. */
  readonly unmapped: readonly string[];
};

export const reconcile = (
  deliverableSlugs: readonly string[],
  mappings: readonly CreativeMapping[],
): AssetReconciliation => {
  const onDisk = new Set(deliverableSlugs);
  const mapped = new Set(mappings.map((mapping) => mapping.creative));

  return {
    ready: mappings
      .filter((mapping) => onDisk.has(mapping.creative))
      .map((mapping) => mapping.creative),
    missingAsset: mappings
      .filter((mapping) => !onDisk.has(mapping.creative))
      .map((mapping) => mapping.creative),
    unmapped: deliverableSlugs.filter((slug) => !mapped.has(slug)),
  };
};

/** Merges freshly measured durations into the map without disturbing anything else. */
export const withDurations = (
  mappings: readonly CreativeMapping[],
  durations: ReadonlyMap<string, number>,
): readonly CreativeMapping[] =>
  mappings.map((mapping) => {
    const duration = durations.get(mapping.creative);
    return duration === undefined
      ? mapping
      : { ...mapping, durationSeconds: duration };
  });

const probeDuration = async (file: string): Promise<number | undefined> => {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "csv=p=0",
      file,
    ]);
    const seconds = Number.parseFloat(stdout.trim());
    return Number.isFinite(seconds) ? Math.round(seconds * 100) / 100 : undefined;
  } catch {
    return undefined;
  }
};

/** Returns mean volume in dB, or undefined when it cannot be measured. */
const probeMeanVolume = async (file: string): Promise<number | undefined> => {
  try {
    const { stderr } = await execFileAsync("ffmpeg", [
      "-i", file, "-af", "volumedetect", "-f", "null", "-",
    ]);
    const match = /mean_volume:\s*(-?\d+(?:\.\d+)?) dB/.exec(stderr);
    return match?.[1] === undefined ? undefined : Number.parseFloat(match[1]);
  } catch {
    return undefined;
  }
};

const main = async (): Promise<void> => {
  const resolved = await loadConfig();
  const { config, repoRoot, creativeMapPath } = resolved;
  const assets = config.assets;

  if (!assets) {
    console.log(
      'No "assets" block in pipeline.config.json — this project does not generate its own assets. Nothing to do.',
    );
    return;
  }

  const outputDir = path.join(repoRoot, assets.outputDir);
  const files = (await readdir(outputDir).catch(() => [] as string[]))
    .filter(isVideo)
    .filter((file) => isDeliverable(file, assets));

  const mappings = await readFile(creativeMapPath, "utf8")
    .then((raw) => JSON.parse(raw) as readonly CreativeMapping[])
    .catch(() => [] as readonly CreativeMapping[]);

  const bySlug = new Map(files.map((file) => [toSlug(file, assets), file]));
  const status = reconcile([...bySlug.keys()], mappings);

  console.log(`Assets in ${assets.outputDir} (postable variants only): ${files.length}`);
  if (assets.deliverySuffix) {
    console.log(
      `Only files ending "${assets.deliverySuffix}" count as postable — the raw render is not the deliverable.`,
    );
  }

  const durations = new Map<string, number>();
  const silent: string[] = [];

  for (const [slug, file] of bySlug) {
    const absolute = path.join(outputDir, file);
    const duration = await probeDuration(absolute);
    if (duration !== undefined) {
      durations.set(slug, duration);
    }
    if (assets.checkAudio) {
      const meanVolume = await probeMeanVolume(absolute);
      if (meanVolume !== undefined && meanVolume <= SILENCE_DB) {
        silent.push(file);
      }
    }
    console.log(
      `  ${slug.padEnd(20)} ${file}${duration === undefined ? "" : `  ${duration}s`}`,
    );
  }

  console.log(`\nReady: ${status.ready.length}`);
  if (status.missingAsset.length > 0) {
    console.log(`Mapped but not rendered: ${status.missingAsset.join(", ")}`);
  }
  if (status.unmapped.length > 0) {
    console.log(`Rendered but unmapped: ${status.unmapped.join(", ")}`);
  }
  if (silent.length > 0) {
    console.log(
      `\nSILENT AUDIO — do not post these, they are stale or unscored renders:\n  ${silent.join("\n  ")}`,
    );
  }

  if (process.argv.includes("--write")) {
    const updated = withDurations(mappings, durations);
    await writeFile(
      creativeMapPath,
      `${JSON.stringify(updated, null, 2)}\n`,
      "utf8",
    );
    console.log(`\nWrote ${durations.size} duration(s) → ${path.relative(repoRoot, creativeMapPath)}`);
  } else if (durations.size > 0) {
    console.log("\nRe-run with --write to record these durations in the creative map.");
  }
};

if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
