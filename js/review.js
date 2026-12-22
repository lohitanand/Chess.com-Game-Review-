// Turns raw engine output into a review: move verdicts, accuracy and plain-English notes.
// No DOM and no engine calls in here, so it can be tested on its own.
import { Chess } from '../vendor/chess.js';

export const VERDICTS = {
  brilliant: { label: 'Brilliant', glyph: '!!', phrase: 'is brilliant' },
  great: { label: 'Great', glyph: '!', phrase: 'is a great find' },
  best: { label: 'Best', glyph: '✓', phrase: 'is best' },
  excellent: { label: 'Excellent', glyph: '+', phrase: 'is excellent' },
  good: { label: 'Good', glyph: '=', phrase: 'is good' },
  book: { label: 'Book', glyph: '§', phrase: 'is a book move' },
  forced: { label: 'Forced', glyph: '→', phrase: 'is forced' },
  inaccuracy: { label: 'Inaccuracy', glyph: '?!', phrase: 'is an inaccuracy' },
  mistake: { label: 'Mistake', glyph: '?', phrase: 'is a mistake' },
  miss: { label: 'Miss', glyph: '×', phrase: 'is a missed chance' },
  blunder: { label: 'Blunder', glyph: '??', phrase: 'is a blunder' },
};
export const ERRORS = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);
export const TURNING = new Set(['brilliant', 'great', 'mistake', 'miss', 'blunder']);

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const PIECE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };

export const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');
const sideName = (c) => (c === 'w' ? 'White' : 'Black');
const flip = (c) => (c === 'w' ? 'b' : 'w');

// ---------- evaluations ----------
// An evaluation is always from White's side: { cp } or { mate }, or { over: 'w' | 'b' | 'd' } when the game has ended.

export function winChance(e) {
  if (e.over) return { w: 100, b: 0, d: 50 }[e.over];
  if (e.mate != null) return e.mate > 0 ? 100 : 0;
  return 100 / (1 + Math.exp(-0.00368208 * e.cp));
}

const winFor = (e, color) => (color === 'w' ? winChance(e) : 100 - winChance(e));

export function formatEval(e) {
  if (e.over) return { w: '1-0', b: '0-1', d: '½-½' }[e.over];
  if (e.mate != null) return `${e.mate < 0 ? '-' : ''}M${Math.abs(e.mate)}`;
  const v = (Math.abs(e.cp) / 100).toFixed(1);
  return v === '0.0' ? '0.0' : `${e.cp > 0 ? '+' : '-'}${v}`;
}

// Converts engine output (from the side to move) into a stored evaluation.
export function toEval(result, turn) {
  const sign = turn === 'w' ? 1 : -1;
  const score = (l) => (l.mate != null ? { mate: l.mate * sign } : { cp: l.cp * sign });
  const [a, b] = result.lines;
  if (!a) throw new Error('The engine returned no evaluation.');
  const out = { ...score(a), depth: a.depth, best: a.pv[0], pv: a.pv.slice(0, 10) };
  if (b) out.alt = { ...score(b), move: b.pv[0] };
  return out;
}

export function finishedEval(chess) {
  if (chess.isCheckmate()) return { over: flip(chess.turn()) };
  if (chess.isStalemate() || chess.isInsufficientMaterial() || chess.isThreefoldRepetition()) return { over: 'd' };
  return null;
}

// ---------- reading games ----------

export function parseGame(pgn) {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const history = chess.history({ verbose: true });
  const clocks = new Map(chess.getComments().map((c) => [c.fen, c.comment?.match(/%clk\s+([\d:.]+)/)?.[1]]));
  const startFen = history[0]?.before ?? chess.fen();
  return {
    headers: chess.getHeaders(),
    startFen,
    moves: history.map((m) => m.lan),
    clocks: history.map((m) => clocks.get(m.after) || null),
    finalFen: chess.fen(),
  };
}

// ---------- accuracy ----------

const moveAccuracy = (loss) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

// Average of a volatility-weighted mean and a harmonic mean, the published Lichess method.
export function accuracy(moves, wins, color, keep = () => true) {
  const size = Math.max(2, Math.min(8, Math.floor(moves.length / 10)));
  const picked = [];
  moves.forEach((m, i) => {
    if (m.color !== color || !keep(m)) return;
    const from = Math.max(0, Math.min(i + 1 - size + 1, wins.length - size));
    const window = wins.slice(from, from + size);
    const mid = mean(window);
    const spread = Math.sqrt(mean(window.map((w) => (w - mid) ** 2)));
    picked.push({ a: moveAccuracy(m.loss), w: Math.max(0.5, Math.min(12, spread)) });
  });
  if (!picked.length) return null;
  const weighted = picked.reduce((s, p) => s + p.a * p.w, 0) / picked.reduce((s, p) => s + p.w, 0);
  const harmonic = picked.length / picked.reduce((s, p) => s + 1 / Math.max(1, p.a), 0);
  return (weighted + harmonic) / 2;
}

