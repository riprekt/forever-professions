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
  const historyReplies = [];
  const fetch = t.mock.fn(async (request, options) => {
    const reply = replies.shift();
    assert.ok(reply, 'Unexpected market request');
    assert.equal(request.origin, 'https://forever-ah.com');
    assert.equal(request.pathname, '/v1/houses/22/market');
    assert.equal(options.cache, 'no-cache');
    assert.deepEqual(request.searchParams.get('ids').split(',').map(Number), reply.ids);
    t.mock.timers.tick(2_000);
    if (reply.response instanceof Error) throw reply.response;
    return reply.response;
  });
  const fetchHistory = t.mock.fn(async () => historyReplies.shift() ?? historySnapshot());
  t.mock.method(globalThis, 'fetch', (url, options) => {
    const request = new URL(url);
    if (request.origin !== 'https://umbralmarket.com') return fetch(request, options);
    assert.equal(request.pathname, '/api/forever/v1/history');
    assert.equal(request.searchParams.get('region'), 'eu');
    assert.equal(request.searchParams.get('house'), '114');
    return fetchHistory();
  });

  return { replies, historyReplies, fetch, fetchHistory };
}

function marketBatch(ids, asOf, prices) {
  const rows = prices.map(([id, amount, market, soldPerDay]) => ({
    item: { item_id: id },
    current: { min_unit: amount },
    stats: { market_value: market, sold_per_day: soldPerDay },
  }));
  return { ids, response: Response.json({ as_of: asOf, total: rows.length, rows }) };
}

