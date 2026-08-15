---
name: marketing-pipeline
description: "Install a Buffer-backed marketing content pipeline into the current repo in one call — product analysis, performance ingest, weekly scoreboard, and a project-specific weekly skill. Use when the user wants to set up, install, or bootstrap a content/marketing pipeline for a project."
---

# Marketing pipeline installer

Installs a working content loop into the current repo: pull post performance from Buffer →
rank what wins → propose what to make next → the user approves → push private drafts to
Buffer Ideas.

Run this once per project. It is idempotent — re-running updates the engine without
clobbering collected data.

## What gets installed

```
pipeline.config.json              project slug, product URL, Buffer org, ranking floor
scripts/pipeline/*.mts            the engine (zero dependencies)
scripts/pipeline/tsconfig.json    isolated from the host project's typecheck
data/pipeline/
  product-profile.json            deep product analysis — drives concept generation
  creative-map.json               ties published posts back to the creative that made them
  raw/                            append-only snapshots
.claude/skills/<project>-weekly/  the project's own weekly skill
.env.local                        BUFFER_API_KEY (gitignored)
```

## Hard guardrails

Everything installed is **read-only against Buffer except one write**: creating *Ideas*,
which are private drafts. The pipeline never publishes, never schedules, and never touches
money or ad campaigns. Do not add such a path, and do not remove these guardrails from the
generated weekly skill.

## Install steps

### 1. Check prerequisites

```bash
node --version          # must be >= 22.6 — runs .mts directly and has process.loadEnvFile
buffer --version 2>/dev/null || echo "MISSING"
```

If the Buffer CLI is missing:

```bash
npm install -g @bufferapp/cli
```

If Node is older than 22.6, stop and tell the user — the engine relies on native TypeScript
type stripping. Do not add a bundler to work around it.

### 2. Get the Buffer key and discover the org

If `BUFFER_API_KEY` is already in the environment or `.env.local`, skip to discovery.

Otherwise the user needs two things, and only the second is a key:

