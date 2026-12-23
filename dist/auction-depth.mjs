// https://auctionhouse.tk.gg/data/ publishes up to 60 price levels per item.
const HOUSE = 'eu-2-114';
const CACHE_KEY = `forever-professions:depth:v1:${HOUSE}`;
let current;
let queue = Promise.resolve();
let retryAt = 0;

const positive = value => Number.isSafeInteger(value) && value > 0;

// Umbral timestamps the hour in seconds. Auction House gives Blizzard's
// publication time within that hour in milliseconds.
function matchesHour(version, seconds) {
  return positive(version) && Math.floor(version / 3_600_000) === Math.floor(seconds / 3_600);
}

function validBook({ levels, more } = {}) {
  return Number.isSafeInteger(more) && more >= 0 && Array.isArray(levels) &&
    (levels.length > 0 || !more) && levels.every((row, i) =>
      Array.isArray(row) && positive(row[0]) && positive(row[1]) &&
      (!i || row[0] > levels[i - 1][0]));
}

function cacheFor(seconds) {
  if (current?.seconds === seconds) return current;
  const cache = { seconds, books: new Map(), retryAt: 0 };
  try {
    const saved = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (matchesHour(saved?.version, seconds) && Array.isArray(saved.books)) {
      cache.version = saved.version;
      for (const [id, book] of saved.books) {
        if (positive(id) && book && validBook(book)) cache.books.set(id, book);
      }
    }
  } catch {
    // Missing or disabled storage leaves us with the in-memory cache.
  }
  if (!current || seconds > current.seconds) current = cache;
  return cache;
}

function save(cache) {
  if (current !== cache || !cache.version) return;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ version: cache.version, books: [...cache.books] }));
  } catch {
    // Quota errors should not prevent the rest of the route from loading.
  }
}

export function readAuctionDepth(ids, snapshotSeconds) {
  const result = new Map();
  if (!positive(snapshotSeconds)) return result;
  const { books } = cacheFor(snapshotSeconds);
  for (const id of ids) if (books.has(id)) result.set(id, books.get(id));
  return result;
}

async function loadBook(cache, id) {
  if (cache.books.has(id)) return true;
  if (Date.now() < Math.max(retryAt, cache.retryAt)) return false;
  const version = cache.version ? `&v=${cache.version}` : '';
  const url = `https://auctionhouse.tk.gg/api/m/${HOUSE}/item/${id}?hours=1${version}`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) {
      const after = response.headers.get('Retry-After');
      const until = Number.isFinite(Number(after)) ? Date.now() + Number(after) * 1_000 : Date.parse(after);
      retryAt = Math.max(Date.now() + 60_000, until || 0);
      return false;
    }
    const { house, item, book, bookMore, bookT } = await response.json();
    if (house?.key !== HOUSE || !matchesHour(house.snapshot, cache.seconds) ||
        (cache.version && cache.version !== house.snapshot)) {
      // The feeds may cross an hour boundary at slightly different times.
      cache.retryAt = Date.now() + 60_000;
      return false;
    }
    cache.version = house.snapshot;
    if (item?.id === id && bookT === house.snapshot && validBook({ levels: book, more: bookMore })) {
      cache.books.set(id, { levels: book.map(([price, units]) => [price, units]), more: bookMore });
    }
    return true;
  } catch {
    retryAt = Date.now() + 60_000;
    return false;
  }
}

export async function getAuctionDepth(ids, snapshotSeconds, { onProgress, shouldContinue = () => true } = {}) {
  if (!positive(snapshotSeconds)) return new Map();
  const requested = [...new Set(ids)].filter(positive);
  const cache = cacheFor(snapshotSeconds);
  const books = readAuctionDepth(requested, snapshotSeconds);
  let processed = books.size;
  let pending = 0;
  function report() {
    if (pending) save(cache);
    pending = 0;
    if (shouldContinue()) onProgress?.(new Map(books), processed);
  }
  if (processed) report();
  for (const id of requested) {
    if (books.has(id)) continue;
    // Serialize across callers too, rechecking cache and cancellation when
    // this item reaches the front of the queue.
    const next = queue.then(() => shouldContinue() && loadBook(cache, id));
    queue = next.catch(() => {});
    if (!await next) break;
    if (cache.books.has(id)) books.set(id, cache.books.get(id));
    processed++;
    if (++pending === 5) report();
  }
  if (pending) report();
  return books;
}
