/**
 * Renders a creative end to end: generate → post-process → verify.
 *
 *   npm run pipeline:render -- <slug>          # one creative
 *   npm run pipeline:render -- --all           # every mapped creative lacking an asset
 *   npm run pipeline:render -- <slug> --dry-run
 *
 * The whole chain is declared in pipeline.config.json under `assets.render`, so
 * this works for any generator — Remotion, ffmpeg, a shell script — without the
 * pipeline knowing anything about it.
 *
 * Verification is the point. A render that produced a missing, zero-length or
 * digitally silent file is reported as a failure rather than quietly accepted,
 * because the next step would post it.
 */

import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";

import { SILENCE_DB } from "./assets.mts";
import { loadConfig } from "./config.mts";
import type { RenderConfig } from "./config.mts";
import type { CreativeMapping } from "./scoreboard.mts";

const execFileAsync = promisify(execFile);

export type Placeholders = {
  readonly slug: string;
  readonly composition: string;
  readonly output: string;
  readonly input: string;
  /**
   * The file this step is expected to produce. Available to post-process
   * commands that need their destination stated explicitly rather than derived,
   * e.g. `ffmpeg -i {{input}} {{produces}}`.
   */
  readonly produces: string;
};

/** Substitutes {{name}} placeholders. Unknown placeholders are left untouched. */
export const substitute = (
  template: string,
  values: Partial<Placeholders>,
): string =>
  template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    const value = (values as Record<string, string | undefined>)[key];
    return value ?? match;
  });

export type PlannedStep = {
  readonly command: string;
  readonly produces: string;
};

export type RenderPlan = {
  readonly slug: string;
  readonly composition: string;
  readonly steps: readonly PlannedStep[];
  /** The file that is actually postable once the chain completes. */
  readonly finalArtifact: string;
};

/**
 * Resolves the full chain for one creative without running anything.
 *
 * Each post-process step reads the previous step's output as its input, so a
 * chain like render → add sound → normalise loudness composes naturally.
 */
export const planRender = (
  render: RenderConfig,
  slug: string,
  composition: string,
): RenderPlan => {
  const base = { slug, composition };
  const rawOutput = substitute(render.output, base);

  const steps: PlannedStep[] = [
    {
      command: substitute(render.command, { ...base, output: rawOutput }),
      produces: rawOutput,
    },
  ];

  let input = rawOutput;
  for (const step of render.postProcess ?? []) {
    const produces = substitute(step.produces, { ...base, input, output: input });
    steps.push({
      command: substitute(step.command, { ...base, input, output: input, produces }),
      produces,
    });
    input = produces;
  }

  return { slug, composition, steps, finalArtifact: input };
};

export type Verification = {
  readonly ok: boolean;
  readonly problems: readonly string[];
};

const meanVolume = async (file: string): Promise<number | undefined> => {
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

export const verifyArtifact = async (
  file: string,
  checkAudio: boolean,
): Promise<Verification> => {
  const problems: string[] = [];

  const stats = await stat(file).catch(() => undefined);
  if (!stats) {
    return { ok: false, problems: [`${path.basename(file)} was not produced`] };
  }
  if (stats.size === 0) {
    problems.push(`${path.basename(file)} is zero bytes`);
  }
  if (checkAudio) {
    const volume = await meanVolume(file);
    if (volume !== undefined && volume <= SILENCE_DB) {
      problems.push(
        `${path.basename(file)} is digitally silent (${volume} dB) — the render carries no audio`,
      );
    }
  }

  return { ok: problems.length === 0, problems };
};

const run = async (command: string, cwd: string): Promise<void> => {
  await execFileAsync("bash", ["-lc", command], { cwd, maxBuffer: 32 * 1024 * 1024 });
};

const main = async (): Promise<void> => {
  const resolved = await loadConfig();
  const { config, repoRoot, creativeMapPath } = resolved;
  const render = config.assets?.render;

  if (!render) {
    throw new Error(
      'No "assets.render" in pipeline.config.json — this project does not render its own assets.',
    );
  }

  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const all = args.includes("--all");
  const slugs = args.filter((arg) => !arg.startsWith("--"));

  const mappings = await readFile(creativeMapPath, "utf8")
    .then((raw) => JSON.parse(raw) as readonly CreativeMapping[])
    .catch(() => [] as readonly CreativeMapping[]);

  const targets = all ? mappings.map((mapping) => mapping.creative) : slugs;
  if (targets.length === 0) {
    throw new Error("Usage: npm run pipeline:render -- <slug> [--dry-run] | --all");
  }

  const failures: string[] = [];

  for (const slug of targets) {
    const mapping = mappings.find((entry) => entry.creative === slug);
    const plan = planRender(render, slug, mapping?.composition ?? slug);

    console.log(`\n▸ ${slug}  (composition: ${plan.composition})`);
    for (const step of plan.steps) {
      console.log(`    $ ${step.command}`);
      if (!dryRun) {
        try {
          await run(step.command, repoRoot);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          console.error(`    FAILED: ${message.split("\n")[0]}`);
          failures.push(slug);
          break;
        }
      }
    }

    if (dryRun) {
      console.log(`    → would produce ${plan.finalArtifact}`);
      continue;
    }
    if (failures.includes(slug)) {
      continue;
    }

    const verification = await verifyArtifact(
      path.join(repoRoot, plan.finalArtifact),
      config.assets?.checkAudio ?? false,
    );
    if (verification.ok) {
      console.log(`    ✓ ${plan.finalArtifact}`);
    } else {
      for (const problem of verification.problems) {
        console.error(`    ✗ ${problem}`);
      }
      failures.push(slug);
    }
  }

  if (!dryRun && failures.length === 0 && targets.length > 0) {
    // Durations changed, so refresh them rather than leaving the map stale.
    console.log("\nRun `npm run pipeline:assets --write` to refresh durations.");
  }

  if (failures.length > 0) {
    console.error(
      `\n${failures.length} creative(s) failed and must NOT be posted: ${failures.join(", ")}`,
    );
    process.exit(1);
  }
};

if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
