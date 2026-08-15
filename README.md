# marketing-pipeline

A Claude Code skill that installs a Buffer-backed marketing content loop into any repo:

```
product analysis → render assets → verify → pull performance → rank what wins
→ propose what to make next → you approve → private drafts in Buffer Ideas
```

Bring a Buffer API key; everything else is detected.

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
