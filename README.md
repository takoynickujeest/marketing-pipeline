# marketing-pipeline

A Claude Code skill that installs a Buffer-backed marketing content loop into any repo:

```
product analysis → render assets → verify → pull performance → rank what wins
→ propose what to make next → you approve → private drafts in Buffer Ideas
```

Bring a Buffer API key; everything else is detected.

## Buffer setup

You need this once, before installing. Buffer's **free plan is enough** — 3 channels and
around 10 queued posts per channel.

**1. Create a Buffer account and connect a channel.**
Sign up at [buffer.com](https://buffer.com), then connect the account you post from.
This part only exists in the web UI — the CLI cannot add channels.

Instagram has a prerequisite Buffer will not spell out: the account must be a
**Business or Creator** account linked to a Facebook Page. Personal Instagram accounts
cannot be connected, and the failure is unhelpful when they are.

**2. Create an API key** at
[publish.buffer.com/settings/api](https://publish.buffer.com/settings/api).

**3. Install the CLI.**

```bash
npm install -g @bufferapp/cli
```

**4. Put the key where the pipeline looks for it.** In your project root:

```bash
echo 'BUFFER_API_KEY="your-key-here"' >> .env.local
```

Make sure `.env.local` is gitignored *before* writing the key:

```bash
git check-ignore -v .env.local || echo ".env.local" >> .gitignore
```

**5. Find your organisation id** — the installer needs it for `pipeline.config.json`:

```bash
BUFFER_API_KEY="your-key" buffer account --quiet
```

The `organizations[0].id` in the response is it. To see what you can post to:

```bash
BUFFER_API_KEY="your-key" buffer channels list --organization-id "<org-id>" --quiet
```

**6. Check everything resolves:**

```bash
BUFFER_API_KEY="your-key" buffer doctor
```

Then invoke the `marketing-pipeline` skill in your repo and it takes over.

### Buffer quirks worth knowing

- **Per-post metrics are not in the default fields.** `buffer posts list` omits them unless
  you ask, and they need the `items.` prefix:
  `--fields "items.id,items.metrics.type,items.metrics.value,pageInfo"`. Omitting this makes
  it look like Buffer has no per-post analytics. It does. The engine already handles this.
- **The 31-day insights cap applies only to `aggregatedPostMetrics`**, which is an org-wide
  aggregate this pipeline does not use. Per-post metrics reach back much further.
- **`buffer doctor` is the first thing to run** when a command fails — it reports missing
  keys, missing config and org problems distinctly.

## Requirements

- **Node ≥ 22.6** — the engine runs `.mts` files directly, no build step.
- **Buffer CLI** (`@bufferapp/cli`) on `PATH`.
- **ffmpeg / ffprobe**, only if you use the asset layer (duration and silence checks).

## Using it

In any repo, invoke the `marketing-pipeline` skill. It installs:

| Path | What |
|---|---|
| `pipeline.config.json` | project slug, product URL, Buffer org, ranking floor, asset chain |
| `scripts/pipeline/*.mts` | the engine |
| `data/pipeline/product-profile.json` | deep product analysis — drives concept generation |
| `data/pipeline/creative-map.json` | ties published posts back to the creative that made them |
| `data/pipeline/raw/` | append-only performance snapshots |
| `.claude/skills/<project>-weekly/` | that project's own weekly skill |

Then, weekly:

```bash
npm run pipeline:sync      # Buffer → snapshot → scoreboard
npm run pipeline:report    # diff last two snapshots → dated markdown report
npm run pipeline:assets    # reconcile rendered assets against the creative map
npm run pipeline:render -- <slug>   # build → post-process → verify
npm run pipeline:ideas -- <file>    # dry-run by default; --confirm to write
```

## Generating your own assets (Remotion, ffmpeg, anything)

Optional. If your repo *makes* the media it posts, add an `assets` block and the pipeline
will build, verify and track it. The installer detects Remotion automatically and
enumerates your compositions with `npx remotion compositions`.

```jsonc
"assets": {
  "kind": "remotion",           // or "generic"
  "outputDir": "out/ads",
  "deliverySuffix": "-delivery", // only these files are considered postable
  "ignoredSuffixes": ["-sfx"],   // intermediate stages, stripped to get the slug
  "checkAudio": true,
  "render": {
    "command": "npx remotion render {{composition}} {{output}}",
    "output": "out/ads/{{slug}}.mp4",
    "postProcess": [
      { "command": "bash scripts/sfx/add.sh {{input}}",       "produces": "out/ads/{{slug}}-sfx.mp4" },
      { "command": "bash scripts/sfx/normalize.sh {{input}}", "produces": "out/ads/{{slug}}-sfx-delivery.mp4" }
    ]
  }
}
```

Each step receives the previous step's file as `{{input}}`, so chains compose:
render → add sound → normalise loudness. **The last step's output is the postable file.**
Placeholders: `{{slug}}` `{{composition}}` `{{output}}` `{{input}}` `{{produces}}`.

```bash
npm run pipeline:render -- feature-launch --dry-run   # print the chain, run nothing
npm run pipeline:render -- feature-launch             # build → post-process → verify
npm run pipeline:render -- --all
npm run pipeline:assets -- --write                    # record measured durations
```

Nothing here is Remotion-specific — `kind` only changes what the installer knows how to
detect. Swap the commands for ffmpeg, a Makefile target, a Python script, or a curl call to
an image API and the rest of the pipeline is unchanged.

Set `composition` on a creative-map entry when the generator's id differs from the slug:

```json
{ "creative": "feature-launch", "captionIncludes": "ships today",
  "composition": "FeatureLaunch9x16", "durationSeconds": 16.7 }
```

## Design notes

**Zero dependencies.** Node ≥ 22.6 runs `.mts` directly and `process.loadEnvFile()`
reads `.env.local`, so there is no build step, no test framework, and nothing to keep up
to date. The tests run straight from a clone.

**The rendered file is usually not the postable file.** Loudness normalisation, compression
and captioning produce a separate deliverable. `assets.deliverySuffix` makes the scanner
refuse to treat a raw render as postable, and `pipeline:render` exits non-zero if the final
artifact is missing, zero-length or digitally silent — so a broken asset can never reach a
proposal.

**Attribution survives edited captions.** Captions get changed between scheduling and
sending, which silently breaks caption matching. `creative-map.json` supports
`bufferPostId`, which takes precedence.

**Per-post metrics need explicit fields.** Buffer's `posts list` omits them by default and
they must be requested with the `items.` prefix — easy to mistake for "Buffer has no
per-post metrics". It does, and they reach back further than the 31-day free-plan cap on
`aggregatedPostMetrics`.

**Rankings are directional.** Shares per 1,000 views first, then saves. Likes are never a
ranking input. Below `ranking.minViewsForRanking` views, noise dominates and the report
says so rather than inventing a story.

## Guardrails

Read-only against Buffer except one write: creating **Ideas**, which are private drafts.
The pipeline never publishes, never schedules, and never touches money or ad campaigns.
Nothing leaves the approval gate without a human yes.

## Tests

```bash
node --test assets/scripts/*.test.mts
```

55 tests over the pure layers: config parsing and discovery, Buffer metric mapping, scoring
and ranking, report diffing, asset reconciliation, render planning and artifact
verification.

## Layout

```
SKILL.md                  the installer
assets/scripts/*.mts      the engine, vendored into each project on install
assets/templates/         config, tsconfig, weekly-skill, product-profile
```

Installs vendor a copy of the engine, so updating this repo does **not** update existing
installs — re-run the installer, which is idempotent and refuses to overwrite collected
data (`raw/`, `creative-map.json`, a customised `product-profile.json`) without asking.