1. **A connected channel** at [buffer.com](https://buffer.com). Web UI only — the CLI
   cannot add channels, so you cannot do this for them. Instagram must be a **Business or
   Creator** account linked to a Facebook Page; personal accounts cannot be connected and
   fail unhelpfully. The free plan (3 channels) is enough.
2. **An API key** from https://publish.buffer.com/settings/api.

**Before writing the key anywhere, confirm `.env.local` is gitignored:**

```bash
git check-ignore -v .env.local || echo "NOT IGNORED — add .env.local to .gitignore first"
```

Never put the key in `pipeline.config.json` — that file gets committed. It belongs only in
`.env.local`, which the engine reads via `process.loadEnvFile`.

Then discover the org and channels:

```bash
BUFFER_API_KEY="<key>" buffer account --quiet          # organizations[0].id is the org
BUFFER_API_KEY="<key>" buffer channels list --organization-id "<org>" --quiet
BUFFER_API_KEY="<key>" buffer doctor                   # reports what is still missing
```

If calls return 5xx or time out, that is Buffer being down, not a setup problem — the tell
is `buffer account` failing alongside everything else. Say so and retry later rather than
rewriting the config chasing it.

If the user's key was pasted into the chat, tell them plainly to rotate it once the
install is working.

### 3. Deep product analysis — do this properly, it is what makes the output good

This is the step that separates a useful pipeline from a generic one. Build
`data/pipeline/product-profile.json` from the template in
`assets/templates/product-profile.json`.

Read, in this order:

1. **The repo** — `README.md`, `package.json` description, `docs/`, any landing-page copy
   under `app/`, `src/`, `pages/` or `content/`. Look for the actual value proposition, not
   the tech stack.
2. **The live product URL** — fetch it and read the real marketing copy: headline, subhead,
   feature framing, pricing, testimonials, FAQ. This usually carries the positioning that
   the code does not.
3. **Existing Buffer posts**, if any — `buffer posts list` shows what has already been said
   and in what voice.

Fill in every field. Specifically:

- `pains` — concrete problems in the user's own words, not abstractions. "Scores get messy
  and nobody knows who's winning" beats "improves tournament management".
- `valueProps` — what changes for the user, not what the software does.
- `voice.tone` and `voice.avoid` — derived from real copy you read, with examples.
- `contentAngles` — 5–10 recurring hooks that suit this product and audience.
- `evidence.sourcesRead` — list what you actually read, and set `confidence` honestly. If
  the repo is thin and the site is a placeholder, say `low` and tell the user the profile
  needs their input.

**Do not invent facts about the product.** An empty field is better than a plausible lie —
every downstream concept is generated from this file.

### 4. Copy the engine

Copy every `.mts` file from `assets/scripts/` into `scripts/pipeline/`, and
`assets/templates/tsconfig.json` into `scripts/pipeline/tsconfig.json`.

If the host repo has a root `tsconfig.json` with an `include` that would sweep these files
in, add `"scripts"` to its `exclude` — the engine typechecks under its own stricter config.

### 5. Detect whether the project generates its own assets

Check for a generator — Remotion (`remotion` in `package.json`), a `render` script, or a
folder of rendered video/images:

```bash
node -e "const p=require('./package.json');console.log(Object.keys({...p.dependencies,...p.devDependencies}).filter(d=>/remotion|ffmpeg|puppeteer/.test(d)).join(', ')||'none')"
ls out/ public/videos/ assets/rendered/ 2>/dev/null | head
```

If nothing is found, use `assets/templates/pipeline.config.json` and skip to step 6.

If a generator **is** found, use `assets/templates/pipeline.config.with-assets.json` and
work out the whole chain so rendering is available from the box.

**Enumerate what can be built.** For Remotion, the CLI lists compositions directly:

```bash
npx remotion compositions 2>/dev/null | head -40
```

Use these as the creative slugs, and set `composition` on a creative-map entry whenever the
composition id differs from the slug you want to use.

**Work out the file chain by reading the output directory**, not by assuming:

- `outputDir` — where rendered files land.
- `render.command` — how one asset is built. Supports `{{slug}}`, `{{composition}}`,
  `{{output}}`. For Remotion: `npx remotion render {{composition}} {{output}}`.
- `render.output` — where the raw render lands, e.g. `out/ads/{{slug}}.mp4`.
- `render.postProcess` — ordered steps, each with a `command` and what it `produces`. Each
  step receives the previous step's file as `{{input}}`. **The last step's output is the
  postable file.**
- `deliverySuffix` / `ignoredSuffixes` — so the scanner can tell variants apart. If files
  run `foo.mp4` → `foo-sfx.mp4` → `foo-sfx-delivery.mp4`, that is
  `deliverySuffix: "-delivery"` and `ignoredSuffixes: ["-sfx"]`.

**The rendered file is frequently not the postable file.** Loudness normalisation,
compression and captioning all produce a separate deliverable, and posting the raw render
ships something subtly broken. Look for post-processing scripts (`scripts/`, `Makefile`,
`package.json` scripts) and wire them into `postProcess` rather than leaving the user to
remember them.

Confirm the chain with the user before writing it — getting this wrong means the pipeline
renders and proposes broken assets. Set `checkAudio: true` for video with sound.

Verify the chain resolves before moving on:

```bash
npm run pipeline:render -- <some-slug> --dry-run
```

### 6. Write the config and seed the creative map

Substitute `{{PROJECT_SLUG}}` (kebab-case, derived from the repo or product name),
`{{PRODUCT_URL}}`, `{{BUFFER_ORG_ID}}`, and the asset fields if present.

Seed `data/pipeline/creative-map.json` with `[]`. If the project already has rendered
assets, add one entry per postable asset and then run `npm run pipeline:assets --write` to
fill in durations automatically.

### 7. Add the npm scripts

```json
{
  "pipeline:sync": "node scripts/pipeline/sync.mts",
  "pipeline:report": "node scripts/pipeline/weekly-report.mts",
  "pipeline:ideas": "node scripts/pipeline/push-ideas.mts",
  "pipeline:assets": "node scripts/pipeline/assets.mts",
  "pipeline:render": "node scripts/pipeline/render.mts",
  "pipeline:test": "node --test scripts/pipeline/*.test.mts",
  "pipeline:typecheck": "tsc -p scripts/pipeline/tsconfig.json"
}
```

The engine has **no dependencies** — it is Node built-ins only, and `.mts` files run
directly. Do not add a bundler, a test framework, or `dotenv`; `process.loadEnvFile()`
covers the last one.

### 8. Generate the project's weekly skill

Render `assets/templates/weekly-skill.md` into
`.claude/skills/{{PROJECT_SLUG}}-weekly/SKILL.md`, substituting `{{PROJECT_SLUG}}`,
`{{PROJECT_NAME}}`, and `{{PROJECT_NOTES}}`.

`{{PROJECT_NOTES}}` is where project-specific judgment context goes — asset locations,
visual systems, a concept backlog, posting-slot strategy, any inherited guardrails. Write
it from what you learned in step 3. If there is nothing specific, use an empty string
rather than filler.

### 9. Verify the install end to end

Run all four, and do not report success until they pass:

```bash
npm run pipeline:typecheck
npm run pipeline:test
npm run pipeline:sync
npm run pipeline:report
npm run pipeline:assets          # skipped automatically when no assets block
```

If an `assets.render` chain was configured, also confirm it resolves:

```bash
npm run pipeline:render -- <slug> --dry-run
```

Then confirm determinism — the scoreboard must rebuild byte-identically:

```bash
cp data/pipeline/scoreboard.json /tmp/sb1.json
npm run pipeline:report >/dev/null && diff /tmp/sb1.json data/pipeline/scoreboard.json
```

Finally check no secret leaked into a committable file:

```bash
git status --porcelain
grep -rn "BUFFER_API_KEY=\"[A-Za-z0-9]" --include="*.json" --include="*.md" . | grep -v node_modules
```

### 10. Report honestly

Tell the user: what was installed, what the first sync found, what the product profile's
confidence level is and why, and the single next action. If the account has few posts, say
plainly that rankings are not yet meaningful.

## Re-running on an existing install

Re-copy `scripts/pipeline/*.mts` and re-run the verification. **Never overwrite**
`pipeline.config.json`, `data/pipeline/raw/`, `creative-map.json`, or a customised
`product-profile.json` — those are collected state and user work. Diff and ask before
touching them.
