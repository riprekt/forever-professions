import assert from 'node:assert/strict';
import test from 'node:test';

const hour = 1_798_027_200;
const snapshot = hour * 1_000 + 878_000;
let instance = 0;
const openDepth = () => import(`../dist/auction-depth.mjs?test=${++instance}`);
const response = (id, patch = {}) => Response.json({
  house: { key: 'eu-2-114', snapshot }, item: { id }, bookT: snapshot,
  book: [[56, 1, 1], [487, 46, 3], [488, 773, 22]], bookMore: 28, ...patch,
});

function setup(t, respond = id => response(id)) {
  const saved = new Map();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: key => saved.get(key) ?? null,
      setItem: (key, value) => saved.set(key, value),
    },
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    return respond(Number(new URL(url).pathname.split('/').at(-1)));
  });
  return { calls, saved };
}

test('uses the exact publication time after the first lookup and caches only this hour’s price levels', async t => {
  const { calls } = setup(t, id => response(id, id === 10543 ? { book: [], bookMore: 0 } : {}));
  const { getAuctionDepth, readAuctionDepth } = await openDepth();
  const books = await getAuctionDepth([14047, 10543, 14047, null, 0, '42'], hour);
  assert.deepEqual(calls, [
    'https://auctionhouse.tk.gg/api/m/eu-2-114/item/14047?hours=1',
    `https://auctionhouse.tk.gg/api/m/eu-2-114/item/10543?hours=1&v=${snapshot}`,
  ]);
  assert.deepEqual(books.get(14047), { levels: [[56, 1], [487, 46], [488, 773]], more: 28 });
  assert.deepEqual(books.get(10543), { levels: [], more: 0 });
  assert.deepEqual(readAuctionDepth([10543], hour), new Map([[10543, books.get(10543)]]));
  const reopened = await openDepth();
  assert.deepEqual(await reopened.getAuctionDepth([14047, 10543], hour), books);
  assert.equal(calls.length, 2);
  assert.equal(reopened.readAuctionDepth([14047], hour + 3_600).size, 0);
});

test('a different market or snapshot stops a batch instead of mixing hours', async t => {
  const { calls } = setup(t, id => response(id, id === 2
    ? { house: { key: 'us-2-114', snapshot } }
    : { house: { key: 'eu-2-114', snapshot: snapshot - 3_600_000 }, bookT: snapshot - 3_600_000 }));
  for (const id of [1, 2]) {
    const { getAuctionDepth } = await openDepth();
    assert.equal((await getAuctionDepth([id, 3, 4], hour)).size, 0);
  }
  assert.equal(calls.length, 2);
});

test('invalid cache data is ignored and unavailable storage still permits in-memory reuse', async t => {
  const { calls, saved } = setup(t);
  const first = await openDepth();
  await first.getAuctionDepth([1], hour);
  const [key] = saved.keys();
  saved.set(key, JSON.stringify({ version: snapshot, books: [[1, { levels: [[500, -3]], more: 0 }]] }));
  const next = await openDepth();
  assert.equal(next.readAuctionDepth([1], hour).size, 0);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, get() { throw new Error('Storage disabled'); },
  });
  const privateTab = await openDepth();
  const books = await privateTab.getAuctionDepth([1], hour);
  assert.equal(books.get(1).levels[0][0], 56);
  assert.deepEqual(await privateTab.getAuctionDepth([1], hour), books);
  assert.equal(calls.length, 2);
});

test('malformed, stale and mismatched books never become usable tiers', async t => {
  const patches = [
    { item: { id: 700 } }, { bookT: snapshot - 3_600_000 }, { book: null },
    { book: [[0, 1]] }, { book: [[1, -3]] }, { book: [[1, 2.5]] },
    { book: [[2, 1], [1, 3]] }, { book: [[1, 1], [1, 1]] }, { bookMore: -1 },
  ];
  setup(t, id => response(id, patches[id - 1]));
  const { getAuctionDepth } = await openDepth();
  const ids = patches.map((_, i) => i + 1);
  assert.deepEqual([...(await getAuctionDepth([...ids, 100], hour)).keys()], [100]);
});

test('overlapping callers share a sequential queue and cancellation leaves completed books cached', async t => {
  let busy = 0;
  let peak = 0;
  const { calls } = setup(t, async id => {
    peak = Math.max(peak, ++busy);
    await Promise.resolve();
    busy--;
    return response(id);
  });
  const { getAuctionDepth } = await openDepth();
  await Promise.all([getAuctionDepth([1, 2], hour), getAuctionDepth([1, 3], hour)]);
  assert.equal(peak, 1);
  assert.equal(calls.length, 3);
  const progress = [];
  let active = true;
  const result = await getAuctionDepth([1, 4, 5, 6, 7, 8, 9], hour, {
    onProgress(books, count) {
      progress.push([books, count]);
      if (count === 6) active = false;
    },
    shouldContinue: () => active,
  });
  assert.deepEqual(progress.map(([books, count]) => [books.size, count]), [[1, 1], [6, 6]]);
  assert.equal(result.size, 6);
  assert.equal((await openDepth()).readAuctionDepth([8, 9], hour).size, 1);
  assert.equal(calls.length, 8);
});

test('network failures and rate limits preserve partial results and pause further requests', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: snapshot });
  const { calls } = setup(t, id => {
    if (id === 2) throw new Error('offline');
    if (id === 3) return new Response(null, { status: 429, headers: { 'Retry-After': '120' } });
    return response(id);
  });
  const { getAuctionDepth } = await openDepth();
  assert.deepEqual([...(await getAuctionDepth([1, 2, 3], hour)).keys()], [1]);
  assert.equal(calls.length, 2);
  t.mock.timers.tick(60_000);
  await getAuctionDepth([3, 4], hour);
  t.mock.timers.tick(65_000);
  assert.equal((await getAuctionDepth([4], hour)).size, 0);
  assert.equal(calls.length, 3);
  t.mock.timers.tick(55_000);
  assert.equal((await getAuctionDepth([4], hour)).size, 1);
});
