// Games and reviews live in IndexedDB on the phone; small settings live in localStorage.
let opening;

function db() {
  opening ||= new Promise((resolve, reject) => {
    const req = indexedDB.open('postmortem', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('games', { keyPath: 'id' });
      req.result.createObjectStore('reviews', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function run(store, mode, work) {
  const conn = await db();
  return new Promise((resolve, reject) => {
    const tx = conn.transaction(store, mode);
    const req = work(tx.objectStore(store));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const allGames = () => run('games', 'readonly', (s) => s.getAll());
export const allReviews = () => run('reviews', 'readonly', (s) => s.getAll());
export const putReview = (review) => run('reviews', 'readwrite', (s) => s.put(review));
export const putGames = (games) => run('games', 'readwrite', (s) => {
  games.forEach((g) => s.put(g));
});

export const settings = {
  get(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(`pm.${key}`)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`pm.${key}`, JSON.stringify(value));
    } catch { /* storage full or blocked: the app still works for this visit */ }
  },
};
