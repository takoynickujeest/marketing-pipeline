---
name: {{PROJECT_SLUG}}-weekly
description: "Weekly {{PROJECT_NAME}} content loop — pull Buffer performance, rank what's winning, propose the next posts, and hand back a report to approve. Use when the user types /{{PROJECT_SLUG}}-weekly or asks for the weekly content review."
---

# {{PROJECT_NAME}} weekly content loop

One sequential pass over shared context. **Do not spawn subagents** — every step feeds the
next and a subagent would only re-derive what you already know.

## Hard guardrails — non-negotiable

1. **Never spend money and never activate any paid campaign.** If this project has ad
   accounts, they stay paused. Only the user launches paid spend, by hand.
2. **Never publish and never schedule.** The pipeline's only write is creating *Ideas* in
   Buffer, which are private drafts. The user schedules and posts manually.
3. **Stop at the approval gate.** Do not push ideas until the user says yes. Silence is
   not approval.

## Steps

### 1. Pull fresh performance

```bash
npm run pipeline:sync
```

Reads every Buffer post with per-post metrics and rebuilds the scoreboard. Append-only
snapshots accumulate so the scoreboard can always be rebuilt from scratch.

### 2. Build the numbers

```bash
npm run pipeline:report
```

Diffs the two most recent snapshots and writes a dated report with movement, leaderboard,
upcoming posts and data-quality notes. This file is the numbers half only.

### 3. Fix attribution

The report lists creatives whose `captionIncludes` in `data/pipeline/creative-map.json` is
still a `TODO` placeholder.

**Pin the Buffer post id, not just the caption.** Captions get edited between scheduling
and sending, which silently breaks caption matching. Post ids never change:

```json
{ "creative": "my-creative", "captionIncludes": "distinctive fragment",
  "bufferPostId": "aBcD1234efGh5678ijKl", "durationSeconds": 15.7 }
```

Find ids with:

```bash
buffer posts list --organization-id "<org>" --limit 100 \
  --fields "items.id,items.text,items.status,items.sentAt,pageInfo" --quiet
```

`bufferPostId` takes precedence over caption matching.

### 4. Judge (the part only you can do)

Read the report and append these sections to it:

- **What won and why.** Rank on shares per 1,000 views, then saves. Ignore likes — a share
  means someone forwarded the post beyond the existing audience.
- **What underperformed and the honest reason.** Distinguish a weak creative from a bad
  slot or a small sample.
- **Confidence.** Say plainly when the sample is too small to conclude anything. At a few
  hundred views with single-digit shares, most differences are noise. Saying so is more
  useful than sounding decisive.
- **What to make next.** 3–5 concepts grounded in `data/pipeline/product-profile.json`
  (what this product is, who it is for, what hurts) and weighted by what actually won.
  For each: a slug, the hook, the format, and one line on why the data supports it.

### 5. Check the assets (only if `pipeline.config.json` has an `assets` block)

```bash
npm run pipeline:assets
```

Reports which creatives have a postable asset, which are mapped but unrendered, which
rendered files nobody has claimed, and — when `checkAudio` is on — which files are
digitally silent.

**The rendered file is usually not the postable file.** When `deliverySuffix` is set, only
files carrying that suffix may be proposed; the raw render is an intermediate. Never
propose a creative whose asset is missing or flagged silent — say it needs a re-render
instead.

To build something new — **only after the user approves the concept**:

```bash
npm run pipeline:render -- <slug> --dry-run   # show the chain without running it
npm run pipeline:render -- <slug>             # generate → post-process → verify
npm run pipeline:assets -- --write            # refresh durations
```

`pipeline:render` runs the whole chain declared in `pipeline.config.json` and **fails loudly**
if the result is missing, zero-length or silent. A creative that fails verification must not
be proposed — report that it needs fixing.

Add a `composition` field to its creative-map entry when the generator's id differs from the
slug.

### 6. Present and stop

Show the user the report: how last week performed, what you propose next, and what you need
from them. Then **stop and wait.**

### 7. On approval — push to Buffer Ideas

Write approved concepts to `data/pipeline/proposed.json`:

```json
[{ "title": "creative-slug", "text": "The caption as it would be posted" }]
```

Then:

```bash
npm run pipeline:ideas -- data/pipeline/proposed.json            # dry run first
npm run pipeline:ideas -- data/pipeline/proposed.json --confirm  # after they confirm
```

Ideas land in the Buffer board as private drafts. The user schedules them.

## Context you need

- `data/pipeline/product-profile.json` — what this product is, ICP, pains, value props,
  tone, and content angles that fit. Read this before proposing anything.
- `pipeline.config.json` — project slug, product URL, Buffer org, ranking floor.
- Credentials live in `.env.local` (gitignored). Never print or commit them.

{{PROJECT_NOTES}}

## Known limits — state these honestly, don't paper over them

- **No retention data.** Buffer exposes no watch time or completion rate, so ranking rests
  on shares and saves.
- **Per-post metrics need explicit fields.** Buffer's `posts list` omits metrics by
  default; they must be requested with the `items.` prefix. Already handled in
  `scripts/pipeline/buffer.mts` — don't "fix" it back.
- **Small numbers.** Rank directionally and say when a difference is not meaningful.
