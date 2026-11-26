#!/usr/bin/env node
// Builds src/data/router-replay.json from Nebula's public router replay.
//
// Usage: node scripts/build-router-data.mjs <nebula-repo-path> [ref]
//
// Reads src/nebula/data/router_replay_v1.json at `ref` (default origin/main) with
// `git show`, so the Nebula checkout's working tree is never touched. Fetch first
// (`git -C <nebula-repo-path> fetch origin`) to replay the latest published data.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPLAY_PATH = 'src/nebula/data/router_replay_v1.json';
const REPO_URL = 'https://github.com/joacofg/nebula.ai';
const SAMPLE_TEXTS = 12;
const MAX_TEXT_LENGTH = 120;
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data', 'router-replay.json');

const [repo, ref = 'origin/main'] = process.argv.slice(2);
if (!repo) {
  console.error('Usage: node scripts/build-router-data.mjs <nebula-repo-path> [ref]');
  process.exit(1);
}

const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const commit = git('rev-parse', `${ref}^{commit}`).trim();
const replay = JSON.parse(git('show', `${commit}:${REPLAY_PATH}`));

let texts = 0;
// Only a few short English prompts keep their text, enough for the page to show examples.
const isSample = (r) =>
  r.lang === 'en' && typeof r.text === 'string' && r.text.length < MAX_TEXT_LENGTH && !r.text.includes('```');

const rows = replay.rows.map((r) => {
  const text = texts < SAMPLE_TEXTS && isSample(r) ? r.text : undefined;
  if (text !== undefined) texts += 1;
  return {
    key: r.key,
    lang: r.lang,
    ...(text !== undefined && { text }),
    p_local: r.p_local,
    p_economy: r.p_economy,
    local_ok: r.local_ok,
    economy_ok: r.economy_ok,
    cost_economy: r.cost_economy,
    cost_frontier: r.cost_frontier,
  };
});

const nested = Object.fromEntries(
  ['0.9', '0.95'].map((target) => {
    const figure = replay.nested[target];
    if (!figure) throw new Error(`The replay has no nested figure for target ${target}.`);
    return [target, { vs_all_frontier: figure.vs_all_frontier, vs_all_frontier_ci95: figure.vs_all_frontier_ci95 }];
  }),
);

const data = {
  source: { repo: REPO_URL, commit },
  rows,
  operating_points: replay.operating_points,
  all_frontier_cost: replay.baselines.all_frontier.cost,
  nested,
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(data)}\n`);
console.log(`Wrote ${rows.length} rows (${texts} with text) from ${commit.slice(0, 7)} to ${OUT}.`);