// ---------- material ----------

function balance(fen, color) {
  let total = 0;
  for (const ch of fen.split(' ')[0]) {
    const p = ch.toLowerCase();
    if (!VALUE[p] || p === 'k') continue;
    total += (ch === p ? 'b' : 'w') === color ? VALUE[p] : -VALUE[p];
  }
  return total;
}

// What the side to move can win by capturing on one square, allowing for recaptures.
function exchange(chess, square) {
  const captures = chess.moves({ verbose: true }).filter((m) => m.to === square && m.captured);
  if (!captures.length) return 0;
  captures.sort((a, b) => VALUE[a.piece] - VALUE[b.piece]);
  const gain = VALUE[captures[0].captured];
  chess.move(captures[0]);
  const back = exchange(chess, square);
  chess.undo();
  return Math.max(0, gain - back);
}

// The most valuable piece (not a pawn) the mover has left to be taken, net of what the move captured.
function offered(move) {
  const chess = new Chess(move.after);
  const targets = new Map();
  for (const m of chess.moves({ verbose: true })) {
    if (m.captured && m.captured !== 'p') targets.set(m.to, m.captured);
  }
  let best = null;
  for (const [square, piece] of targets) {
    const net = exchange(chess, square) - (move.captured ? VALUE[move.captured] : 0);
    if (net >= 2 && (!best || net > best.net)) best = { square, piece, net };
  }
  return best;
}

// Follows a line until the captures stop and reports the material change for one side.
function settle(fen, line, color, from = balance(fen, color)) {
  const chess = new Chess(fen);
  let result = { net: 0, lost: [], won: [] };
  const lost = [];
  const won = [];
  for (let i = 0; i < Math.min(line.length, 7); i++) {
    const m = tryMove(chess, line[i]);
    if (!m) break;
    if (m.captured) (m.color === color ? won : lost).push(m.captured);
    const next = line[i + 1];
    const quiet = chess.isGameOver() || (next && !chess.get(next.slice(2, 4)));
    if (quiet) result = { net: balance(chess.fen(), color) - from, lost: [...lost], won: [...won] };
  }
  return result;
}

function nameMaterial(amount, taken) {
  if (amount >= 8 && taken.includes('q')) return 'a queen';
  if (amount >= 4 && amount <= 6 && taken.includes('r')) return 'a rook';
  if (amount === 3 && taken.includes('n') !== taken.includes('b')) return taken.includes('n') ? 'a knight' : 'a bishop';
  if (amount === 3) return 'a piece';
  if (amount === 2 && taken.includes('r')) return 'the exchange';
  if (amount === 1) return 'a pawn';
  return 'material';
}

export function tryMove(chess, uci) {
  try {
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return null;
  }
}

export function sanLine(fen, ucis, max = 6) {
  const chess = new Chess(fen);
  const out = [];
  for (const uci of ucis.slice(0, max)) {
    const number = chess.moveNumber();
    const turn = chess.turn();
    const m = tryMove(chess, uci);
    if (!m) break;
    const prefix = turn === 'w' ? `${number}. ` : out.length ? '' : `${number}... `;
    out.push(prefix + m.san);
  }
  return out.join(' ');
}

// ---------- the review ----------

export function annotate({ startFen, moves: ucis, evals }, book) {
  const chess = new Chess(startFen);
  const wins = evals.map(winChance);
  const moves = [];
  let inBook = true;
  let opening = null;
  let endgame = false;

  ucis.forEach((uci, i) => {
    const legal = chess.moves().length;
    const number = chess.moveNumber();
    const m = tryMove(chess, uci);
    const before = evals[i];
    const after = evals[i + 1];
    const color = m.color;
    const winBefore = winFor(before, color);
    const winAfter = winFor(after, color);
    const isBest = before.best === uci;
    const loss = isBest ? 0 : Math.max(0, winBefore - winAfter);

    const id = book?.positions[epd(m.after)];
    inBook = inBook && id !== undefined;
    if (inBook && id >= 0) opening = book.names[id];
    const pieces = (m.after.split(' ')[0].match(/[nbrq]/gi) || []).length;
    endgame = endgame || pieces <= 6;

    const move = {
      ply: i, color, uci, san: m.san, piece: m.piece, captured: m.captured, from: m.from, to: m.to,
      number, before: m.before, after: m.after, evalBefore: before, evalAfter: after,
      winBefore, winAfter, loss, isBest, best: before.best,
      bestSan: before.best ? sanLine(m.before, [before.best], 1).replace(/^\d+\.+ /, '') : null,
      phase: endgame ? 'endgame' : i < 20 ? 'opening' : 'middlegame',
    };
    move.verdict = judge(move, moves[i - 1], { legal, inBook });
    move.note = explain(move, inBook ? opening : null);
    moves.push(move);
  });

  const side = (c) => {
    const mine = moves.filter((m) => m.color === c);
    const counts = Object.fromEntries(Object.keys(VERDICTS).map((v) => [v, mine.filter((m) => m.verdict === v).length]));
    const phases = {};
    for (const p of ['opening', 'middlegame', 'endgame']) phases[p] = accuracy(moves, wins, c, (m) => m.phase === p);
    return { accuracy: accuracy(moves, wins, c), counts, phases };
  };
  return { moves, wins, opening, w: side('w'), b: side('b') };
}