function historySnapshot(dates = ['2026-12-09'], prices = {}) {
  const days = dates.map(date => Date.parse(`${date}T00:00:00Z`) / 1_000);
  const items = Object.fromEntries(Object.entries(prices).map(([id, values]) => [
    id,
    values.map(value => value === null ? null : [50, 150, 25, value]),
  ]));
  return Response.json({
    region: 'eu', house: 114, faction: 'horde', res: '1d', ts: Date.now() / 1_000,
    days, fields: ['minp', 'med', 'qty', 'mkt'], items,
  });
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

test('market pricing averages the last five UTC days of valid history for outputs and materials', async t => {
  const { replies, historyReplies, fetchHistory } = mockEnvironment(t);
  const { getMarket, getEconomics, getMarketHistory } = await openMarket();
  const recipe = { itemId: 1, quantity: 1, reagents: [{ id: 2, quantity: 2 }, { id: 3, quantity: 1 }] };
  const unlisted = { itemId: 4, quantity: 1, reagents: [] };
  replies.push(marketBatch([1, 2, 3, 4], newerTimestamp, [[1, 31, 900, 7], [2, 4, 800], [3, 7, 700]]));
  historyReplies.push(historySnapshot([
    '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-08', '2026-12-09', '2026-12-10',
  ], {
    1: [1_000, 100, null, 107, 125, 4_500],
    2: [1_000, 5, 0, '500', 11, 4_500],
    3: [1_000, -11, 0, null, null, 4_500],
    4: [1_000, null, null, 23, 19, 4_500],
  }));

  const [history, { quotes }] = await Promise.all([
    getMarketHistory(),
    getMarket([{ recipes: [recipe, unlisted] }]),
  ]);
  assert.equal(fetchHistory.mock.callCount(), 1);
  assert.deepEqual(history.items[1], [100, null, 107, 125]);
  const market = getEconomics(recipe, quotes);
  assert.equal(market.salePrice, 111);
  assert.equal(market.saleSource, 'market');
  assert.equal(market.soldPerDay, 7);
  assert.equal(market.cost, 23);
  assert.deepEqual(market.reagents.map(({ unitCost, source }) => [unitCost, source]), [[8, 'market'], [7, 'lowest']]);
  assert.equal(getEconomics(recipe, quotes, { basis: 'lowest' }).salePrice, 31);
  assert.equal(getEconomics(recipe, quotes, { basis: 'lowest' }).cost, 15);
  assert.equal(getEconomics(unlisted, quotes).salePrice, 21);
  assert.equal(getEconomics(unlisted, quotes, { basis: 'lowest' }).salePrice, null);
});

test('saved history rolls over at UTC midnight and is refreshed at most once per hour', async t => {
  const { replies, historyReplies, fetch, fetchHistory } = mockEnvironment(t);
  t.mock.timers.setTime(Date.parse('2026-12-09T23:56:00Z'));
  const smallCatalog = [{ recipes: [], extraItemIds: [1] }];
  const { getMarket } = await openMarket();
  replies.push(marketBatch([1], newerTimestamp, [[1, 31]]));
  historyReplies.push(historySnapshot(['2026-12-05', '2026-12-09'], { 1: [20, 100] }));
  const initial = await getMarket(smallCatalog);
  assert.equal(initial.quotes.get(1).market, 60);

  t.mock.timers.setTime(Date.parse('2026-12-10T00:01:00Z'));
  const { getMarket: readSavedMarket } = await openMarket();
  const saved = await readSavedMarket(smallCatalog);
  assert.equal(saved.cached, true);
  assert.equal(saved.quotes.get(1).market, 100);
  assert.equal(fetch.mock.callCount(), 1);

  replies.push(marketBatch([1], newerTimestamp, [[1, 45]]));
  const forced = await readSavedMarket(smallCatalog, { force: true });
  assert.equal(forced.quotes.get(1).lowest, 45);
  assert.equal(forced.quotes.get(1).market, 100);
  assert.equal(fetchHistory.mock.callCount(), 1);

  t.mock.timers.tick(60 * 60_000);
  replies.push(marketBatch([1], newerTimestamp, [[1, 51]]));
  historyReplies.push(historySnapshot(['2026-12-09', '2026-12-10'], { 1: [100, 140] }));
  const refreshed = await readSavedMarket(smallCatalog);
  assert.equal(refreshed.quotes.get(1).market, 120);
  assert.equal(fetchHistory.mock.callCount(), 2);
});

test('an unavailable history feed leaves lowest buyouts usable and does not retry on a forced market refresh', async t => {
  const { replies, historyReplies, fetchHistory } = mockEnvironment(t);
  const { getMarket, getEconomics } = await openMarket();
  const recipe = { itemId: 1, quantity: 1, reagents: [] };
  const smallCatalog = [{ recipes: [recipe] }];
  historyReplies.push(new Response(null, { status: 503 }));
  replies.push(marketBatch([1], newerTimestamp, [[1, 31, 900, 7]]));
  const first = getEconomics(recipe, (await getMarket(smallCatalog)).quotes);
  assert.equal(first.saleSource, 'lowest');
  assert.equal(first.salePrice, 31);
  assert.equal(first.soldPerDay, 7);

  replies.push(marketBatch([1], newerTimestamp, [[1, 45, 800, 9]]));
  const forced = getEconomics(recipe, (await getMarket(smallCatalog, { force: true })).quotes);
  assert.equal(forced.saleSource, 'lowest');
  assert.equal(forced.salePrice, 45);
  assert.equal(fetchHistory.mock.callCount(), 1);
});

test('a fresh cached snapshot skips network requests and progressive updates', async t => {
  const { replies, fetch, fetchHistory } = mockEnvironment(t);
  const firstModule = await openMarket();
  await seedSnapshot(firstModule.getMarket, replies);

  const { getMarket } = await openMarket();
  const { updates, onUpdate } = progressLog();
  const result = await getMarket(catalogs, { onUpdate });
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(fetchHistory.mock.callCount(), 1);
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
    value: { ids: '1,2', updatedAt: originalTimestamp, entries: [[1, { lowest: 11 }], [2, { lowest: 12, market: 102 }]] },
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
  assert.deepEqual([...updates[0].snapshot.quotes].map(([id, quote]) => [id, quote.lowest]), [[2, 12], [3, 23]]);
  assert.equal(updates[0].snapshot.quotes.get(2).market ?? null, null);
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
