// Rebuilds data/openings.json from the lichess-org/chess-openings TSV files (CC0).
// Usage: node tools/build-openings.mjs <folder with a.tsv ... e.tsv>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Chess } from '../vendor/chess.js';

const dir = process.argv[2];
const names = [];
const named = new Map();
const seen = new Set();

for (const f of 'abcde') {
  for (const row of readFileSync(join(dir, `${f}.tsv`), 'utf8').trim().split('\n').slice(1)) {
    const [eco, name, pgn] = row.split('\t');
    const chess = new Chess();
    for (const token of pgn.split(/\s+/)) {
      if (/^\d+\.+$/.test(token)) continue;
      chess.move(token);
      seen.add(epd(chess.fen()));
    }
    named.set(epd(chess.fen()), names.push(`${eco} ${name}`) - 1);
  }
}

function epd(fen) {
  return fen.split(' ').slice(0, 4).join(' ');
}

const positions = {};
for (const key of seen) positions[key] = named.get(key) ?? -1;
writeFileSync(new URL('../data/openings.json', import.meta.url), JSON.stringify({ names, positions }));
console.log(`${names.length} openings, ${seen.size} book positions`);