function judge(m, previous, { legal, inBook }) {
  if (legal === 1) return 'forced';
  if (m.evalAfter.over === m.color) return 'best';
  if (inBook && m.loss < 10) return 'book';

  if (m.loss < 2) {
    const altWin = m.evalBefore.alt ? winFor(m.evalBefore.alt, m.color) : 100;
    if (m.winAfter >= 50 && altWin < 95) {
      m.offer = offered(m);
      if (m.offer) return 'brilliant';
    }
    const recapture = m.captured && previous?.captured && previous.to === m.to;
    if (m.isBest && !recapture && m.winAfter >= 45 && m.winBefore - altWin >= 15 && !takesFreePiece(m)) return 'great';
  }
  if (m.isBest) return 'best';
  if (m.loss < 2) return 'excellent';
  if (m.loss < 5) return 'good';
  if (m.loss < 10) return 'inaccuracy';
  if (previous && previous.loss >= 10 && m.winAfter >= 40) return 'miss';
  return m.loss < 20 ? 'mistake' : 'blunder';
}

function takesFreePiece(m) {
  return m.captured && VALUE[m.captured] >= 3 && exchange(new Chess(m.before), m.to) >= 3;
}

function explain(m, opening) {
  const me = m.color;
  const them = sideName(flip(me));
  if (m.evalAfter.over === me) return 'Checkmate.';

  switch (m.verdict) {
    case 'forced': return 'The only legal move.';
    case 'book': return opening ? opening.replace(/^\S+ /, '') : 'A known opening move.';
    case 'brilliant':
      return `Offers the ${PIECE[m.offer.piece]} on ${m.offer.square}, and the engine agrees it works.`;
    case 'great': {
      const alt = m.evalBefore.alt;
      const altSan = sanLine(m.before, [alt.move], 1).replace(/^\d+\.+ /, '');
      return `The one move that does the job. The next best, ${altSan}, is ${formatEval(alt)}.`;
    }
    case 'best': return "The engine's first choice.";
    case 'excellent': return `Practically as strong as ${m.bestSan}.`;
    case 'good': return `Fine, though ${m.bestSan} was a little stronger.`;
  }

  const mateFor = (e) => (e.mate == null ? 0 : me === 'w' ? e.mate : -e.mate);
  const reply = m.evalAfter.best ? sanLine(m.after, [m.evalAfter.best], 1).replace(/^\d+\.+ /, '') : null;
  if (m.evalAfter.over === 'd') return 'This ends the game in a draw from a better position.';
  if (mateFor(m.evalAfter) < 0) return `Allows mate in ${-mateFor(m.evalAfter)}, starting with ${reply}.`;
  if (mateFor(m.evalBefore) > 0) return `There was mate in ${mateFor(m.evalBefore)}, starting with ${m.bestSan}.`;

  const start = balance(m.before, me);
  const played = settle(m.after, m.evalAfter.pv || [], me, start);
  const ideal = settle(m.before, m.evalBefore.pv || [], me, start);
  // An engine line can stop halfway through a trade, so only claim material the evaluation backs up.
  const pawns = (e) => (e.over || e.mate != null ? 0 : (me === 'w' ? e.cp : -e.cp) / 100);
  const lostForReal = pawns(m.evalAfter) <= (start + played.net) / 2;
  const wonForReal = pawns(m.evalBefore) >= (start + ideal.net) / 2;
  if (played.net <= -1 && played.net < ideal.net && lostForReal) {
    return `After ${reply}, ${them} wins ${nameMaterial(-played.net, played.lost)}.`;
  }
  if (ideal.net >= 1 && ideal.net > played.net && wonForReal) return `Overlooks ${m.bestSan}, which wins ${nameMaterial(ideal.net, ideal.won)}.`;
  return `${m.bestSan} was stronger. The evaluation moves from ${formatEval(m.evalBefore)} to ${formatEval(m.evalAfter)}.`;
}
