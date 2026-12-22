import { Chess } from '../vendor/chess.js';
import { EnginePool } from './engine.js';
import { fetchMonths, fetchMonth } from './chesscom.js';
import { allGames, allReviews, putGames, putReview, settings } from './store.js';
import { annotate, finishedEval, formatEval, parseGame, sanLine, toEval, TURNING, tryMove, VERDICTS, winChance } from './review.js';
import { Board } from './board.js';
import { miniBoard } from './pieces.js';

const DEPTHS = {
  quick: { label: 'Quick', nodes: 100000, hint: 'Good enough for blitz' },
  standard: { label: 'Standard', nodes: 300000, hint: 'Best balance' },
  deep: { label: 'Deep', nodes: 1000000, hint: 'Slower, uses more battery' },
};
const REASONS = { checkmated: 'checkmate', resigned: 'resignation', timeout: 'time', abandoned: 'abandonment', drawn: 'draw' };
const PAGE = 20;

const root = document.getElementById('app');
const pool = new EnginePool();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pct = (n) => (n == null ? '–' : n.toFixed(1));
const icon = (d) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ICONS = {
  back: 'M15 5l-7 7 7 7', first: 'M18 6l-6 6 6 6M7 6v12', prev: 'M15 6l-6 6 6 6', next: 'M9 6l6 6-6 6', last: 'M6 6l6 6-6 6M17 6v12',
  flip: 'M8 4v15M4 8l4-4 4 4M16 20V5M12 16l4 4 4-4', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6', skip: 'M5 6l6 6-6 6M13 6l6 6-6 6',
};

const state = {
  user: settings.get('user', ''),
  depth: settings.get('depth', 'standard'),
  games: new Map(),
  reviews: new Map(),
  months: null,
  monthsLoaded: 0,
  speed: 'all',
  shown: PAGE,
  loading: false,
  error: '',
  jobs: new Map(),
  batch: null,
};
let book = null;
const bookReady = fetch('data/openings.json').then((r) => r.json()).then((b) => { book = b; }).catch(() => {});
let game = null; // the open review screen

// ---------- game list ----------

const sorted = () => [...state.games.values()].filter((g) => !g.owner || g.owner === state.user.toLowerCase()).sort((a, b) => b.time - a.time);
const visible = () => sorted().filter((g) => state.speed === 'all' || g.speed === state.speed);

function mySide(g) {
  const me = state.user.toLowerCase();
  if (g.white.name.toLowerCase() === me) return 'w';
  if (g.black.name.toLowerCase() === me) return 'b';
  return null;
}

async function refresh() {
  if (!state.user || state.loading) return;
  state.loading = true;
  state.error = '';
  render();
  const owner = state.user.toLowerCase();
  try {
    state.months = await fetchMonths(owner);
    state.monthsLoaded = 0;
    if (state.months.length) await loadMonth(owner);
    while (sorted().length < PAGE && state.monthsLoaded < Math.min(3, state.months.length)) await loadMonth(owner);
    if (!state.months.length) state.error = 'This account has no finished games yet.';
    state.fetchedAt = Date.now();
  } catch (e) {
    state.error = e.message;
  }
  state.loading = false;
  render();
}

// Loads the next month back. A past month never changes, so once stored it is not requested again.
async function loadMonth(owner) {
  const url = state.months[state.monthsLoaded];
  const stored = settings.get('months', []);
  if (state.monthsLoaded > 0 && stored.includes(url)) {
    state.monthsLoaded += 1;
    return;
  }
  const games = (await fetchMonth(url)).map((g) => ({ ...g, owner }));
  games.forEach((g) => state.games.set(g.id, g));
  const past = state.monthsLoaded > 0;
  state.monthsLoaded += 1;
  await putGames(games).then(() => { if (past) settings.set('months', [...stored, url]); }).catch(() => {});
}

async function showMore() {
  state.shown += PAGE;
  if (visible().length < state.shown && state.months && state.monthsLoaded < state.months.length && !state.loading) {
    state.loading = true;
    render();
    try {
      const before = sorted().length;
      while (sorted().length === before && state.monthsLoaded < state.months.length) await loadMonth(state.user.toLowerCase());
    } catch (e) {
      state.error = e.message;
    }
    state.loading = false;
  }
  render();
}

function result(g, side) {
  if (g.score === 'd') return ['draw', '½'];
  if (!side) return ['draw', g.score === 'w' ? '1-0' : '0-1'];
  return g.score === side ? ['won', 'W'] : ['lost', 'L'];
}

const when = (t) => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');

