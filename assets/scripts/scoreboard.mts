/**
 * Pure transforms from raw snapshots to the ranked scoreboard.
 *
 * Every function here is total and side-effect free: same input, same output,
 * always. That is what makes the scoreboard reproducible — it can be thrown away
 * and rebuilt from the append-only snapshots in data/pipeline/raw at any time.
 */

import type {
  InsightsSnapshot,
  MediaSnapshot,
  ScoredPost,
  Scoreboard,
} from "./types.mts";

/**
 * Ties a published post back to one of our creatives.
 *
 * The Graph API returns captions and permalinks, not "which of the 15 this was",
 * so we match on a distinctive caption fragment. This keeps the mapping entirely
 * on our side — nothing visible changes on the Instagram post itself.
 */
export type CreativeMapping = {
  /** Creative slug, matching the MP4 basename in out/ads (e.g. "chat-mockup"). */
  readonly creative: string;
  /** Case-insensitive substring that identifies this creative's caption. */
  readonly captionIncludes: string;
  /**
   * Buffer post id. Takes precedence over caption matching when present.
   *
   * Captions get edited between scheduling and sending. A post queued with one
   * caption can go out with a completely different one, silently breaking
   * attribution. The post id never changes, so pinning it is the durable fix.
   */
  readonly bufferPostId?: string;
  /**
   * Generator-side identifier, when it differs from the slug — e.g. a Remotion
   * composition id. Defaults to the creative slug.
   */
  readonly composition?: string;
  /** Video length in seconds. Enables hold rate, which the API cannot provide. */
  readonly durationSeconds?: number;
};

const MILLISECONDS_PER_SECOND = 1000;
const PER_MILLE = 1000;

/** Rounds to a fixed precision so repeated builds produce byte-identical output. */
const round = (value: number, decimals: number): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

/**
 * Resolves a post to a creative: by pinned post id first, then by caption.
 * Id wins because captions are editable and ids are not.
 */
export const findMapping = (
  caption: string | undefined,
  mappings: readonly CreativeMapping[],
  postId?: string,
): CreativeMapping | undefined => {
  const pinned = postId
    ? mappings.find((mapping) => mapping.bufferPostId === postId)
    : undefined;
  if (pinned) {
    return pinned;
  }

  if (!caption) {
    return undefined;
  }
  const haystack = caption.toLowerCase();
  return mappings.find((mapping) =>
    haystack.includes(mapping.captionIncludes.toLowerCase()),
  );
};

/**
 * Normalises skip rate to a 0-1 fraction.
 *
 * Meta documents `reels_skip_rate` as a percentage but has returned both forms
 * across API versions, so we accept either rather than silently reporting a
 * 45x error.
 */
export const normaliseSkipRate = (raw: number | undefined): number | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  return raw > 1 ? round(raw / 100, 4) : round(raw, 4);
};

export const scorePost = (
  snapshot: MediaSnapshot,
  mappings: readonly CreativeMapping[],
): ScoredPost => {
  const { media, metrics } = snapshot;
  const mapping = findMapping(media.caption, mappings, media.id);

  const views = metrics.views ?? 0;
  const shares = metrics.shares ?? 0;

  const avgWatchTimeSeconds =
    metrics.ig_reels_avg_watch_time === undefined
      ? undefined
      : round(metrics.ig_reels_avg_watch_time / MILLISECONDS_PER_SECOND, 2);

  const holdRate =
    avgWatchTimeSeconds !== undefined &&
    mapping?.durationSeconds !== undefined &&
    mapping.durationSeconds > 0
      ? round(avgWatchTimeSeconds / mapping.durationSeconds, 4)
      : undefined;

  return {
    mediaId: media.id,
    permalink: media.permalink,
    postedAt: media.timestamp,
    mediaProductType: media.mediaProductType,
    creative: mapping?.creative,
    caption: media.caption,
    views,
    reach: metrics.reach ?? 0,
    shares,
    saved: metrics.saved ?? 0,
    likes: metrics.likes ?? 0,
    comments: metrics.comments ?? 0,
    avgWatchTimeSeconds,
    skipRate: normaliseSkipRate(metrics.reels_skip_rate),
    holdRate,
    sharesPerMille: views > 0 ? round((shares / views) * PER_MILLE, 2) : 0,
  };
};

/**
 * Ranks by shares-per-1,000-views, then hold rate, then average watch time.
 *
 * Shares first is deliberate and matches docs/ads/posting-schedule.md: a share
 * means someone forwarded the post beyond the existing audience, which is the
 * behaviour that actually grows an account. Likes are not a ranking input at all.
 * Media id is the final tiebreak purely so the ordering is deterministic.
 */
export const rankPosts = (
  posts: readonly ScoredPost[],
): readonly ScoredPost[] =>
  [...posts].sort((a, b) => {
    if (b.sharesPerMille !== a.sharesPerMille) {
      return b.sharesPerMille - a.sharesPerMille;
    }
    const holdDelta = (b.holdRate ?? 0) - (a.holdRate ?? 0);
    if (holdDelta !== 0) {
      return holdDelta;
    }
    const watchDelta =
      (b.avgWatchTimeSeconds ?? 0) - (a.avgWatchTimeSeconds ?? 0);
    if (watchDelta !== 0) {
      return watchDelta;
    }
    return a.mediaId.localeCompare(b.mediaId);
  });

export const buildScoreboard = (
  snapshot: InsightsSnapshot,
  mappings: readonly CreativeMapping[],
): Scoreboard => ({
  builtAt: snapshot.fetchedAt,
  igUserId: snapshot.igUserId,
  posts: rankPosts(snapshot.snapshots.map((s) => scorePost(s, mappings))),
});
