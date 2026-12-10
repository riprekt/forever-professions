import assert from 'node:assert/strict';
import test from 'node:test';

const recipes = Array.from({ length: 101 }, (_, index) => ({
  itemId: index + 1,
  reagents: [],
}));
const catalogs = [{ recipes }];
const firstBatch = Array.from({ length: 100 }, (_, index) => index + 1);
const lastBatch = [101];
const originalTimestamp = '2026-12-09T09:00:00Z';
const newerTimestamp = '2026-12-09T10:00:00Z';
const oldestNewTimestamp = '2026-12-09T09:55:00Z';
let moduleInstance = 0;

function openMarket() {
  const url = new URL('../dist/market.mjs', import.meta.url);
  url.searchParams.set('test', ++moduleInstance);
  return import(url.href);
}

test('a recipe that applies an effect has a reagent cost and no auction output', async () => {
  const { getEconomics } = await openMarket();
  const quotes = new Map([
    [0, { market: 500, soldPerDay: 15 }],
    [1, { market: 20 }],
  ]);
  for (const itemId of [0, null]) {
    const result = getEconomics({ itemId, reagents: [{ id: 1, quantity: 2 }] }, quotes);
    assert.equal(result.cost, 40);
    assert.equal(result.salePrice, null);
    assert.equal(result.soldPerDay, null);
    assert.equal(result.profit, null);
    assert.equal(result.reason, 'non-item');
  }
});

function mockEnvironment(t) {
  const storage = new Map();
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
  });
  t.after(() => {
    if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor);
    else delete globalThis.localStorage;
  });

  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-09T12:00:00Z') });
  const replies = [];
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const reply = replies.shift();
    assert.ok(reply, 'Unexpected market request');
    const request = new URL(url);
    assert.equal(request.pathname, '/v1/houses/22/market');
    assert.equal(options.cache, 'no-cache');
    assert.deepEqual(request.searchParams.get('ids').split(',').map(Number), reply.ids);
    t.mock.timers.tick(2_000);
    if (reply.response instanceof Error) throw reply.response;
    return reply.response;
  });

  return { replies, fetch };
}

function marketBatch(ids, asOf, prices) {
  const rows = prices.map(([id, amount]) => ({
    item: { item_id: id },
    current: { min_unit: amount },
  }));
  return { ids, response: Response.json({ as_of: asOf, total: rows.length, rows }) };
}

function progressLog() {
  const updates = [];
  return {
    updates,
    onUpdate(snapshot, progress) {
      updates.push({ snapshot, ...progress });
    },
  };
}

async function seedSnapshot(getMarket, replies) {
  replies.push(
    marketBatch(firstBatch, originalTimestamp, [[1, 21], [2, 22]]),
    marketBatch(lastBatch, originalTimestamp, [[101, 121]]),
  );
  await getMarket(catalogs);
}

test('a fresh cached snapshot skips network requests and progressive updates', async t => {
  const { replies, fetch } = mockEnvironment(t);
  const firstModule = await openMarket();
  await seedSnapshot(firstModule.getMarket, replies);

  const { getMarket } = await openMarket();
  const { updates, onUpdate } = progressLog();
  const result = await getMarket(catalogs, { onUpdate });
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(updates.length, 0);
  assert.equal(result.cached, true);
  assert.equal(result.stale, false);
  assert.equal(result.quotes.get(101).lowest, 121);
});

test('one refresh deduplicates items across professions and reuses the snapshot in either order', async t => {
  const { replies, fetch } = mockEnvironment(t);
  const { getMarket } = await openMarket();
  const tailoring = { recipes, extraItemIds: [103] };
  const blacksmithing = {
    recipes: [{ itemId: 102, reagents: [{ id: 1 }] }],
    extraItemIds: [103, 104],
  };
  replies.push(
    marketBatch([1, 102, 103, 104, ...firstBatch.slice(1, 97)], newerTimestamp, [[1, 32], [102, 132], [104, 134]]),
    marketBatch([98, 99, 100, 101], newerTimestamp, [[101, 121]]),
  );
  await getMarket([blacksmithing, tailoring]);

  const { getMarket: readSavedMarket } = await openMarket();
  const saved = await readSavedMarket([tailoring, blacksmithing]);

  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(saved.cached, true);
  assert.equal(saved.quotes.get(1).lowest, 32);
  assert.equal(saved.quotes.get(101).lowest, 121);
  assert.equal(saved.quotes.get(102).lowest, 132);
  assert.equal(saved.quotes.get(104).lowest, 134);
});