function rowHtml(g) {
  const side = mySide(g);
  const other = side === 'b' ? g.white : g.black;
  const [cls, mark] = result(g, side);
  const review = state.reviews.get(g.id);
  const job = state.jobs.get(g.id);
  const name = side ? other.name : `${g.white.name} – ${g.black.name}`;
  let end = '<span class="todo">Review</span>';
  if (job) end = `<span class="todo" data-job="${esc(g.id)}">${progress(job)}%</span>`;
  else if (review) end = `<span class="acc"><b>${pct(review.summary[side || 'w'].accuracy)}</b>accuracy</span>`;
  return `<li><a href="#g/${encodeURIComponent(g.id)}">
    <span class="mark ${cls}">${mark}</span>
    <span class="who"><b>${esc(name)}${side && other.rating ? ` <small>${esc(other.rating)}</small>` : ''}</b>
    <small>${esc([when(g.time), g.speed, g.opening].filter(Boolean).join(' · '))}</small></span>${end}</a></li>`;
}

function formHtml() {
  const recent = sorted().filter((g) => mySide(g) && state.reviews.has(g.id)).slice(0, 20);
  if (recent.length < 3) return '';
  const mine = recent.map((g) => state.reviews.get(g.id).summary[mySide(g)]);
  const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const phases = ['opening', 'middlegame', 'endgame']
    .map((p) => [p, mine.map((s) => s.phases[p]).filter((x) => x != null)])
    .filter(([, xs]) => xs.length >= 3).map(([p, xs]) => [p, avg(xs)]);
  const weakest = phases.length > 1 ? phases.sort((a, b) => a[1] - b[1])[0] : null;
  return `<section class="form"><h2>Your last ${recent.length} reviewed games</h2><dl>
    <div><dt>Accuracy</dt><dd>${pct(avg(mine.map((s) => s.accuracy)))}</dd></div>
    <div><dt>Blunders a game</dt><dd>${avg(mine.map((s) => s.counts.blunder)).toFixed(1)}</dd></div>
    ${weakest ? `<div><dt>Weakest phase</dt><dd class="word">${weakest[0]}</dd></div>` : ''}</dl></section>`;
}

