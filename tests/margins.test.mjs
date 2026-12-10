import assert from 'node:assert/strict';
import test from 'node:test';
import { getMarginHistory } from '../dist/margins.mjs';

const utcDay = date => Date.parse(`2026-12-${date}T00:00:00Z`) / 1_000;
const now = Date.parse('2026-12-09T23:56:00Z');

test('margin history preserves UTC gaps and uses the exact fee and yield for today’s break-even', t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const recipe = { itemId: 1, quantity: 2, reagents: [{ id: 2, quantity: 2, vendorBuy: 10 }, { id: 3, quantity: 1 }] };
  const history = {
    days: ['04', '05', '07', '08', '09', '10'].map(utcDay),
    items: {
      1: [1_000, 50, null, 65, 8, 2_000],
      2: [1_000, 20, 8, null, 7, 2_000],
      3: [1_000, 40, 14, null, 4, 2_000],
    },
  };

  const { days, breakEven } = getMarginHistory(recipe, [recipe], history, { strategy: 'buy' });
  assert.deepEqual(days, [
    { day: utcDay('05'), saleValue: 100, reagentCost: 60, profit: 35 },
    { day: utcDay('06'), saleValue: null, reagentCost: null, profit: null },
    { day: utcDay('07'), saleValue: null, reagentCost: 30, profit: null },
    { day: utcDay('08'), saleValue: 130, reagentCost: null, profit: null },
    { day: utcDay('09'), saleValue: 16, reagentCost: 18, profit: -2 },
  ]);
  assert.equal(breakEven, 9);
  assert.equal(getMarginHistory(recipe, [recipe], history, { fee: 0.1 }).breakEven, 10);
  assert.equal(getMarginHistory(recipe, [recipe], history, { fee: 1 }).breakEven, null);
  t.mock.timers.setTime(now + 5 * 60_000);
  assert.equal(getMarginHistory(recipe, [recipe], history).days[0].day, utcDay('06'));
  assert.equal(getMarginHistory(recipe, [recipe], history).breakEven, 1_063);
});

test('daily margin history recalculates Buy, Craft, and Cheapest plans independently', t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const recipe = { itemId: 1, quantity: 1, reagents: [{ id: 2, quantity: 3 }] };
  const intermediate = { itemId: 2, quantity: 2, availability: 'observed', reagents: [{ id: 3, quantity: 2 }] };
  const history = {
    days: ['08', '09'].map(utcDay),
    items: { 1: [100, 100], 2: [7, 10], 3: [7, 7] },
  };
  const recipes = [recipe, intermediate];

  for (const [strategy, costs, profit, breakEven] of [
    ['buy', [21, 30], 65, 31],
    ['craft', [28, 28], 67, 29],
    ['cheapest', [21, 24], 71, 25],
  ]) {
    const result = getMarginHistory(recipe, recipes, history, { strategy });
    assert.deepEqual(result.days.slice(-2).map(day => day.reagentCost), costs, strategy);
    assert.equal(result.days.at(-1).profit, profit, strategy);
    assert.equal(result.breakEven, breakEven, strategy);
  }
});

test('a vendor quote can establish a break-even when there is no sale history', t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const recipe = { itemId: 1, quantity: 1, reagents: [{ id: 2, quantity: 1, vendorBuy: 10, vendorOnly: true }] };
  const { days, breakEven } = getMarginHistory(recipe, [recipe], null);
  assert.ok(days.every(day => day.reagentCost === 10 && day.saleValue === null && day.profit === null));
  assert.equal(breakEven, 10);
  for (const restriction of [{ itemId: null }, { bindOnPickup: true }, { bindingKnown: false }]) {
    assert.equal(getMarginHistory({ ...recipe, ...restriction }, [], null), null);
  }
});