test('old profession caches supply saved prices during the first shared refresh', async t => {
  const { replies } = mockEnvironment(t);
  const { getMarket } = await openMarket();
  const savedAt = Date.now();
  localStorage.setItem('forever-professions:v1:market:22', JSON.stringify({
    savedAt,
    value: { ids: '1,2', updatedAt: originalTimestamp, entries: [[1, { lowest: 11 }], [2, { lowest: 12 }]] },
  }));
  localStorage.setItem('forever-professions:v1:market:22:blacksmithing', JSON.stringify({
    savedAt: savedAt + 1_000,
    value: { ids: '1,3', updatedAt: newerTimestamp, entries: [[3, { lowest: 23 }]] },
  }));

  replies.push(marketBatch([1, 2, 3], newerTimestamp, [[1, 31], [2, 32], [3, 33]]));
  const { updates, onUpdate } = progressLog();
  await getMarket([{ recipes: [], extraItemIds: [1, 2, 3] }], { onUpdate });

  assert.equal(updates[0].completed, 0);
  assert.equal(updates[0].snapshot.stale, true);
  assert.equal(updates[0].snapshot.updatedAt, originalTimestamp);
  assert.deepEqual([...updates[0].snapshot.quotes], [[2, { lowest: 12 }], [3, { lowest: 23 }]]);
});

test('a forced refresh publishes cache, replaces each batch, and drops omitted quotes', async t => {
  const { replies, fetch } = mockEnvironment(t);
  const { getMarket } = await openMarket();
  await seedSnapshot(getMarket, replies);
  replies.push(
    marketBatch(firstBatch, newerTimestamp, [[1, 31]]),
    marketBatch(lastBatch, oldestNewTimestamp, [[101, 131]]),
  );

  const { updates, onUpdate } = progressLog();
  const refreshing = getMarket(catalogs, { force: true, onUpdate });
  assert.equal(updates.length, 1);
  assert.equal(fetch.mock.callCount(), 2);
  const result = await refreshing;

  assert.deepEqual(updates.map(({ completed, total }) => [completed, total]), [[0, 2], [1, 2], [2, 2]]);
  const [cached, first, final] = updates.map(({ snapshot }) => snapshot);
  assert.equal(cached.cached, true);
  assert.equal(cached.quotes.get(1).lowest, 21);
  assert.equal(cached.quotes.get(2).lowest, 22);
  assert.equal(first.cached, false);
  assert.equal(first.quotes.get(1).lowest, 31);
  assert.equal(first.quotes.has(2), false);
  assert.equal(first.quotes.get(101).lowest, 121);
  assert.equal(first.updatedAt, originalTimestamp);
  assert.equal(final.quotes.get(101).lowest, 131);
  assert.equal(final.updatedAt, oldestNewTimestamp);
  assert.equal(final.stale, false);
  assert.strictEqual(result, final);

  const { getMarket: readSavedMarket } = await openMarket();
  const saved = await readSavedMarket(catalogs);
  assert.deepEqual(saved.quotes, final.quotes);
  assert.equal(saved.updatedAt, oldestNewTimestamp);
  assert.equal(fetch.mock.callCount(), 4);
});

