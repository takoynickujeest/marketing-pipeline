/**
 * Buffer CLI ingest — the primary performance source.
 *
 * Buffer exposes per-post metrics on `posts list`, but only when they are asked
 * for explicitly: the default field set omits them, which is easy to mistake for
 * "Buffer has no per-post metrics". It does. They also reach back well past the
 * 31-day window that caps `aggregatedPostMetrics` on the free plan.
 *
 * What Buffer does NOT provide is average watch time or skip rate, so hold rate
 * cannot be derived from this source. That is the one thing the Graph API adds
 * (see fetch-insights.mts, optional).
 *
 * Read-only: this module only ever runs `buffer posts list`. It never creates,
 * edits, schedules or publishes anything.
 *
 * Requires the Buffer CLI on PATH: npm install -g @bufferapp/cli
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { IgMedia, MediaSnapshot, MetricValues } from "./types.mts";

const execFileAsync = promisify(execFile);

/** Buffer returns metrics as a flat list of typed readings per post. */
type BufferMetric = {
  readonly type: string;
  readonly value: number;
};

type BufferPost = {
  readonly id: string;
  readonly text?: string;
  readonly status: string;
  readonly sentAt?: string;
  readonly externalLink?: string;
  readonly metrics?: readonly BufferMetric[];
};

type BufferPostsResponse = {
  readonly items?: readonly BufferPost[];
};

/**
 * Fields must be requested explicitly and use the `items.` prefix, because
 * posts.list returns a connection rather than a bare list.
 */
const POST_FIELDS = [
  "items.id",
  "items.text",
  "items.status",
  "items.sentAt",
  "items.externalLink",
  "items.metrics.type",
  "items.metrics.value",
  "pageInfo",
].join(",");

/** Maps Buffer's metric vocabulary onto ours. */
const METRIC_ALIASES: Readonly<Record<string, keyof MetricValues>> = {
  views: "views",
  reach: "reach",
  shares: "shares",
  saves: "saved",
  reactions: "likes",
  comments: "comments",
};

/** The two things every Buffer call needs: a secret key and a non-secret org. */
export type BufferConfig = {
  readonly apiKey: string;
  readonly organizationId: string;
};

export const toBufferConfig = (resolved: {
  readonly bufferApiKey: string;
  readonly config: { readonly buffer: { readonly organizationId: string } };
}): BufferConfig => ({
  apiKey: resolved.bufferApiKey,
  organizationId: resolved.config.buffer.organizationId,
});

/** Runs the Buffer CLI and parses its JSON output. */
export const fetchBufferPosts = async (
  config: BufferConfig,
  limit = 100,
): Promise<readonly BufferPost[]> => {
  const { stdout } = await execFileAsync(
    "buffer",
    [
      "posts",
      "list",
      "--organization-id",
      config.organizationId,
      "--limit",
      String(limit),
      "--fields",
      POST_FIELDS,
      "--quiet",
      "--output",
      "json",
    ],
    {
      env: { ...process.env, BUFFER_API_KEY: config.apiKey },
      maxBuffer: 10 * 1024 * 1024,
    },
  );

  const parsed = JSON.parse(stdout) as BufferPostsResponse;
  return parsed.items ?? [];
};

export const toMetricValues = (
  metrics: readonly BufferMetric[] | undefined,
): MetricValues => {
  const collected: Record<string, number> = {};
  for (const metric of metrics ?? []) {
    const alias = METRIC_ALIASES[metric.type];
    if (alias) {
      collected[alias] = metric.value;
    }
  }
  return collected as MetricValues;
};

/**
 * Buffer does not label Reels explicitly, but Instagram's own permalink does:
 * Reels live under /reel/, everything else under /p/.
 */
export const inferProductType = (externalLink: string | undefined) =>
  externalLink?.includes("/reel/") ? "REELS" : "FEED";

export const toMediaSnapshot = (post: BufferPost): MediaSnapshot => {
  const media: IgMedia = {
    id: post.id,
    caption: post.text,
    mediaType: "VIDEO",
    mediaProductType: inferProductType(post.externalLink),
    permalink: post.externalLink ?? "",
    timestamp: post.sentAt ?? "",
  };

  return { media, metrics: toMetricValues(post.metrics), unsupported: [] };
};

/**
 * Only posts that actually went out carry performance. Scheduled posts are
 * surfaced separately in the weekly report rather than ranked as if they scored
 * zero, which would drag the whole scoreboard down.
 */
export const isPublished = (post: BufferPost): boolean =>
  post.status === "sent" && Boolean(post.sentAt);

export const partitionPosts = (posts: readonly BufferPost[]) => ({
  published: posts.filter(isPublished),
  upcoming: posts.filter((post) => !isPublished(post)),
});
