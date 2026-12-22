import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { annotate, formatEval, parseGame, toEval, winChance } from '../js/review.js';
import { toGame } from '../js/chesscom.js';
import { parseInfo } from '../js/engine.js';

const root = new URL('../', import.meta.url);
const cp = (n, best, pv = [best], alt) => ({ cp: n, best, pv, alt });
const review = (pgn, evals, book) => {
  const { startFen, moves } = parseGame(pgn);
  return annotate({ startFen, moves, evals }, book);
};

test('win chance is even at zero and symmetrical', () => {
  assert.equal(winChance({ cp: 0 }), 50);
  assert.ok(Math.abs(winChance({ cp: 250 }) + winChance({ cp: -250 }) - 100) < 1e-9);
  assert.equal(winChance({ mate: -3 }), 0);
});

test('evaluations are written from White\'s side', () => {
  const lines = [{ cp: 120, depth: 12, pv: ['e7e5'] }];
  assert.equal(formatEval(toEval({ lines }, 'b')), '-1.2');
  assert.equal(formatEval({ cp: -3 }), '0.0');
  assert.equal(formatEval({ mate: -2 }), '-M2');
});

test('engine lines are read, and unfinished bounds are ignored', () => {
  assert.deepEqual(parseInfo('info depth 9 seldepth 11 multipv 2 score mate -3 nodes 5 nps 5 hashfull 4 time 51 pv g8f6 b1c3'),
    { depth: 9, multipv: 2, mate: -3, pv: ['g8f6', 'b1c3'] });
  assert.equal(parseInfo('info depth 15 seldepth 24 multipv 2 score cp -36 lowerbound nodes 1 nps 1 hashfull 1 time 4 pv d7d6'), null);
});

test('allowing mate is a blunder, and delivering it is best even in a book line', () => {
  const book = JSON.parse(readFileSync(new URL('data/openings.json', root)));
  const { moves } = review('1. f3 e5 2. g4 Qh4#', [cp(20, 'e2e4'), cp(-60, 'e7e5'), cp(-70, 'e2e4'), { mate: -1, best: 'd8h4', pv: ['d8h4'] }, { over: 'b' }], book);
  assert.equal(moves[2].verdict, 'blunder');
  assert.match(moves[2].note, /mate in 1, starting with Qh4#/);
  assert.equal(moves[3].verdict, 'best');
  assert.equal(moves[3].note, 'Checkmate.');
});

test('a hanging queen is named, and failing to take it is a miss', () => {
  const { moves } = review('1. e4 e5 2. Qh5 Nc6 3. Qxh7 a6', [
    cp(30, 'g1f3'), cp(30, 'e7e5'), cp(30, 'g1f3'), cp(0, 'b8c6'), cp(0, 'f1c4'),
    cp(-900, 'h8h7', ['h8h7', 'g1f3', 'g8f6']), cp(60, 'h7h3')]);
  assert.equal(moves[4].verdict, 'blunder');
  assert.equal(moves[4].note, 'After Rxh7, Black wins a queen.');
  assert.equal(moves[5].verdict, 'miss');
});

test('material that comes straight back is not claimed', () => {
  const { moves } = review('1. e4 e5 2. Nf3 a6', [
    cp(30, 'g1f3'), cp(30, 'e7e5'), cp(30, 'g1f3'),
    cp(20, 'g8f6', ['g8f6', 'd2d3', 'f6e4', 'b1c3']), cp(200, 'f3e5')]);
  assert.doesNotMatch(moves[3].note, /wins/);
});

test('a sound sacrifice is brilliant; the same move is a mistake when it fails', () => {
  const pgn = '1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5';
  const evals = [30, 30, 30, 60, 60, 70, 70, 280].map((n) => cp(n, 'a2a3'));
  const before = { ...cp(300, 'f3e5'), alt: { cp: 80, move: 'h2h3' } };
  assert.equal(review(pgn, [...evals, before, cp(300, 'd6e5')]).moves[8].verdict, 'brilliant');
  assert.equal(review(pgn, [...evals, cp(300, 'h2h3'), cp(-50, 'g4d1')]).moves[8].verdict, 'blunder');
});

test('perfect play scores 100', () => {
  const r = review('1. e4 e5 2. Nf3 Nc6', [cp(20, 'e2e4'), cp(20, 'e7e5'), cp(20, 'g1f3'), cp(20, 'b8c6'), cp(20, 'f1b5')]);
  assert.ok(r.w.accuracy > 99.9 && r.b.accuracy > 99.9);
});

test('chess.com games are converted', () => {
  const g = toGame({
    url: 'https://www.chess.com/game/live/1', uuid: 'u', end_time: 10, time_class: 'blitz', fen: 'x',
    white: { username: 'A', rating: 900, result: 'timeout' }, black: { username: 'B', rating: 910, result: 'win' },
    pgn: '[ECOUrl "https://www.chess.com/openings/Sicilian-Defense-Open-2...d6-3.d4"]\n\n1. e4 c5 0-1',
  });
  assert.deepEqual([g.score, g.reason, g.time, g.opening], ['b', 'timeout', 10000, 'Sicilian Defense Open']);
});

test('the offline list covers every app file', () => {
  const sw = readFileSync(new URL('sw.js', root), 'utf8');
  const listed = [...sw.matchAll(/'([\w./-]+\.\w+)'/g)].map((m) => m[1]);
  for (const f of listed) assert.ok(existsSync(new URL(f, root)), `${f} is missing`);
  for (const f of readdirSync(new URL('js/', root))) assert.ok(listed.includes(`js/${f}`), `js/${f} is not cached`);
});
