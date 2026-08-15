/**
 * Pushes approved concepts into Buffer's Ideas board.
 *
 *   npm run pipeline:ideas -- proposed.json           # dry run
 *   npm run pipeline:ideas -- proposed.json --confirm # for real
 *
 * This is the ONLY write operation in the pipeline, so it is dry-run by default
 * and requires an explicit --confirm. Ideas are private to the Buffer workspace:
 * nothing is scheduled and nothing is published. You schedule manually.
 *
 * It must never gain a path that creates posts, schedules, or publishes.
 */

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { toBufferConfig } from "./buffer.mts";
import type { BufferConfig } from "./buffer.mts";
import { loadConfig } from "./config.mts";

const execFileAsync = promisify(execFile);

export type ProposedIdea = {
  /** Short internal name, e.g. the creative slug. */
  readonly title: string;
  /** The caption as it would be posted. */
  readonly text: string;
};

export const parseProposals = (raw: string): readonly ProposedIdea[] => {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error("Proposals file must contain a JSON array.");
  }

  return parsed.map((entry, index) => {
    const idea = entry as Partial<ProposedIdea>;
    if (typeof idea.title !== "string" || idea.title.trim() === "") {
      throw new Error(`Proposal ${index} is missing a non-empty "title".`);
    }
    if (typeof idea.text !== "string" || idea.text.trim() === "") {
      throw new Error(`Proposal ${index} is missing a non-empty "text".`);
    }
    return { title: idea.title, text: idea.text };
  });
};

const createIdea = async (
  config: BufferConfig,
  idea: ProposedIdea,
): Promise<string> => {
  const { stdout } = await execFileAsync(
    "buffer",
    [
      "ideas",
      "create",
      "--organization-id",
      config.organizationId,
      "--title",
      idea.title,
      "--text",
      idea.text,
      "--quiet",
      "--output",
      "json",
    ],
    { env: { ...process.env, BUFFER_API_KEY: config.apiKey } },
  );

  const parsed = JSON.parse(stdout) as { readonly id?: string };
  return parsed.id ?? "(no id returned)";
};

const main = async (): Promise<void> => {
  const args = process.argv.slice(2);
  const confirmed = args.includes("--confirm");
  const file = args.find((arg) => !arg.startsWith("--"));

  if (!file) {
    throw new Error(
      "Usage: npm run pipeline:ideas -- <proposals.json> [--confirm]",
    );
  }

  const proposals = parseProposals(await readFile(file, "utf8"));
  const config = toBufferConfig(await loadConfig());

  if (!confirmed) {
    console.log(`DRY RUN — ${proposals.length} idea(s) would be created:\n`);
    for (const idea of proposals) {
      console.log(`  ${idea.title}`);
      console.log(`    ${idea.text.replace(/\s+/g, " ").slice(0, 100)}\n`);
    }
    console.log("Re-run with --confirm to create them in Buffer.");
    return;
  }

  for (const idea of proposals) {
    const id = await createIdea(config, idea);
    console.log(`created ${id}  ${idea.title}`);
  }
  console.log(
    `\n${proposals.length} idea(s) in Buffer. Nothing is scheduled or published — schedule them yourself.`,
  );
};

// Only run when invoked directly — this module also exports parseProposals for tests.
if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