function homeHtml() {
  const list = visible();
  const latest = list[0];
  const speeds = ['all', ...new Set(sorted().map((g) => g.speed).filter(Boolean))];
  const waiting = list.slice(0, state.shown).filter((g) => !state.reviews.has(g.id));
  const tip = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone && !settings.get('tipSeen', false);

  if (!state.user && !state.games.size) {
    return `<header class="field start"><h1>Postmortem</h1>
      <p>Find out where your games turned. Stockfish runs on your phone, so every review is free.</p>
      <form id="login"><label for="username">Your chess.com username</label>
      <input id="username" name="username" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" required>
      <button class="main">Get my games</button></form>
      ${state.error ? `<p class="error" role="alert">${esc(state.error)}</p>` : ''}
      <button class="quiet" data-act="paste">Paste a game instead</button></header>${tip ? tipHtml() : ''}`;
  }

  let hero = '';
  if (latest) {
    const side = mySide(latest);
    const other = side === 'b' ? latest.white : latest.black;
    const word = latest.score === 'd' ? 'Draw' : side ? (latest.score === side ? 'Win' : 'Loss') : 'Game';
    const how = REASONS[latest.reason];
    const review = state.reviews.get(latest.id);
    hero = `<a class="latest" href="#g/${encodeURIComponent(latest.id)}">${miniBoard(latest.finalFen, side === 'b')}
      <span><b>${word} against ${esc(other.name)}</b>${how && how !== 'draw' ? `<small>by ${how}</small>` : ''}
      <span class="main">${review ? 'Open review' : 'Review this game'}</span></span></a>`;
  }
  const batch = state.batch
    ? `<p class="batch"><span id="batch">${batchText()}</span><button data-act="stop">Stop</button></p>`
    : waiting.length > 1 ? `<button class="wide" data-act="all">Review all ${waiting.length} below</button>` : '';

  return `<header class="field"><div class="bar"><h1>Postmortem</h1><button data-act="settings" aria-label="Settings">${icon(ICONS.gear)}</button></div>
    ${hero || `<p>${state.loading ? 'Getting your games…' : 'No games here yet.'}</p>`}</header>
    <main>${tip ? tipHtml() : ''}${state.error ? `<p class="error" role="alert">${esc(state.error)} <button data-act="refresh">Try again</button></p>` : ''}
    ${formHtml()}
    <div class="tools"><h2>${state.user ? `${esc(state.user)}'s games` : 'Your games'}</h2>
      <button data-act="paste">Paste a game</button>${state.user ? `<button data-act="refresh" ${state.loading ? 'disabled' : ''}>${state.loading ? 'Loading…' : 'Refresh'}</button>` : ''}</div>
    ${speeds.length > 2 ? `<div class="chips">${speeds.map((s) => `<button data-speed="${esc(s)}" aria-pressed="${s === state.speed}">${s === 'all' ? 'All' : esc(s)}</button>`).join('')}</div>` : ''}
    ${batch}<ul class="games">${list.slice(0, state.shown).map(rowHtml).join('')}</ul>
    ${list.length > state.shown || (state.months && state.monthsLoaded < state.months.length) ? `<button class="wide" data-act="more" ${state.loading ? 'disabled' : ''}>${state.loading ? 'Loading…' : 'Show older games'}</button>` : ''}</main>`;
}

const tipHtml = () => `<aside class="tip"><p><b>Put it on your Home Screen.</b> Tap Share, then Add to Home Screen. Do this before you start: the Home Screen app keeps its own reviews.</p><button data-act="tip">Got it</button></aside>`;

function render() {
  if (game) return;
  const focused = document.activeElement?.id === 'username' ? document.activeElement.value : null;
  root.className = 'home';
  root.innerHTML = homeHtml();
  if (focused !== null) {
    const input = document.getElementById('username');
    if (input) { input.value = focused; input.focus(); }
  }
}

// ---------- analysis jobs ----------

const progress = (job) => Math.floor((job.done / job.total) * 100);
const batchText = () => `Reviewing ${state.batch.at} of ${state.batch.total}`;

function reviewGame(id, priority) {
  const running = state.jobs.get(id);
  if (running) {
    running.priority = Math.max(running.priority, priority);
    return running.promise;
  }
  const job = { priority, done: 0, total: 1 };
  state.jobs.set(id, job);
  job.promise = analyse(state.games.get(id), job).finally(() => {
    state.jobs.delete(id);
    holdScreen();
    render();
  });
  holdScreen();
  return job.promise;
}

async function analyse(g, job) {
  const parsed = parseGame(g.pgn);
  if (!parsed.moves.length) throw new Error('This game has no moves to review.');
  await bookReady;
  const chess = new Chess(parsed.startFen);
  const positions = [{ turn: chess.turn(), known: false, end: null }];
  for (const uci of parsed.moves) {
    tryMove(chess, uci);
    const key = chess.fen().split(' ').slice(0, 4).join(' ');
    positions.push({ turn: chess.turn(), known: book?.positions[key] !== undefined, end: finishedEval(chess) });
  }
  job.total = positions.length;
  const { nodes } = DEPTHS[state.depth];
  let evals;
  try {
    evals = await Promise.all(positions.map(async (p, i) => {
      const value = p.end || toEval(await pool.analyse({
        fen: parsed.startFen, moves: parsed.moves.slice(0, i), multipv: 2, nodes: p.known ? Math.min(nodes, 60000) : nodes,
      }, job), p.turn);
      job.done += 1;
      showProgress(g.id, job);
      return value;
    }));
  } catch (e) {
    pool.cancel(job);
    throw e;
  }
  const review = { id: g.id, startFen: parsed.startFen, moves: parsed.moves, clocks: parsed.clocks, evals, depth: state.depth };
  const { w, b, opening } = annotate(review, book);
  review.summary = { w, b, opening };
  state.reviews.set(g.id, review);
  await putReview(review).catch(() => {});
  return review;
}

function showProgress(id, job) {
  const el = document.querySelector(`[data-job="${CSS.escape(id)}"]`);
  if (el) el.textContent = `${progress(job)}%`;
  if (game?.id === id) {
    const bar = document.getElementById('progress');
    if (bar) {
      bar.value = job.done / job.total;
      document.getElementById('progress-text').textContent = `${job.done} of ${job.total} positions`;
    }
  }
}

async function reviewAll() {
  const ids = visible().slice(0, state.shown).filter((g) => !state.reviews.has(g.id)).map((g) => g.id);
  const batch = { at: 0, total: ids.length };
  state.batch = batch;
  for (const id of ids) {
    if (state.batch !== batch) return;
    batch.at += 1;
    const running = reviewGame(id, 0);
    render();
    await running.catch(() => {});
  }
  if (state.batch === batch) state.batch = null;
  render();
}

// Keep the phone awake while the engine is working.
let lock = null;
async function holdScreen() {
  const needed = state.jobs.size > 0 && !document.hidden;
  if (needed && !lock) {
    lock = 'asking';
    lock = await navigator.wakeLock?.request('screen').catch(() => null) ?? null;
    lock?.addEventListener('release', () => { lock = null; });
    if (!state.jobs.size) holdScreen();
  } else if (!needed && lock?.release) {
    lock.release();
    lock = null;
  }
}

// ---------- review screen ----------

async function openGame(id) {
  const g = state.games.get(id);
  if (!g) { location.hash = ''; return; }
  game = { id, g, tab: 'summary', ply: 0, flipped: mySide(g) === 'b', line: null, retry: null };
  const mine = game;
  scrollTo(0, 0);
  if (!state.reviews.has(id)) {
    root.className = 'waiting';
    root.innerHTML = `<header class="field"><div class="bar"><button data-act="home" aria-label="Back">${icon(ICONS.back)}</button></div>
      ${miniBoard(g.finalFen, game.flipped)}<h1>${esc(g.white.name)} – ${esc(g.black.name)}</h1>
      <progress id="progress" value="0" max="1" aria-label="Review progress"></progress><p id="progress-text">Starting the engine…</p>
      <p><small>Keep the app open while it works. You can go back and look at other games.</small></p></header>`;
    try {
      await reviewGame(id, 5);
    } catch (e) {
      if (game === mine) {
        document.getElementById('progress')?.remove();
        document.getElementById('progress-text').innerHTML = `<span role="alert">${esc(e.message || 'This game could not be reviewed.')}</span>`;
      }
      return;
    }
  }
  await bookReady;
  if (game !== mine) return;
  const review = state.reviews.get(id);
  game.review = review;
  game.data = annotate(review, book);
  drawGame();
}

function closeGame() {
  if (game?.line) pool.cancel(game.line.owner);
  game = null;
  render();
}

const playerHtml = (color) => {
  const p = color === 'w' ? game.g.white : game.g.black;
  return `<div class="player"><i class="${color}"></i><b>${esc(p.name)}</b> ${p.rating ? `<small>${esc(p.rating)}</small>` : ''}<time id="clock-${color}"></time></div>`;
};

function drawGame() {
  root.className = 'game';
  root.innerHTML = `<header class="bar"><button data-act="home" aria-label="Back to games">${icon(ICONS.back)}</button>
    <div class="tabs" role="tablist"><button role="tab" data-tab="summary">Summary</button><button role="tab" data-tab="moves">Moves</button></div>
    <button data-act="flip" aria-label="Flip the board">${icon(ICONS.flip)}</button></header><div id="tab"></div>`;
  drawTab();
}

function drawTab() {
  root.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === game.tab));
  root.classList.toggle('summary', game.tab === 'summary');
  if (game.tab === 'summary') drawSummary();
  else drawMoves();
}

function drawSummary() {
  const { data, g } = game;
  const me = mySide(g);
  const sides = game.flipped ? ['b', 'w'] : ['w', 'b'];
  const player = (c) => (c === 'w' ? g.white : g.black);
  const rows = Object.entries(VERDICTS).filter(([v]) => data.w.counts[v] + data.b.counts[v] > 0 && v !== 'forced');
  const errors = me ? data.moves.filter((m) => m.color === me && isRetry(m)) : [];
  const turning = data.moves.filter((m) => TURNING.has(m.verdict)).sort((a, b) => weight(b) - weight(a)).slice(0, 5).sort((a, b) => a.ply - b.ply);
  const phases = ['opening', 'middlegame', 'endgame'].filter((p) => data.w.phases[p] != null || data.b.phases[p] != null);

  document.getElementById('tab').innerHTML = `
    <section class="scores">${sides.map((c) => `<div class="${c}"><b>${pct(data[c].accuracy)}</b><span>${esc(player(c).name)}</span></div>`).join('')}</section>
    <p class="sub">Accuracy out of 100${data.opening ? `<br>${esc(data.opening.replace(/^\S+ /, ''))}` : ''}</p>
    <div class="graph" id="graph"></div>
    <div class="actions"><button class="main" data-tab="moves">Go through the moves</button>
    ${errors.length ? `<button class="second" data-act="retry-all">Retry your ${errors.length === 1 ? 'mistake' : `${errors.length} mistakes`}</button>` : ''}</div>
    ${turning.length ? `<section><h2>Where it turned</h2><ul class="turning">${turning.map((m) => `<li><button data-ply="${m.ply + 1}"><i class="badge v-${m.verdict}">${VERDICTS[m.verdict].glyph}</i><span><b>${moveName(m)} ${VERDICTS[m.verdict].phrase}</b><small>${esc(m.note)}</small>${showsBest(m) ? `<small class="better">Best move: <b>${esc(m.bestSan)}</b></small>` : ''}</span></button></li>`).join('')}</ul></section>` : ''}
    <section><h2>Move by move</h2><table><thead><tr><th scope="col">Verdict</th>${sides.map((c) => `<th scope="col">${esc(player(c).name)}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(([v, d]) => `<tr><th scope="row"><i class="badge v-${v}">${d.glyph}</i>${d.label}</th>${sides.map((c) => `<td>${data[c].counts[v]}</td>`).join('')}</tr>`).join('')}</tbody></table></section>
    <section><h2>Accuracy by phase</h2><table><tbody>${phases.map((p) => `<tr><th scope="row" class="cap">${p}</th>${sides.map((c) => `<td>${pct(data[c].phases[p])}</td>`).join('')}</tr>`).join('')}</tbody></table></section>
    <p class="foot">${DEPTHS[game.review.depth]?.label || ''} analysis by Stockfish 19 Lite. ${game.review.depth !== state.depth ? '<button data-act="again">Review again at your current setting</button>' : ''}
    ${/^https:\/\/www\.chess\.com\//.test(g.url || '') ? `<a href="${esc(g.url)}" target="_blank" rel="noopener">Open on chess.com</a>` : ''}</p>`;
  drawGraph();
}

const weight = (m) => (m.verdict === 'brilliant' || m.verdict === 'great' ? 15 : m.loss);
const isRetry = (m) => ['mistake', 'miss', 'blunder'].includes(m.verdict);
const moveName = (m) => `${m.number}${m.color === 'w' ? '.' : '...'} ${esc(m.san)}`;

function drawGraph() {
  const el = document.getElementById('graph');
  if (!el) return;
  const { wins, moves } = game.data;
  const last = wins.length - 1;
  const x = (i) => (i / last) * 100;
  const line = wins.map((w, i) => `${x(i).toFixed(2)},${(100 - w).toFixed(2)}`).join(' ');
  const dots = moves.filter((m) => TURNING.has(m.verdict))
    .map((m) => `<i class="v-${m.verdict}" style="left:${x(m.ply + 1)}%;top:${Math.max(6, Math.min(94, 100 - wins[m.ply + 1]))}%"></i>`).join('');
  el.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="White's winning chances through the game"><polygon points="0,100 ${line} 100,100"/><line x1="0" x2="100" y1="50" y2="50"/></svg>${dots}<u style="left:${x(game.ply)}%"></u>`;
}

function drawMoves() {
  const top = game.flipped ? 'w' : 'b';
  document.getElementById('tab').innerHTML = `${playerHtml(top)}
    <div class="evalbar" id="evalbar"><i></i><span></span></div><div id="board"></div>${playerHtml(top === 'w' ? 'b' : 'w')}
    <div class="panel" id="panel" aria-live="polite"></div>
    <div class="graph small" id="graph"></div><div class="strip" id="strip"></div>
    <nav class="controls" id="controls"></nav>`;
  game.board = new Board(document.getElementById('board'), { onMove: playMove, legal: legalFrom });
  document.getElementById('strip').innerHTML = game.data.moves.map((m) =>
    `${m.color === 'w' || m.ply === 0 ? `<span>${m.number}.</span>` : ''}<button data-ply="${m.ply + 1}" class="v-${m.verdict}">${esc(m.san)}</button>`).join('');
  drawGraph();
  update();
}

const ucisSoFar = () => [...game.review.moves.slice(0, game.ply), ...(game.line?.moves || [])];

function current() {
  const chess = new Chess(game.ply ? game.data.moves[game.ply - 1].after : game.review.startFen);
  game.line?.moves.forEach((u) => tryMove(chess, u));
  return chess;
}

function legalFrom(square) {
  if (game.retry?.status === 'solved') return [];
  return current().moves({ square, verbose: true }).map((m) => ({ to: m.to, promotion: m.promotion }));
}

function go(ply) {
  if (game.line) pool.cancel(game.line.owner);
  game.line = null;
  game.retry = null;
  game.ply = Math.max(0, Math.min(game.data.moves.length, ply));
  if (game.tab !== 'moves') { game.tab = 'moves'; drawTab(); } else update();
}

function update() {
  const { data, line, retry, ply } = game;
  const m = ply ? data.moves[ply - 1] : null;
  const chess = current();
  const lastLine = line?.moves.at(-1);
  const evaluation = line ? line.eval : game.review.evals[ply];
  const view = { fen: chess.fen(), flipped: game.flipped };

  if (line?.moves.length) {
    view.last = [lastLine.slice(0, 2), lastLine.slice(2, 4)];
    if (!retry && line.eval?.best) view.arrow = line.eval.best;
  } else if (m && !retry) {
    view.last = [m.from, m.to];
    if (m.verdict !== 'forced') view.badge = { verdict: m.verdict, glyph: VERDICTS[m.verdict].glyph };
    if (showsBest(m)) view.arrow = m.best;
  } else if (m) view.last = [m.from, m.to];
  if (retry?.status === 'shown') view.arrow = retry.move.best;
  game.board.set(view);

  const bar = document.getElementById('evalbar');
  bar.classList.toggle('flipped', game.flipped);
  bar.classList.toggle('hidden-eval', retry?.status === 'asking');
  if (evaluation) {
    bar.firstChild.style.transform = `scaleX(${winChance(evaluation) / 100})`;
    bar.lastChild.textContent = retry?.status === 'asking' ? '' : formatEval(evaluation);
  }
  for (const c of ['w', 'b']) {
    let clock = '';
    for (let i = ply - 1; i >= 0 && !clock; i--) if (data.moves[i].color === c) clock = game.review.clocks?.[i] || '-';
    document.getElementById(`clock-${c}`).textContent = clock === '-' ? '' : clock.replace(/^0:/, '');
  }
  document.getElementById('panel').innerHTML = panelHtml(m, evaluation);
  document.getElementById('controls').innerHTML = controlsHtml();
  document.querySelector('#graph u').style.left = `${(ply / data.moves.length) * 100}%`;
  const strip = document.getElementById('strip');
  strip.querySelector('.on')?.classList.remove('on');
  const on = strip.querySelector(`[data-ply="${ply}"]`);
  if (on) {
    on.classList.add('on');
    strip.scrollLeft = on.offsetLeft - strip.clientWidth / 2 + on.offsetWidth / 2;
  } else strip.scrollLeft = 0;
}

function panelHtml(m, evaluation) {
  const { line, retry } = game;
  if (retry) {
    const { move, status, text } = retry;
    const count = retry.list.length > 1 ? `<small>${retry.at + 1} of ${retry.list.length}</small>` : '';
    const heads = { asking: 'Find a better move', checking: 'Checking…', wrong: 'Not quite', solved: 'That works', shown: `${move.bestSan} was best` };
    const notes = { asking: `You played ${move.san} here. Move a piece to try again.`, checking: 'The engine is looking at your move.', shown: sanLine(move.before, move.evalBefore.pv) };
    return `<h2>${esc(heads[status])} ${count}</h2><p>${esc(text || notes[status] || '')}</p>`;
  }
  if (line) {
    const chess = current();
    const over = finishedEval(chess);
    const start = game.ply ? game.data.moves[game.ply - 1].after : game.review.startFen;
    return `<h2>Trying a line</h2><p>${esc(sanLine(start, line.moves, 40))}</p>
      <p class="best">${over ? (over.over === 'd' ? 'Drawn position.' : 'Checkmate.') : line.eval ? `<b>${formatEval(line.eval)}</b> ${esc(sanLine(chess.fen(), line.eval.pv))}` : 'Thinking…'}</p>`;
  }
  if (!m) return '<h2>Starting position</h2><p>Step through with the arrows, or move any piece to test an idea.</p>';
  const v = VERDICTS[m.verdict];
  return `<h2><i class="badge v-${m.verdict}">${v.glyph}</i><span>${esc(m.san)} ${v.phrase}</span> <em>${formatEval(evaluation)}</em></h2><p>${esc(m.note)}</p>
    ${showsBest(m) ? `<button class="best" data-act="best"><span>Best move <b>${esc(m.bestSan)}</b> <em>${formatEval(m.evalBefore)}</em><small>${esc(sanLine(m.before, m.evalBefore.pv))}</small></span><u>Play it</u></button>` : ''}`;
}

function controlsHtml() {
  const { line, retry, ply, data } = game;
  if (retry) {
    const more = retry.at + 1 < retry.list.length;
    if (['solved', 'shown'].includes(retry.status)) return `<button data-act="done">Done</button>${more ? '<button class="main" data-act="retry-next">Next mistake</button>' : ''}`;
    return `<button data-act="done">Quit</button>${retry.status === 'wrong' ? '<button class="main" data-act="retry-again">Try again</button>' : ''}<button data-act="show">Show answer</button>`;
  }
  if (line) return '<button data-act="undo">Undo</button><button class="main" data-act="done">Back to the game</button>';
  const m = ply ? data.moves[ply - 1] : null;
  const step = (act, label, off, ic) => `<button data-act="${act}" aria-label="${label}" ${off ? 'disabled' : ''}>${icon(ICONS[ic])}</button>`;
  const end = ply === data.moves.length;
  return `${step('first', 'Start of game', !ply, 'first')}${step('prev', 'Previous move', !ply, 'prev')}${step('next', 'Next move', end, 'next')}
    ${step('last', 'End of game', end, 'last')}
    ${m && isRetry(m) ? '<button class="second" data-act="retry">Retry</button>' : `<button class="second" data-act="key" ${nextTurn() ? '' : 'disabled'}>Next key move</button>`}`;
}

// Every move that wasn't the engine's choice gets the better move, on the board and in the notes.
const showsBest = (m) => !m.isBest && m.verdict !== 'forced' && m.evalAfter.over !== m.color && Boolean(m.best);

const nextTurn = () => game.data.moves.find((m) => m.ply >= game.ply && TURNING.has(m.verdict));

// ---------- trying moves ----------

async function evaluateLine() {
  const mine = game;
  const line = game.line;
  const chess = current();
  const over = finishedEval(chess);
  line.eval = over;
  if (!over) {
    if (line.owner) pool.cancel(line.owner);
    const asked = { priority: 10 };
    line.owner = asked;
    const turn = chess.turn();
    const res = await pool.analyse({ fen: game.review.startFen, moves: ucisSoFar(), nodes: DEPTHS[state.depth].nodes, multipv: 1 }, asked).catch(() => null);
    if (game !== mine || game.line !== line || line.owner !== asked || !res) return null;
    line.eval = toEval(res, turn);
  }
  return line.eval;
}

async function playMove(uci) {
  if (game.retry) { tryAnswer(uci); return; }
  const next = game.data.moves[game.ply];
  if (!game.line && next?.uci === uci) { go(game.ply + 1); return; }
  game.line = { moves: [...(game.line?.moves || []), uci] };
  update();
  if (await evaluateLine()) update();
}

function startRetry(list, at = 0) {
  const move = list[at];
  game.tab = 'moves';
  game.line = null;
  game.ply = move.ply;
  game.retry = { list, at, move, status: 'asking' };
  if (document.getElementById('board')) update();
  else drawTab();
}

async function tryAnswer(uci) {
  const { retry } = game;
  const { move } = retry;
  game.line = { moves: [uci] };
  retry.text = '';
  if (uci === move.best) {
    game.line.eval = move.evalBefore;
    retry.status = 'solved';
    retry.text = `${move.bestSan} is the engine's choice too.`;
    update();
    return;
  }
  retry.status = 'checking';
  update();
  const value = await evaluateLine();
  if (!value || game?.retry !== retry || retry.status !== 'checking') return;
  const chance = move.color === 'w' ? winChance(value) : 100 - winChance(value);
  const san = sanLine(move.before, [uci], 1).replace(/^\d+\.+ /, '');
  if (move.winBefore - chance < 5) {
    retry.status = 'solved';
    retry.text = `${san} is good. The engine slightly prefers ${move.bestSan}.`;
  } else {
    retry.status = 'wrong';
    const reply = value.best ? sanLine(current().fen(), [value.best], 1).replace(/^\d+\.+ /, '') : '';
    retry.text = uci === move.uci ? `That's the move from the game. ${move.note}` : `${san} runs into ${reply || 'trouble'} (${formatEval(value)}).`;
  }
  update();
}

// ---------- dialogs ----------

const sheet = document.getElementById('sheet');

function openSheet(html) {
  sheet.innerHTML = `${html}<button class="quiet" data-act="close">Close</button>`;
  sheet.showModal();
}

function pasteSheet() {
  openSheet(`<h2>Paste a game</h2><form id="pgn-form"><label for="pgn">PGN text. On chess.com, open the game, tap Share, then copy the PGN.</label>
    <textarea id="pgn" rows="7" required spellcheck="false" autocapitalize="none"></textarea>
    ${navigator.clipboard?.readText ? '<button type="button" class="second" data-act="clipboard">Paste from clipboard</button>' : ''}
    <p class="error" id="pgn-error" role="alert"></p><button class="main">Review this game</button></form>`);
}

function settingsSheet() {
  openSheet(`<h2>Settings</h2><form id="settings-form"><label for="set-user">chess.com username</label>
    <input id="set-user" value="${esc(state.user)}" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false">
    <fieldset><legend>How hard the engine thinks</legend>${Object.entries(DEPTHS).map(([k, d]) => `<label class="radio"><input type="radio" name="depth" value="${k}" ${k === state.depth ? 'checked' : ''}><span><b>${d.label}</b><small>${d.hint}</small></span></label>`).join('')}</fieldset>
    <button class="main">Save</button></form>
    <p class="foot">Games and reviews stay on this phone. Postmortem is free software (GPL) and isn't connected with chess.com. <a href="ABOUT.txt" target="_blank">Credits and licences</a></p>`);
}

async function addPgn(text) {
  const parsed = parseGame(text.trim());
  if (!parsed.moves.length) throw new Error('empty');
  const h = parsed.headers;
  const hash = [...parsed.startFen + parsed.moves.join('') + (h.Date || '') + (h.White || '')].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 7);
  const clean = (v, other) => (v && !/^\?*$/.test(v) ? v : other);
  const rating = (v) => (Number(v) > 0 ? Number(v) : null);
  const g = {
    id: `pgn-${hash.toString(36)}`, url: '', pgn: text.trim(), time: Date.now(), speed: '', opening: '', reason: '',
    white: { name: clean(h.White, 'White'), rating: rating(h.WhiteElo) }, black: { name: clean(h.Black, 'Black'), rating: rating(h.BlackElo) },
    score: { '1-0': 'w', '0-1': 'b' }[h.Result] || 'd', finalFen: parsed.finalFen,
  };
  state.games.set(g.id, g);
  await putGames([g]).catch(() => {});
  return g.id;
}

