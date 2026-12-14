import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeHistory, normalizeItems } from '../dist/market.mjs';

const today = Date.parse('2026-12-14T00:00:00Z') / 1_000;
const day = 86_400;
const house = { region: 'eu', house: 114, set: 'B', faction: 'horde', ts: today + 3_600 };
const items = {
  ...house, fields: ['minp', 'bkey', 'id', 'sold_per_day'],
  rows: [[1005, '12718', 727, 31.408]],
};
const history = {
  ...house, res: '1d', fields: ['qty', 'med', 'mkt', 'minp'],
  days: [today], items: { 727: [[13, 495, 325, 300]] },
};

test.beforeEach(t => {
  t.mock.timers.enable({ apis: ['Date'], now: (today + 7_200) * 1_000 });
});

test('item variants share one sales estimate and use the lowest positive buyout', () => {
  const result = normalizeItems({ ...items, rows: [
    ...items.rows,
    [300, '12720', 727, 31.408],
    [5094, '12721', 727, 31.408],
    [0, '12722', 727, 31.408],
    [100, '', 728, 0],
    [250, '', 729, -1],
    [300, '', 730, '4'],
    [400, '', 731],
  ] });
  assert.equal(result.ts, house.ts);
  assert.deepEqual(result.entries.sort(([a], [b]) => a - b), [
    [727, 300, 31.408], [728, 100, 0], [729, 250, null], [730, 300, null], [731, 400, null],
  ]);
});

test('one bad item ID or buyout does not discard other listings', () => {
  const invalid = [
    ...[0, -1, 0.5, '730', null].map(id => [50, '', id, 1]),
    ...[0, -5, '55', null].map(price => [price, '', 729, 1]),
  ];
  assert.deepEqual(normalizeItems({ ...items, rows: [...invalid, ...items.rows] }).entries, [[727, 1005, 31.408]]);
  assert.throws(() => normalizeItems({ ...items, rows: invalid }));
});

test('history preserves gaps and ignores prices outside the five-day UTC window', () => {
  const days = [-5, -4, -3, -2, -1, 0, 1].map(offset => today + offset * day);
  const series = prices => prices.map(price => price === null ? null : [13, 495, price, 300]);
  const result = normalizeHistory({ ...history, days, items: {
    727: series([950, 325, 0, -1, '120', 290, 999]),
    728: series([123, null, 670, null, null, null, null]),
  } });
  assert.equal(result.ts, house.ts);
  assert.deepEqual(result.days, days.slice(1, -1));
  assert.deepEqual(result.items[727], [325, null, null, null, 290]);
  assert.deepEqual(result.items[728], [null, 670, null, null, null]);
});

test('both feeds reject mismatched houses and invalid snapshot timestamps', () => {
  for (const patch of [
    { region: 'us' }, { house: 115 }, { set: 'A' }, { faction: 'alliance' },
    { ts: null }, { ts: 0 }, { ts: house.ts * 1_000 },
  ]) {
    assert.throws(() => normalizeItems({ ...items, ...patch }), JSON.stringify(patch));
    assert.throws(() => normalizeHistory({ ...history, ...patch }), JSON.stringify(patch));
  }
});

test('missing columns, empty lists and unusable histories cannot replace saved prices', () => {
  for (const key of ['id', 'minp', 'sold_per_day']) {
    assert.throws(() => normalizeItems({ ...items, fields: items.fields.filter(name => name !== key) }), key);
  }
  for (const rows of [null, [], {}]) assert.throws(() => normalizeItems({ ...items, rows }));
  for (const patch of [
    { res: '1h' }, { fields: ['minp', 'med'] }, { days: [] }, { days: [today - 5 * day] },
    { items: null }, { items: {} }, { items: [] }, { items: { 727: [null] } },
  ]) {
    assert.throws(() => normalizeHistory({ ...history, ...patch }), JSON.stringify(patch));
  }
});
