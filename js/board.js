// The big board: animated pieces, highlights, one arrow, a verdict badge, and tap or drag to move.
import { pieceSvg } from './pieces.js';

const FILES = 'abcdefgh';

export class Board {
  constructor(el, { onMove, legal }) {
    this.el = el;
    this.onMove = onMove;
    this.legal = legal; // (square) => [{ to, promotion }]
    this.flipped = false;
    this.pieces = new Map();
    el.classList.add('board');
    el.innerHTML = '<div class="marks"></div><div class="coords"></div><div class="men"></div><svg class="arrow" viewBox="0 0 8 8" aria-hidden="true"></svg><div class="over"></div>';
    [this.marks, this.coords, this.men, this.arrows, this.over] = el.children;
    el.addEventListener('pointerdown', (e) => this.down(e));
    el.addEventListener('pointermove', (e) => this.drag(e));
    el.addEventListener('pointerup', (e) => this.up(e));
    el.addEventListener('pointercancel', () => this.drop());
    this.drawCoords();
  }

  xy(square) {
    const x = FILES.indexOf(square[0]);
    const y = 8 - square[1];
    return this.flipped ? [7 - x, 7 - y] : [x, y];
  }

  put(el, square) {
    const [x, y] = this.xy(square);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  squareAt(e) {
    const r = this.el.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * 8);
    const y = Math.floor(((e.clientY - r.top) / r.height) * 8);
    if (x < 0 || y < 0 || x > 7 || y > 7) return null;
    return this.flipped ? FILES[7 - x] + (y + 1) : FILES[x] + (8 - y);
  }

  drawCoords() {
    this.coords.innerHTML = [...FILES].map((f, i) => {
      const file = this.flipped ? FILES[7 - i] : f;
      const rank = this.flipped ? i + 1 : 8 - i;
      return `<span class="f" style="left:${i * 12.5}%">${file}</span><span class="r" style="top:${i * 12.5}%">${rank}</span>`;
    }).join('');
  }

  set(view) {
    const { fen, flipped = false } = view;
    if (flipped !== this.flipped) {
      this.flipped = flipped;
      this.drawCoords();
    }
    this.view = view;
    this.selected = null;
    this.over.innerHTML = '';

    const next = new Map();
    fen.split(' ')[0].split('/').forEach((row, y) => {
      let x = 0;
      for (const c of row) {
        if (+c) x += +c;
        else next.set(FILES[x++] + (8 - y), c);
      }
    });
    const spare = [];
    const kept = new Map();
    for (const [square, man] of this.pieces) {
      if (next.get(square) === man.type) kept.set(square, man);
      else spare.push(man);
    }
    for (const [square, type] of next) {
      if (kept.has(square)) continue;
      const i = spare.findIndex((m) => m.type === type);
      if (i >= 0) kept.set(square, spare.splice(i, 1)[0]);
      else {
        const el = document.createElement('div');
        el.className = 'man';
        el.innerHTML = pieceSvg(type.toLowerCase(), type === type.toLowerCase() ? 'b' : 'w');
        this.men.append(el);
        kept.set(square, { type, el });
      }
    }
    spare.forEach((m) => m.el.remove());
    this.pieces = kept;
    for (const [square, man] of kept) this.put(man.el, square);
    this.draw();
  }

  draw() {
    const { last, badge, arrow } = this.view;
    const marks = [];
    const mark = (square, cls) => {
      const [x, y] = this.xy(square);
      marks.push(`<i class="${cls}" style="left:${x * 12.5}%;top:${y * 12.5}%"></i>`);
    };
    const tint = badge ? `v-${badge.verdict}` : '';
    last?.forEach((s) => mark(s, `last ${tint}`));
    if (this.selected) {
      mark(this.selected, 'picked');
      for (const m of this.legal(this.selected)) mark(m.to, this.pieces.has(m.to) ? 'take' : 'step');
    }
    this.marks.innerHTML = marks.join('');

    this.over.innerHTML = '';
    if (badge) {
      const [x, y] = this.xy(last[1]);
      const b = document.createElement('b');
      b.className = `badge v-${badge.verdict}`;
      b.textContent = badge.glyph;
      b.style.left = `${Math.min(x + 1, 7.72) * 12.5}%`;
      b.style.top = `${Math.max(y, 0.28) * 12.5}%`;
      this.over.append(b);
    }
    this.arrows.innerHTML = arrow ? this.arrowPath(arrow) : '';
  }

  arrowPath(uci) {
    const [x1, y1] = this.xy(uci.slice(0, 2)).map((v) => v + 0.5);
    const [x2, y2] = this.xy(uci.slice(2, 4)).map((v) => v + 0.5);
    const len = Math.hypot(x2 - x1, y2 - y1);
    const [ux, uy] = [(x2 - x1) / len, (y2 - y1) / len];
    const at = (along, side) => `${(x1 + ux * along - uy * side).toFixed(3)},${(y1 + uy * along + ux * side).toFixed(3)}`;
    const neck = len - 0.42;
    return `<polygon points="${[at(0.3, -0.09), at(neck, -0.09), at(neck, -0.26), at(len - 0.02, 0), at(neck, 0.26), at(neck, 0.09), at(0.3, 0.09)].join(' ')}"/>`;
  }

  // ---------- input ----------

  down(e) {
    if (e.target.closest('.promo')) return;
    const square = this.squareAt(e);
    if (!square) return;
    if (this.selected && this.legal(this.selected).some((m) => m.to === square)) {
      this.attempt(this.selected, square);
      return;
    }
    if (!this.legal(square).length) {
      this.selected = null;
      this.draw();
      return;
    }
    this.selected = square;
    this.draw();
    this.el.setPointerCapture(e.pointerId);
    this.held = { square, man: this.pieces.get(square), x: e.clientX, y: e.clientY, moving: false };
  }

  drag(e) {
    const h = this.held;
    if (!h) return;
    if (!h.moving && Math.hypot(e.clientX - h.x, e.clientY - h.y) < 6) return;
    h.moving = true;
    h.man.el.classList.add('held');
    const r = this.el.getBoundingClientRect();
    const size = r.width / 8;
    h.man.el.style.transform = `translate(${e.clientX - r.left - size / 2}px, ${e.clientY - r.top - size * 0.75}px) scale(1.25)`;
  }

  up(e) {
    const h = this.held;
    if (!h) return;
    const target = this.squareAt(e);
    this.drop();
    if (h.moving && target && this.legal(h.square).some((m) => m.to === target)) this.attempt(h.square, target);
  }

  drop() {
    if (!this.held) return;
    this.held.man.el.classList.remove('held');
    this.put(this.held.man.el, this.held.square);
    this.held = null;
  }

  attempt(from, to) {
    const options = this.legal(from).filter((m) => m.to === to);
    this.selected = null;
    if (!options[0].promotion) {
      this.onMove(from + to);
      return;
    }
    const color = to[1] === '8' ? 'w' : 'b';
    const box = document.createElement('div');
    box.className = 'promo';
    box.innerHTML = ['q', 'r', 'b', 'n'].map((p) => `<button data-p="${p}" aria-label="Promote to ${{ q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[p]}">${pieceSvg(p, color)}</button>`).join('');
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) this.onMove(from + to + b.dataset.p);
    });
    this.over.replaceChildren(box);
  }
}
