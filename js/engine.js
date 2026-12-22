// Runs Stockfish in Web Workers. Each worker is one single-threaded engine;
// the pool hands positions to whichever worker is free, highest priority first.

const ENGINE_URL = new URL('../vendor/stockfish-19-lite-single.js', import.meta.url).href;
const STALL_MS = 12000;

class Engine {
  constructor(onIdle) {
    this.onIdle = onIdle;
    this.task = null;
    this.failures = 0;
    this.start();
  }

  start() {
    this.ready = false;
    this.lastHeard = Date.now();
    this.worker = new Worker(ENGINE_URL);
    this.worker.onmessage = (e) => this.hear(String(e.data));
    this.worker.onerror = (e) => {
      e.preventDefault?.();
      this.restart();
    };
    this.worker.postMessage('uci');
  }

  // iOS can freeze or kill a worker while the app is in the background.
  restart() {
    this.worker.terminate();
    this.failures += 1;
    if (this.failures > 4) {
      const task = this.task;
      this.task = null;
      this.dead = true;
      task?.reject(new Error('The chess engine could not start on this device.'));
      this.onIdle();
      return;
    }
    setTimeout(() => this.start(), 250 * this.failures);
  }

  hear(text) {
    this.lastHeard = Date.now();
    for (const line of text.split('\n')) {
      if (line === 'uciok') {
        this.worker.postMessage('setoption name Hash value 32');
        this.worker.postMessage('isready');
      } else if (line === 'readyok' && !this.ready) {
        this.ready = true;
        if (this.task) this.send();
        else this.onIdle();
      } else if (line.startsWith('info ') && this.task) {
        const info = parseInfo(line);
        if (info) this.lines[info.multipv - 1] = info;
      } else if (line.startsWith('bestmove') && this.task) {
        const task = this.task;
        this.task = null;
        this.failures = 0;
        task.resolve({ best: line.split(' ')[1], lines: this.lines.filter(Boolean) });
        this.onIdle();
      }
    }
  }

  run(task) {
    this.task = task;
    this.send();
  }

  send() {
    const { fen, moves = [], nodes, multipv = 1 } = this.task;
    this.lines = [];
    this.lastHeard = Date.now();
    this.worker.postMessage(`setoption name MultiPV value ${multipv}`);
    this.worker.postMessage(`position fen ${fen}${moves.length ? ` moves ${moves.join(' ')}` : ''}`);
    this.worker.postMessage(`go nodes ${nodes} movetime 8000`);
  }

  checkStalled() {
    if (!this.dead && (this.task || !this.ready) && Date.now() - this.lastHeard > STALL_MS) this.restart();
  }
}

export function parseInfo(line) {
  if (/ (lower|upper)bound/.test(line)) return null;
  const m = line.match(/ depth (\d+).*? multipv (\d+) score (cp|mate) (-?\d+).* pv (.+)$/);
  if (!m) return null;
  return { depth: +m[1], multipv: +m[2], [m[3]]: +m[4], pv: m[5].trim().split(' ') };
}

export class EnginePool {
  constructor(size = defaultSize()) {
    this.size = size;
    this.engines = [];
    this.queue = [];
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) for (const e of this.engines) e.lastHeard = Date.now() - STALL_MS + 4000;
      });
      setInterval(() => {
        if (!document.hidden) for (const e of this.engines) e.checkStalled();
      }, 1000);
    }
  }

  // owner.priority is read each time a worker frees up, so a queued game can be moved ahead.
  analyse(position, owner = { priority: 0 }) {
    return new Promise((resolve, reject) => {
      this.queue.push({ ...position, owner, resolve, reject });
      this.pump();
    });
  }

  cancel(owner) {
    this.queue = this.queue.filter((t) => t.owner !== owner);
  }

  pump() {
    this.engines = this.engines.filter((e) => !e.dead);
    while (this.engines.length < Math.min(this.size, this.queue.length + this.engines.filter((e) => e.task).length)) {
      this.engines.push(new Engine(() => this.pump()));
    }
    for (const engine of this.engines) {
      if (!this.queue.length) return;
      if (!engine.ready || engine.task) continue;
      let pick = 0;
      this.queue.forEach((t, i) => {
        if (t.owner.priority > this.queue[pick].owner.priority) pick = i;
      });
      engine.run(this.queue.splice(pick, 1)[0]);
    }
  }
}

function defaultSize() {
  const cores = navigator.hardwareConcurrency || 2;
  const phone = Math.min(screen.width, screen.height) < 500;
  return phone ? 2 : Math.max(1, Math.min(4, cores - 1));
}