test('a failed refresh leaves emitted batches available and retains the previous complete cache', async t => {
  const { replies, fetch } = mockEnvironment(t);
  const { getMarket } = await openMarket();
  await seedSnapshot(getMarket, replies);
  t.mock.timers.tick(20 * 60_000);
  replies.push(
    marketBatch(firstBatch, newerTimestamp, [[1, 41]]),
    { ids: lastBatch, response: new Response(null, { status: 500 }) },
  );

  const { updates, onUpdate } = progressLog();
  await assert.rejects(getMarket(catalogs, { onUpdate }), /HTTP 500/);
  assert.deepEqual(updates.map(({ completed, total }) => [completed, total]), [[0, 2], [1, 2]]);
  const [cached, first] = updates.map(({ snapshot }) => snapshot);
  assert.equal(cached.stale, true);
  assert.equal(cached.quotes.get(1).lowest, 21);
  assert.equal(first.stale, true);
  assert.equal(first.updatedAt, originalTimestamp);
  assert.equal(first.quotes.get(1).lowest, 41);
  assert.equal(first.quotes.has(2), false);
  assert.equal(first.quotes.get(101).lowest, 121);

  const { getMarket: retryMarket } = await openMarket();
  const retry = progressLog();
  replies.push({ ids: firstBatch, response: new Response(null, { status: 500 }) });
  await assert.rejects(retryMarket(catalogs, { onUpdate: retry.onUpdate }), /HTTP 500/);
  assert.equal(retry.updates.length, 1);
  assert.deepEqual(retry.updates[0].snapshot.quotes, cached.quotes);
  assert.equal(fetch.mock.callCount(), 5);
});

test('a cold refresh publishes available prices as each batch succeeds', async t => {
  const { replies } = mockEnvironment(t);
  const { getMarket } = await openMarket();
  replies.push(
    marketBatch(firstBatch, newerTimestamp, [[1, 51]]),
    marketBatch(lastBatch, oldestNewTimestamp, [[101, 151]]),
  );

  const { updates, onUpdate } = progressLog();
  await getMarket(catalogs, { onUpdate });
  assert.deepEqual(updates.map(({ completed, total }) => [completed, total]), [[1, 2], [2, 2]]);
  assert.equal(updates[0].snapshot.quotes.has(101), false);
  assert.equal(updates[1].snapshot.quotes.get(101).lowest, 151);
});

test('a busy provider retries the same batch before continuing', async t => {
  const { replies, fetch } = mockEnvironment(t);
  const { getMarket } = await openMarket();
  replies.push(
    { ids: firstBatch, response: new Response(null, { status: 503, headers: { 'Retry-After': '0' } }) },
    marketBatch(firstBatch, newerTimestamp, [[1, 61]]),
    marketBatch(lastBatch, newerTimestamp, [[101, 161]]),
  );
  const { updates, onUpdate } = progressLog();
  const result = await getMarket(catalogs, { onUpdate });
  assert.equal(fetch.mock.callCount(), 3);
  assert.deepEqual(updates.map(update => update.completed), [1, 2]);
  assert.equal(result.quotes.get(1).lowest, 61);
});

test('a timed-out batch gets one more attempt', async t => {
  const { replies, fetch } = mockEnvironment(t);
  t.mock.method(globalThis, 'setTimeout', (callback, wait) => {
    t.mock.timers.tick(wait);
    queueMicrotask(callback);
  });
  const { getMarket } = await openMarket();
  replies.push(
    { ids: [1], response: new DOMException('Request timed out', 'TimeoutError') },
    marketBatch([1], newerTimestamp, [[1, 71]]),
  );
  const result = await getMarket([{ recipes: [{ itemId: 1, reagents: [] }] }]);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.quotes.get(1).lowest, 71);
});

test('changed item lists can show overlapping saved quotes while the provider stays busy', async t => {
  const { replies, fetch } = mockEnvironment(t);
  const original = await openMarket();
  await seedSnapshot(original.getMarket, replies);
  const { getMarket } = await openMarket();
  const changed = [{ itemId: 1, reagents: [{ id: 102 }] }];
  const { updates, onUpdate } = progressLog();
  for (let attempt = 0; attempt < 2; attempt++) {
    replies.push({ ids: [1, 102], response: new Response(null, { status: 503, headers: { 'Retry-After': '0' } }) });
  }
  await assert.rejects(getMarket([{ recipes: changed }], { onUpdate }), { status: 503 });
  assert.equal(fetch.mock.callCount(), 4);
  assert.equal(updates[0].completed, 0);
  assert.equal(updates[0].snapshot.stale, true);
  assert.equal(updates[0].snapshot.quotes.get(1).lowest, 21);
  assert.equal(updates[0].snapshot.quotes.has(2), false);
  assert.equal(updates[0].snapshot.quotes.has(102), false);
});
