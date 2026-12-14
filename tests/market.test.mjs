import assert from 'node:assert/strict';
import test from 'node:test';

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

const now = Date.parse('2026-12-09T12:00:00Z');
const first = now / 1_000 - 3_600;
const newer = now / 1_000;
const house = { region: 'eu', house: 114, set: 'B', faction: 'horde' };
const paths = {
  items: '/api/forever/v1/items?region=eu&set=B&faction=horde',
  history: '/api/forever/v1/history?region=eu&house=114',
  houses: '/api/forever/v1/houses?region=eu',
};

function items(ts = first, rows = [[1, 21, 7], [2, 22, 0]]) {
  return { ...house, ts, fields: ['id', 'minp', 'sold_per_day'], rows };
}

function history(ts = first, prices = { 1: [100, 120] }, dates = ['2026-12-08', '2026-12-09']) {
  const days = dates.map(date => Date.parse(`${date}T00:00:00Z`) / 1_000);
  return {
    ...house, ts, res: '1d', fields: ['minp', 'mkt', 'med', 'qty'], days,
    items: Object.fromEntries(Object.entries(prices).map(([id, values]) => [
      id, values.map(value => value === null ? null : [50, value, 150, 25]),
    ])),
  };
}

function houses(updated = first) {
  return { region: 'eu', sets: [
    { set: 'A', houses: { horde: 113 }, updated: newer },
    { set: 'B', houses: { horde: 114 }, updated },
  ] };
}

function mockEnvironment(t) {
  const storage = new Map();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  });

  t.mock.timers.enable({ apis: ['Date'], now });
  const calls = [];
  const replies = { items: items(), history: history(), houses: houses() };
  t.mock.method(globalThis, 'fetch', async url => {
    const key = Object.keys(paths).find(name => url === `https://umbralmarket.com${paths[name]}`);
    calls.push(key);
    const data = await replies[key];
    if (data instanceof Error) throw data;
    return data instanceof Response ? data : Response.json(data);
  });
  return { calls, replies, storage };
}

test('the ledger and charts use the last five UTC days, with current buyouts and EU sales from the house scan', async t => {
  const { calls, replies } = mockEnvironment(t);
  const { getMarket, getEconomics } = await openMarket();
  const recipe = { itemId: 1, quantity: 1, reagents: [{ id: 2, quantity: 2 }, { id: 3, quantity: 1 }] };
  const unlisted = { itemId: 4, quantity: 1, reagents: [] };
  replies.items = items(first, [[1, 31, 7.25], [2, 4, 0], [3, 7, 1]]);
  replies.history = history(first, {
    1: [1_000, 100, null, 107, 125, 4_500],
    2: [1_000, 5, 0, '500', 11, 4_500],
    3: [1_000, -11, 0, null, null, 4_500],
    4: [1_000, null, null, 23, 19, 4_500],
  }, ['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-08', '2026-12-09', '2026-12-10']);

  const { history: daily, quotes, failed } = await getMarket();
  assert.deepEqual(calls, ['items', 'history']);
  assert.deepEqual(failed, []);
  assert.deepEqual(daily.items[1], [100, null, 107, 125]);
  const market = getEconomics(recipe, quotes);
  assert.equal(market.salePrice, 111);
  assert.equal(market.saleSource, 'market');
  assert.equal(market.soldPerDay, 7.25);
  assert.equal(market.cost, 23);
  assert.deepEqual(market.reagents.map(({ unitCost, source }) => [unitCost, source]), [[8, 'market'], [7, 'lowest']]);
  assert.equal(getEconomics(recipe, quotes, { basis: 'lowest' }).salePrice, 31);
  assert.equal(getEconomics(recipe, quotes, { basis: 'lowest' }).cost, 15);
  assert.equal(getEconomics(unlisted, quotes).salePrice, 21);
  assert.equal(getEconomics(unlisted, quotes, { basis: 'lowest' }).salePrice, null);
});

test('both requests start together, share in-flight work, and buyouts render before a slow history feed', async t => {
  const { calls, replies } = mockEnvironment(t);
  const { getMarket } = await openMarket();
  const slow = Promise.withResolvers();
  const progress = Promise.withResolvers();
  replies.history = slow.promise;
  const loading = getMarket({ onUpdate: progress.resolve });
  const concurrent = getMarket();
  assert.deepEqual(calls, ['items', 'history']);
  const initial = await progress.promise;
  assert.equal(initial.history, null);
  assert.deepEqual(initial.quotes.get(1), { lowest: 21, soldPerDay: 7 });
  slow.resolve(history());
  const final = await loading;
  assert.equal(final.quotes.get(1).market, 110);
  assert.deepEqual((await concurrent).quotes, final.quotes);
  assert.equal(initial.quotes.get(1).market, undefined);
});

test('five-day prices render while buyouts are pending and survive a timeout', async t => {
  const { calls, replies } = mockEnvironment(t);
  const { getMarket } = await openMarket();
  const slow = Promise.withResolvers();
  const progress = Promise.withResolvers();
  replies.items = slow.promise;
  const loading = getMarket({ onUpdate: progress.resolve });
  const initial = await progress.promise;
  assert.equal(initial.hasBuyouts, false);
  assert.deepEqual(initial.quotes.get(1), { market: 110 });
  slow.resolve(new DOMException('Timed out', 'TimeoutError'));
  assert.deepEqual((await loading).failed, ['items']);
  replies.items = items();
  const retry = await getMarket();
  assert.deepEqual(retry.failed, []);
  assert.equal(retry.quotes.get(1).lowest, 21);
  assert.deepEqual(calls, ['items', 'history', 'houses', 'items']);
});