// ---------- events ----------

const actions = {
  home: () => { location.hash = ''; },
  refresh, more: showMore, all: reviewAll, paste: pasteSheet, settings: settingsSheet,
  stop: () => { state.batch = null; render(); },
  close: () => sheet.close(),
  tip: () => { settings.set('tipSeen', true); render(); },
  flip: () => { game.flipped = !game.flipped; if (game.tab === 'summary') drawTab(); else drawMoves(); },
  first: () => go(0), prev: () => go(game.ply - 1), next: () => go(game.ply + 1), last: () => go(game.data.moves.length),
  key: () => { const m = nextTurn(); if (m) go(m.ply + 1); },
  best: () => {
    const m = game.data.moves[game.ply - 1];
    go(m.ply);
    playMove(m.best);
  },
  undo: async () => {
    game.line.moves.pop();
    if (!game.line.moves.length) { go(game.ply); return; }
    game.line = { moves: game.line.moves };
    update();
    if (await evaluateLine()) update();
  },
  done: () => { const r = game.retry; go(r ? r.move.ply + 1 : game.ply); },
  retry: () => startRetry([game.data.moves[game.ply - 1]]),
  'retry-all': () => startRetry(game.data.moves.filter((m) => m.color === mySide(game.g) && isRetry(m))),
  'retry-next': () => startRetry(game.retry.list, game.retry.at + 1),
  'retry-again': () => startRetry(game.retry.list, game.retry.at),
  show: () => { game.line = null; game.retry.status = 'shown'; game.retry.text = ''; update(); },
  again: () => { state.reviews.delete(game.id); openGame(game.id); },
  clipboard: async () => {
    try { document.getElementById('pgn').value = await navigator.clipboard.readText(); } catch { document.getElementById('pgn').focus(); }
  },
};

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act],[data-speed],[data-tab],[data-ply]');
  if (!b || b.disabled) return;
  if (b.dataset.act) actions[b.dataset.act]();
  else if (b.dataset.speed) { state.speed = b.dataset.speed; state.shown = PAGE; render(); }
  else if (b.dataset.tab) { if (game.retry || game.line) go(game.ply); game.tab = b.dataset.tab; drawTab(); scrollTo(0, 0); }
  else go(+b.dataset.ply);
});

