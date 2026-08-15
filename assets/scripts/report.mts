/**
 * Pure report-building: diffing two scoreboards and rendering markdown.
 *
 * Everything here is total and side-effect free so the weekly report is
 * reproducible from the append-only snapshots in data/pipeline/raw.
 * Judgment ("why did this win, what should we make next") is deliberately NOT
 * here — that is the skill's job. This module only produces the numbers.
 */

import type { ScoredPost, Scoreboard } from "./types.mts";

/** Fallback when a project does not override it in pipeline.config.json. */
export const DEFAULT_MIN_VIEWS_FOR_RANKING = 50;

export type PostDelta = {
  readonly post: ScoredPost;
  readonly isNew: boolean;
  readonly viewsDelta: number;
  readonly sharesDelta: number;
};

export const label = (post: ScoredPost): string =>
  post.creative ?? (post.caption ?? "(no caption)").replace(/\s+/g, " ").slice(0, 44);

/**
 * Diffs current posts against a previous scoreboard, keyed by media id.
 * Posts absent from the previous run are flagged new and their full totals are
 * reported as the delta.
 */
export const diffPosts = (
  previous: readonly ScoredPost[],
  current: readonly ScoredPost[],
): readonly PostDelta[] => {
  const before = new Map(previous.map((post) => [post.mediaId, post]));

  return current.map((post) => {
    const prior = before.get(post.mediaId);
    return {
      post,
      isNew: prior === undefined,
      viewsDelta: post.views - (prior?.views ?? 0),
      sharesDelta: post.shares - (prior?.shares ?? 0),
    };
  });
};

/** Posts with enough views that their ranking means something. */
export const rankable = (
  posts: readonly ScoredPost[],
  minViews: number = DEFAULT_MIN_VIEWS_FOR_RANKING,
): readonly ScoredPost[] => posts.filter((post) => post.views >= minViews);

const cell = (value: string | number): string => String(value);

const table = (
  headers: readonly string[],
  rows: readonly (readonly (string | number)[])[],
): string => {
  if (rows.length === 0) {
    return "_No data._\n";
  }
  const head = `| ${headers.join(" | ")} |`;
  const rule = `|${headers.map(() => "---").join("|")}|`;
  const body = rows.map((row) => `| ${row.map(cell).join(" | ")} |`).join("\n");
  return `${head}\n${rule}\n${body}\n`;
};

export const formatLeaderboard = (posts: readonly ScoredPost[]): string =>
  table(
    ["Creative / caption", "Posted", "Views", "Shares", "Saves", "Sh/1k"],
    posts.map((post) => [
      label(post),
      post.postedAt.slice(0, 10),
      post.views,
      post.shares,
      post.saved,
      post.sharesPerMille,
    ]),
  );

const signed = (value: number): string => (value > 0 ? `+${value}` : String(value));

export const formatMovement = (deltas: readonly PostDelta[]): string =>
  table(
    ["Creative / caption", "Views", "Δ views", "Shares", "Δ shares", "New?"],
    [...deltas]
      .sort((a, b) => b.viewsDelta - a.viewsDelta)
      .map((delta) => [
        label(delta.post),
        delta.post.views,
        signed(delta.viewsDelta),
        delta.post.shares,
        signed(delta.sharesDelta),
        delta.isNew ? "yes" : "",
      ]),
  );

export type UpcomingPost = {
  readonly status: string;
  readonly text: string;
};

export const formatUpcoming = (upcoming: readonly UpcomingPost[]): string =>
  table(
    ["Status", "Caption"],
    upcoming.map((post) => [
      post.status,
      post.text.replace(/\s+/g, " ").slice(0, 70),
    ]),
  );

/**
 * Flags creatives still carrying a TODO placeholder in the creative map, which
 * is what prevents a post being attributed to the creative that produced it.
 */
export const unmappedCreatives = (
  mappings: readonly { readonly creative: string; readonly captionIncludes: string }[],
): readonly string[] =>
  mappings
    .filter((mapping) => mapping.captionIncludes.startsWith("TODO"))
    .map((mapping) => mapping.creative);

export type ReportInput = {
  /** Display name for this project, shown in the report heading. */
  readonly projectName: string;
  readonly current: Scoreboard;
  readonly previous?: Scoreboard;
  readonly upcoming: readonly UpcomingPost[];
  readonly unmapped: readonly string[];
  readonly weekOf: string;
  readonly minViews?: number;
  /** Where the scoreboard lives, for the provenance line. Repo-relative. */
  readonly dataPath?: string;
};

/**
 * Renders the numbers half of the weekly report. The skill appends the judgment
 * sections (what won and why, what to make next) beneath this.
 */
export const buildReport = (input: ReportInput): string => {
  const {
    projectName,
    current,
    previous,
    upcoming,
    unmapped,
    weekOf,
    minViews = DEFAULT_MIN_VIEWS_FOR_RANKING,
    dataPath = "data/pipeline/scoreboard.json",
  } = input;

  const deltas = diffPosts(previous?.posts ?? [], current.posts);
  const newPosts = deltas.filter((delta) => delta.isNew);
  const ranked = rankable(current.posts, minViews);

  const sections = [
    `# ${projectName} weekly — ${weekOf}`,
    "",
    `Generated from \`${dataPath}\` (built ${current.builtAt.slice(0, 19)}Z).`,
    previous
      ? `Compared against the snapshot from ${previous.builtAt.slice(0, 10)}.`
      : "_First run — no previous snapshot to compare against._",
    "",
    "## Movement since last run",
    "",
    formatMovement(deltas),
    "",
    `## Leaderboard (posts with ≥${minViews} views)`,
    "",
    "Ranked by shares per 1,000 views. Likes are deliberately not a ranking input:",
    "a share means someone forwarded the post to people who were not already following,",
    "which is the behaviour that actually grows the account.",
    "",
    formatLeaderboard(ranked),
    "",
    "## Not yet sent",
    "",
    formatUpcoming(upcoming),
    "",
    "## Data quality",
    "",
    `- Posts tracked: **${current.posts.length}** · new since last run: **${newPosts.length}**`,
    `- Below the ${minViews}-view ranking floor: **${current.posts.length - ranked.length}**`,
    unmapped.length > 0
      ? `- Creatives not yet attributable (caption placeholder still \`TODO\`): **${unmapped.length}** — ${unmapped.join(", ")}`
      : "- All creatives are attributable.",
    "- Retention is unavailable: Buffer exposes no watch time or completion rate, so",
    "  ranking rests on shares and saves. Treat small samples as inconclusive.",
    "",
  ];

  return `${sections.join("\n")}\n`;
};
