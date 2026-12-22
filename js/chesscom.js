// Reads finished games from chess.com's free public data API. No login or key is involved.
const API = 'https://api.chess.com/pub/player/';
const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

async function getJson(url) {
  let res;
  try {
    res = await fetch(url, { cache: 'no-cache' });
  } catch {
    // A refusal from chess.com also lands here, because the browser hides it from the page.
    throw new Error(navigator.onLine
      ? "chess.com didn't answer. It may be limiting requests, so wait a few minutes, or paste a game instead."
      : "You're offline. Games you already have still open.");
  }
  if (res.status === 404) throw new Error('No chess.com player with that username.');
  if (res.status === 429 || res.status === 403) throw new Error('chess.com is asking us to slow down. Try again in a minute.');
  if (!res.ok) throw new Error(`chess.com answered with an error (${res.status}). Try again later.`);
  return res.json();
}

// Month addresses, newest first.
export async function fetchMonths(username) {
  const { archives } = await getJson(`${API}${encodeURIComponent(username.toLowerCase())}/games/archives`);
  return (archives || []).reverse();
}

export async function fetchMonth(url) {
  const { games } = await getJson(url.replace(/^http:/, 'https:'));
  return (games || []).filter((g) => g.rules === 'chess' && g.pgn).map(toGame).reverse();
}

export function toGame(g) {
  const player = (p) => ({ name: p.username, rating: p.rating ?? null });
  const score = g.white.result === 'win' ? 'w' : g.black.result === 'win' ? 'b' : 'd';
  const reason = score === 'w' ? g.black.result : g.white.result;
  return {
    id: (g.uuid || g.url.split('/').pop()).toString(),
    url: g.url,
    pgn: g.pgn,
    white: player(g.white),
    black: player(g.black),
    score,
    reason: DRAWS.has(reason) ? 'drawn' : reason,
    time: g.end_time * 1000,
    speed: g.time_class,
    finalFen: g.fen,
    opening: openingFromPgn(g.pgn),
  };
}

function openingFromPgn(pgn) {
  const slug = pgn.match(/\[ECOUrl "[^"]*\/openings\/([^"]+)"\]/)?.[1];
  if (!slug) return '';
  return slug.split(/-\d+\.|\.\.\./)[0].replace(/-/g, ' ').trim();
}
