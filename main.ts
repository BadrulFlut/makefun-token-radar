// Token Radar: reads the sealed DefiLlama snapshot, prices every pre-token protocol against the traded
// tokens of its own category (lib/radar.ts), and writes the board, the dashboard's data, the page, its
// screenshots and the dossier the judge reads. Node 22, standard library only.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODEL_VERSION, PARAMS, boardIssue, buildRadar, parseSnapshot } from './lib/radar.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1]! : fallback;
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snap = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { rows, live, comps, global, tokenNoCap } = buildRadar(snap);
const issue = boardIssue(rows, snap);
if (issue !== null) {
  process.stderr.write(`token radar: board refused before writing: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
const boardRows = rows.map(({ plan, ...rest }) => rest);
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ model: MODEL_VERSION, as_of: snap.as_of, source: snap.source, params: PARAMS, rows: boardRows })}\n`);

// The page's data: the same rows (with each plan's steps split into action, cost and time), the traded
// tokens the multiples come from, and the comparables table.
const data = {
  as_of: snap.as_of,
  source: snap.source,
  floor_usd: snap.floor_usd,
  model: MODEL_VERSION,
  params: PARAMS,
  global_multiple: global,
  protocols: snap.protocols.length,
  watchlist: snap.watchlist.length,
  token_no_cap: tokenNoCap,
  comps,
  live,
  rows: rows.map(({ farm_steps, ...rest }) => rest),
};
writeFileSync(join(out, 'data.js'), `window.RADAR=${JSON.stringify(data)};\n`);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names = readdirSync(from).filter((n) => !n.startsWith('.') && statSync(join(from, n)).isFile()).sort();
  for (const n of names) copyFileSync(join(from, n), join(to, n));
  return names;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images; hand in 3\n`);
  process.exit(1);
}

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

const watched = rows.filter((r) => r.watchlist).length;
process.stdout.write(`token radar ${MODEL_VERSION}: ${rows.length} pre-token rows (${watched} watchlist), ${live.length} traded comps, ${comps.length} categories priced; top ${rows[0]!.name} at $${rows[0]!.implied_value_usd.toLocaleString('en-US')}\n`);
