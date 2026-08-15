/**
 * Project configuration for the marketing pipeline.
 *
 * Everything project-specific lives in pipeline.config.json at the repo root.
 * Secrets never do — the Buffer API key comes from the environment only.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

export type RankingConfig = {
  /** Below this many views, ranking noise dominates and the number misleads. */
  readonly minViewsForRanking: number;
};

export type PathsConfig = {
  /** Snapshots + scoreboard + creative map. Relative to the repo root. */
  readonly data: string;
  /** Where weekly reports are written. Relative to the repo root. */
  readonly reports: string;
};

/**
 * Optional. Present when the project generates its own post assets (video,
 * images) rather than sourcing them by hand.
 */
/**
 * A post-render step. Each declares what it produces so the chain can be
 * verified rather than assumed — the last step's output is the postable file.
 */
export type PostProcessStep = {
  /** Shell command. Supports {{slug}}, {{output}}, {{input}}, {{composition}}. */
  readonly command: string;
  /** Path this step produces. Supports the same placeholders. */
  readonly produces: string;
};

export type RenderConfig = {
  /** Render command. Supports {{slug}}, {{composition}}, {{output}}. */
  readonly command: string;
  /** Where the raw render lands. Supports {{slug}}, {{composition}}. */
  readonly output: string;
  /** Ordered post-processing. The final step's `produces` is the postable file. */
  readonly postProcess?: readonly PostProcessStep[];
};

export type AssetsConfig = {
  /** Generator in use. "remotion" unlocks composition-aware guidance. */
  readonly kind: "remotion" | "generic";
  /** Where rendered files land. Relative to the repo root. */
  readonly outputDir: string;
  /** How to build an asset from scratch. Omit if assets are made by hand. */
  readonly render?: RenderConfig;
  /**
   * Suffix marking the variant that is actually safe to post.
   *
   * Rendered output is often not the deliverable: loudness normalisation,
   * compression or captioning produce a separate file, and posting the raw
   * render ships something subtly broken. When set, only files carrying this
   * suffix are treated as postable.
   */
  readonly deliverySuffix?: string;
  /** Intermediate suffixes to strip when deriving a creative slug, e.g. ["-sfx"]. */
  readonly ignoredSuffixes?: readonly string[];
  /** Verify the delivery file is not digitally silent before proposing it. */
  readonly checkAudio?: boolean;
};

export type PipelineConfig = {
  /** Short slug for this project, used in generated names. */
  readonly project: string;
  /** Public product URL, used when proposing concepts. */
  readonly productUrl?: string;
  readonly buffer: {
    /** Non-secret. The API key lives in the environment. */
    readonly organizationId: string;
  };
  readonly paths: PathsConfig;
  readonly ranking: RankingConfig;
  readonly assets?: AssetsConfig;
};

export const CONFIG_FILENAME = "pipeline.config.json";

const DEFAULTS = {
  paths: { data: "data/pipeline", reports: "docs/marketing/weekly" },
  ranking: { minViewsForRanking: 50 },
} as const;