// Tap or slide along the graph to jump to a move.
const seek = (e) => {
  const el = e.target.closest?.('#graph');
  if (!el || !game?.data || (e.type === 'pointermove' && !e.buttons)) return;
  const r = el.getBoundingClientRect();
  const ply = Math.round(((e.clientX - r.left) / r.width) * game.data.moves.length);
  if (game.tab === 'summary' && e.type !== 'click') return;
  if (ply !== game.ply || game.tab === 'summary') go(ply);
};
for (const type of ['click', 'pointerdown', 'pointermove']) document.addEventListener(type, seek);

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.target.id === 'login') setUser(document.getElementById('username').value);
  if (e.target.id === 'settings-form') {
    state.depth = new FormData(e.target).get('depth');
    settings.set('depth', state.depth);
    const name = document.getElementById('set-user').value;
    sheet.close();
    if (name.trim() !== state.user) setUser(name);
  }
  if (e.target.id === 'pgn-form') {
    try {
      const id = await addPgn(document.getElementById('pgn').value);
      sheet.close();
      location.hash = `g/${encodeURIComponent(id)}`;
    } catch {
      document.getElementById('pgn-error').textContent = "That doesn't read as a chess game. Copy the whole PGN and try again.";
    }
  }
});

async function setUser(name) {
  state.user = name.trim();
  settings.set('user', state.user);
  state.months = null;
  state.shown = PAGE;
  await refresh();
  // A first-time typo should leave the person on the form, not on an empty list.
  if (state.error && !sorted().length) {
    state.user = '';
    settings.set('user', '');
    render();
    const input = document.getElementById('username');
    if (input) input.value = name.trim();
  }
}

