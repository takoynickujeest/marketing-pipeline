/**
 * Types for the Instagram insights pipeline.
 *
 * Everything here is erasable-only TypeScript (no enums, no namespaces, no
 * parameter properties) so Node can strip types and run these files directly
 * with no build step and no extra dependencies.
 */

/** Instagram's classification of where a piece of media lives. */
export type MediaProductType = "REELS" | "FEED" | "STORY" | "AD";

/** Instagram's classification of the media itself. */
export type MediaType = "IMAGE" | "VIDEO" | "CAROUSEL_ALBUM";

/** A media node as returned by GET /{ig-user-id}/media. */
export type IgMedia = {
  readonly id: string;
  readonly caption?: string;
  readonly mediaType: MediaType;
  readonly mediaProductType: MediaProductType;
  readonly permalink: string;
  /** ISO 8601, as returned by the Graph API. */
  readonly timestamp: string;
};

/**
 * Metrics we ask for. Availability varies by media_product_type — see
 * REELS_METRICS / FEED_METRICS below. Anything the API rejects is recorded as
 * unsupported rather than treated as an error.
 */
export type MetricName =
  | "views"
  | "reach"
  | "likes"
  | "comments"
  | "shares"
  | "saved"
  | "total_interactions"
  | "ig_reels_avg_watch_time"
  | "ig_reels_video_view_total_time"
  | "reels_skip_rate"
  | "profile_visits"
  | "follows";

/** Metrics documented as available on REELS media. */
export const REELS_METRICS: readonly MetricName[] = [
  "views",
  "reach",
  "likes",
  "comments",
  "shares",
  "saved",
  "total_interactions",
  "ig_reels_avg_watch_time",
  "ig_reels_video_view_total_time",
  "reels_skip_rate",
] as const;

/**
 * Metrics documented as available on FEED media. `profile_visits` and `follows`
 * are feed/story-only — they are NOT retrievable for Reels, which is why the
 * weekly report cannot automate profile visits for Reels content.
 */
export const FEED_METRICS: readonly MetricName[] = [
  "views",
  "reach",
  "likes",
  "comments",
  "shares",
  "saved",
  "total_interactions",
  "profile_visits",
  "follows",
] as const;

/** Raw metric readings for one media item at one point in time. */
export type MetricValues = {
  readonly [K in MetricName]?: number;
};

/** One media item plus whatever metrics the API actually returned for it. */
export type MediaSnapshot = {
  readonly media: IgMedia;
  readonly metrics: MetricValues;
  /** Metrics the API refused for this media type, kept so we stop retrying them. */
  readonly unsupported: readonly MetricName[];
};

/** A full read of the account at a moment in time. Append-only, never mutated. */
export type InsightsSnapshot = {
  /** ISO 8601 timestamp of when this snapshot was taken. */
  readonly fetchedAt: string;
  readonly igUserId: string;
  readonly snapshots: readonly MediaSnapshot[];
};

/**
 * A media item scored for ranking.
 *
 * `holdRate` needs the video's duration, which neither Buffer nor the platform
 * APIs report. It is populated only for creatives whose `durationSeconds` is
 * recorded in the creative map (measured from the rendered file by
 * `pipeline:assets`), and left undefined for everything else — typically posts
 * that predate the pipeline.
 *
 * Likewise, the watch-time and skip-rate metrics below are not available from
 * Buffer. They are kept so a project that adds a platform-analytics source can
 * populate them without changing the scoring layer.
 */
export type ScoredPost = {
  readonly mediaId: string;
  readonly permalink: string;
  readonly postedAt: string;
  readonly mediaProductType: MediaProductType;
  /** Which of our creatives this is, when we can identify it. */
  readonly creative?: string;
  readonly caption?: string;
  readonly views: number;
  readonly reach: number;
  readonly shares: number;
  readonly saved: number;
  readonly likes: number;
  readonly comments: number;
  /** Seconds. Converted from the API's milliseconds. */
  readonly avgWatchTimeSeconds?: number;
  /** Fraction 0-1 of viewers who skipped within the first 3 seconds. */
  readonly skipRate?: number;
  /** avgWatchTimeSeconds / durationSeconds, when duration is known. */
  readonly holdRate?: number;
  /** shares per 1,000 views — the primary ranking signal. */
  readonly sharesPerMille: number;
};

/** The running picture of what works, rebuilt deterministically from snapshots. */
export type Scoreboard = {
  readonly builtAt: string;
  readonly igUserId: string;
  readonly posts: readonly ScoredPost[];
};