/** Walks up from `startDir` looking for pipeline.config.json. */
export const findConfigFile = async (
  startDir: string,
  exists: (file: string) => Promise<boolean>,
): Promise<string | undefined> => {
  let dir = path.resolve(startDir);

  for (;;) {
    const candidate = path.join(dir, CONFIG_FILENAME);
    if (await exists(candidate)) {
      return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
};

/** Validates a parsed config, filling defaults. Throws with an actionable message. */
export const parseConfig = (raw: unknown): PipelineConfig => {
  const value = raw as Partial<PipelineConfig>;

  if (typeof value.project !== "string" || value.project.trim() === "") {
    throw new Error(`${CONFIG_FILENAME} is missing a non-empty "project".`);
  }
  const organizationId = value.buffer?.organizationId;
  if (typeof organizationId !== "string" || organizationId.trim() === "") {
    throw new Error(
      `${CONFIG_FILENAME} is missing "buffer.organizationId". Find it with \`buffer account\`.`,
    );
  }

  return {
    project: value.project,
    productUrl: value.productUrl,
    buffer: { organizationId },
    paths: {
      data: value.paths?.data ?? DEFAULTS.paths.data,
      reports: value.paths?.reports ?? DEFAULTS.paths.reports,
    },
    ranking: {
      minViewsForRanking:
        value.ranking?.minViewsForRanking ?? DEFAULTS.ranking.minViewsForRanking,
    },
    ...(value.assets ? { assets: parseAssets(value.assets) } : {}),
  };
};

const parseAssets = (raw: Partial<AssetsConfig>): AssetsConfig => {
  if (typeof raw.outputDir !== "string" || raw.outputDir.trim() === "") {
    throw new Error(`${CONFIG_FILENAME} "assets" is missing a non-empty "outputDir".`);
  }
  if (raw.render) {
    const { command, output } = raw.render;
    if (typeof command !== "string" || command.trim() === "") {
      throw new Error(`${CONFIG_FILENAME} "assets.render" is missing "command".`);
    }
    if (typeof output !== "string" || output.trim() === "") {
      throw new Error(`${CONFIG_FILENAME} "assets.render" is missing "output".`);
    }
    for (const step of raw.render.postProcess ?? []) {
      if (!step.command?.trim() || !step.produces?.trim()) {
        throw new Error(
          `${CONFIG_FILENAME} each "assets.render.postProcess" step needs both "command" and "produces".`,
        );
      }
    }
  }

  return {
    kind: raw.kind === "remotion" ? "remotion" : "generic",
    outputDir: raw.outputDir,
    ...(raw.render ? { render: raw.render } : {}),
    deliverySuffix: raw.deliverySuffix,
    ignoredSuffixes: raw.ignoredSuffixes ?? [],
    checkAudio: raw.checkAudio ?? false,
  };
};

/**
 * Loads a .env file into process.env using Node's built-in reader, so the
 * engine carries no dependencies at all.
 *
 * A real environment variable beats the file, matching dotenv's default and the
 * usual expectation that `BUFFER_API_KEY=x npm run …` overrides what is on disk.
 * A missing file is normal — the key may come from the environment.
 */
export const loadEnvFile = (file: string): void => {
  const fromEnvironment = { ...process.env };
  try {
    process.loadEnvFile(file);
  } catch {
    return;
  }
  for (const [key, value] of Object.entries(fromEnvironment)) {
    if (value !== undefined) {
      process.env[key] = value;
    }
  }
};

export type ResolvedConfig = {
  readonly config: PipelineConfig;
  readonly repoRoot: string;
  readonly dataDir: string;
  readonly rawDir: string;
  readonly scoreboardPath: string;
  readonly creativeMapPath: string;
  readonly reportsDir: string;
  /** Secret. Environment only, never written to the config file. */
  readonly bufferApiKey: string;
};

export const loadConfig = async (
  startDir = process.cwd(),
): Promise<ResolvedConfig> => {
  const exists = async (file: string): Promise<boolean> => {
    try {
      await readFile(file, "utf8");
      return true;
    } catch {
      return false;
    }
  };

  const configPath = await findConfigFile(startDir, exists);
  if (!configPath) {
    throw new Error(
      `No ${CONFIG_FILENAME} found. Run the marketing-pipeline installer first.`,
    );
  }

  const repoRoot = path.dirname(configPath);
  loadEnvFile(path.join(repoRoot, ".env.local"));

  const config = parseConfig(JSON.parse(await readFile(configPath, "utf8")));

  const bufferApiKey = process.env.BUFFER_API_KEY?.trim();
  if (!bufferApiKey) {
    throw new Error(
      "BUFFER_API_KEY is not set. Add it to .env.local (get one at https://publish.buffer.com/settings/api).",
    );
  }

  const dataDir = path.join(repoRoot, config.paths.data);

  return {
    config,
    repoRoot,
    dataDir,
    rawDir: path.join(dataDir, "raw"),
    scoreboardPath: path.join(dataDir, "scoreboard.json"),
    creativeMapPath: path.join(dataDir, "creative-map.json"),
    reportsDir: path.join(repoRoot, config.paths.reports),
    bufferApiKey,
  };
};