document.addEventListener('keydown', (e) => {
  if (game?.tab !== 'moves' || game.retry || sheet.open) return;
  if (e.key === 'ArrowLeft') go(game.ply - 1);
  if (e.key === 'ArrowRight') go(game.ply + 1);
});

document.addEventListener('visibilitychange', () => {
  holdScreen();
  if (!document.hidden && !game && Date.now() - (state.fetchedAt || 0) > 300000) refresh();
});

function route() {
  const id = location.hash.match(/^#g\/(.+)$/)?.[1];
  if (id) openGame(decodeURIComponent(id));
  else { closeGame(); scrollTo(0, state.scroll || 0); }
}
addEventListener('scroll', () => { if (!game) state.scroll = scrollY; }, { passive: true });
addEventListener('hashchange', route);

(async () => {
  try {
    const [games, reviews] = await Promise.all([allGames(), allReviews()]);
    games.forEach((g) => state.games.set(g.id, g));
    reviews.forEach((r) => state.reviews.set(r.id, r));
  } catch { /* private browsing: nothing is remembered, everything else works */ }
  navigator.storage?.persist?.().catch(() => {});
  route();
  refresh();
  if ('serviceWorker' in navigator) {
    // When a new version has been downloaded, switch to it straight away unless something is in progress.
    const updating = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (updating && !game && !state.jobs.size && !sheet.open) location.reload();
    });
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
