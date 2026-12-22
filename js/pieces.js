// Original piece set drawn for Postmortem: flat shapes on a shared slab base.
const BASE = '<path d="M25 91v-6q0-5 5-5h40q5 0 5 5v6z"/>';
const SHAPES = {
  p: '<path d="M35 80q9-10 9-27h12q0 17 9 27z"/><path d="M38 53q0-5 5-5h14q5 0 5 5z"/><circle cx="50" cy="35" r="14"/>',
  n: '<path d="M33 80c0-15 15-20 16-33-6 5-12 4-16 10-3 5-9 5-12 0-2-4 0-8 3-12 5-8 5-15 14-21l1-12 11 8c19 1 28 20 25 60z"/><path class="line" d="M54 27c10 5 14 20 12 41"/><circle class="dot" cx="41" cy="35" r="3"/>',
  b: '<path d="M36 80q7-7 7-18h14q0 11 7 18z"/><path d="M50 19c12 10 18 20 18 29 0 9-8 14-18 14s-18-5-18-14c0-9 6-19 18-29z"/><circle cx="50" cy="15" r="6"/><path class="line" d="M57 32L47 45"/>',
  r: '<path d="M34 80l4-33h24l4 33z"/><path d="M28 20h11v8h6v-8h10v8h6v-8h11v20l-8 8H36l-8-8z"/><path class="line" d="M38 58h24"/>',
  q: '<path d="M34 80L22 34l15 14 13-25 13 25 15-14-12 46z"/><circle cx="21" cy="31" r="6"/><circle cx="50" cy="19" r="6.500"/><circle cx="79" cy="31" r="6"/><path class="line" d="M34 68h32"/>',
  k: '<path d="M46 9h8v7h7v8h-7v10h-8V24h-7v-8h7z"/><path d="M35 80c-14-12-18-24-13-34 6-11 21-10 28 1 7-11 22-12 28-1 5 10 1 22-13 34z"/><path class="line" d="M50 50v18"/>',
};

export function pieceSvg(type, color) {
  return `<svg class="piece ${color}" viewBox="0 0 100 100" aria-hidden="true">${SHAPES[type]}${BASE}</svg>`;
}

export function miniBoard(fen, flipped = false) {
  const rows = fen.split(' ')[0].split('/').map((r) => r.replace(/\d/g, (d) => ' '.repeat(+d)));
  let cells = [...rows.join('')];
  if (flipped) cells.reverse();
  return `<div class="mini" aria-hidden="true">${cells
    .map((c) => `<i>${c === ' ' ? '' : pieceSvg(c.toLowerCase(), c === c.toLowerCase() ? 'b' : 'w')}</i>`)
    .join('')}</div>`;
}