test('fresh cache works across reloads and the five-day window rolls over at UTC midnight', async t => {
  const { calls, replies } = mockEnvironment(t);
  t.mock.timers.setTime(Date.parse('2026-12-09T23:56:00Z'));
  replies.history = history(first, { 1: [20, 100] }, ['2026-12-05', '2026-12-09']);
  const { getMarket } = await openMarket();
  assert.equal((await getMarket()).quotes.get(1).market, 60);

  t.mock.timers.setTime(Date.parse('2026-12-10T00:01:00Z'));
  const { getMarket: reload } = await openMarket();
  const saved = await reload({ onUpdate: () => assert.fail('Unexpected progress') });
  assert.equal(saved.cached, true);
  assert.equal(saved.quotes.get(1).market, 100);
  assert.equal(saved.quotes.get(1).lowest, 21);
  assert.deepEqual(calls, ['items', 'history']);
});

test('manual and periodic checks fetch only house metadata when the scan has not changed', async t => {
  const { calls } = mockEnvironment(t);
  const { getMarket, MARKET_TTL } = await openMarket();
  const initial = await getMarket();
  const updates = [];
  const refresh = getMarket({ force: true, onUpdate: data => updates.push(data) });
  assert.deepEqual(updates[0].quotes, initial.quotes);
  assert.equal((await refresh).cached, true);
  t.mock.timers.tick(MARKET_TTL);
  assert.equal((await getMarket()).cached, true);
  assert.equal((await getMarket()).cached, true);
  assert.deepEqual(calls, ['items', 'history', 'houses', 'houses']);
});

test('a new scan replaces both feeds and drops missing quotes even within the previous cache lifetime', async t => {
  const { calls, replies } = mockEnvironment(t);
  const { getMarket } = await openMarket();
  await getMarket();
  replies.houses = houses(newer);
  replies.items = items(newer, [[1, 50, 9.5]]);
  replies.history = history(newer, { 1: [100, 200] });
  const latest = await getMarket({ force: true });
  assert.equal(latest.cached, false);
  assert.equal(latest.updatedAt, new Date(now).toISOString());
  assert.deepEqual([...latest.quotes], [[1, { lowest: 50, soldPerDay: 9.5, market: 150 }]]);
  const market = await openMarket();
  assert.deepEqual((await market.getMarket()).quotes, latest.quotes);
  assert.deepEqual(calls, ['items', 'history', 'houses', 'items', 'history']);
});

test('a broken history refresh keeps usable daily prices and retries only the lagging feed', async t => {
  const { calls, replies } = mockEnvironment(t);
  const { getMarket } = await openMarket();
  await getMarket();
  replies.houses = houses(newer);
  replies.items = items(newer, [[1, 41, 5]]);
  replies.history = { ...history(newer), items: {} };
  const partial = await getMarket({ force: true });
  assert.deepEqual(partial.failed, ['history']);
  assert.deepEqual(partial.quotes.get(1), { lowest: 41, soldPerDay: 5, market: 110 });
  replies.history = history(newer, { 1: [120, 140] });
  const market = await openMarket();
  const retry = await market.getMarket();
  assert.deepEqual(retry.failed, []);
  assert.equal(retry.quotes.get(1).market, 130);
  assert.deepEqual(calls.slice(5), ['houses', 'history']);
});

test('a cold start detects two different snapshot times and catches up without refetching current prices', async t => {
  const { replies, calls } = mockEnvironment(t);
  replies.items = items(newer);
  const { getMarket } = await openMarket();
  assert.deepEqual((await getMarket()).failed, ['history']);
  replies.history = history(newer);
  assert.deepEqual((await getMarket()).failed, []);
  assert.deepEqual(calls, ['items', 'history', 'houses', 'history']);
});

test('a failed price check leaves the last snapshot usable, but expires it after a day', async t => {
  const { replies } = mockEnvironment(t);
  const { getMarket } = await openMarket();
  const original = await getMarket();
  replies.houses = new Response(null, { status: 503 });
  const updates = [];
  await assert.rejects(getMarket({ force: true, onUpdate: data => updates.push(data) }), /503/);
  assert.deepEqual(updates[0].quotes, original.quotes);
  t.mock.timers.tick(24 * 60 * 60_000);
  replies.items = replies.history = new Error('Offline');
  await assert.rejects(getMarket({ onUpdate: () => assert.fail('Expired data') }), /unavailable/);
});

test('Retry-After prevents repeated history requests while current buyouts remain available', async t => {
  const { replies, calls } = mockEnvironment(t);
  const { getMarket } = await openMarket();
  replies.history = new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
  const partial = await getMarket();
  assert.deepEqual(partial.failed, ['history']);
  assert.equal(partial.quotes.get(1).lowest, 21);
  replies.history = history();
  assert.equal((await getMarket({ force: true })).history, null);
  t.mock.timers.tick(60_000);
  assert.equal((await getMarket()).quotes.get(1).market, 110);
  assert.equal(calls.filter(name => name === 'history').length, 2);
});

test('blocked browser storage still allows in-memory reuse', async t => {
  const { calls } = mockEnvironment(t);
  localStorage.getItem = () => { throw new Error('blocked'); };
  localStorage.setItem = () => { throw new Error('blocked'); };
  const { getMarket } = await openMarket();
  await getMarket();
  const cached = await getMarket();
  assert.equal(cached.cached, true);
  assert.equal(cached.quotes.get(1).soldPerDay, 7);
  assert.deepEqual(calls, ['items', 'history']);
});
