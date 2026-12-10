import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesRanges } from '../dist/ranges.mjs';

function entry(skill, buyCost, craftCost, { buyProfit, craftProfit, soldPerDay } = {}) {
  return {
    recipe: { skill },
    buy: { cost: buyCost, profit: buyProfit, soldPerDay },
    craft: { cost: craftCost },
    craftProfit,
  };
}

test('skill and cost bounds include their endpoints and support either side alone', () => {
  const recipe = entry(125, 10_000, 15_000);

  assert.equal(matchesRanges(recipe, { minSkill: 125, maxSkill: 125, minCost: 10_000, maxCost: 10_000 }), true);
  assert.equal(matchesRanges(recipe, { minSkill: 126 }), false);
  assert.equal(matchesRanges(recipe, { maxSkill: 125 }), true);
  assert.equal(matchesRanges(recipe, { maxCost: 9_999 }), false);
  assert.equal(matchesRanges(recipe, { minCost: 15_000 }), true);
});

test('an active range requires a finite value and accepts zero', () => {
  const recipe = entry(0, 0, null);
  assert.equal(matchesRanges(recipe, { maxSkill: 0, maxCost: 0, estimateMethod: 'buy' }), true);
  assert.equal(matchesRanges(recipe, { minCost: 0, maxCost: 0, estimateMethod: 'craft' }), false);

  for (const missing of [null, undefined, NaN, Infinity]) {
    const incomplete = entry(missing, missing, missing);
    assert.equal(matchesRanges(incomplete), true);
    assert.equal(matchesRanges(incomplete, { minSkill: 0 }), false);
    assert.equal(matchesRanges(incomplete, { maxCost: 100 }), false);
  }
});

test('either cost method must satisfy the complete range independently', () => {
  const recipe = entry(125, 10_000, 20_000);

  assert.equal(matchesRanges(recipe, { minCost: 9_999, maxCost: 10_000 }), true);
  assert.equal(matchesRanges(recipe, { minCost: 20_000, maxCost: 20_000 }), true);
  assert.equal(matchesRanges(recipe, { minCost: 10_001, maxCost: 19_999 }), false);
  assert.equal(matchesRanges(recipe, { maxCost: 10_000, estimateMethod: 'craft' }), false);
  assert.equal(matchesRanges(recipe, { minCost: 20_000, estimateMethod: 'buy' }), false);
  assert.equal(matchesRanges(entry(125, null, 20_000), { minCost: 20_000 }), true);
});

test('one estimate must satisfy both the cost range and the profit minimum', () => {
  const recipe = entry(125, 10_000, 20_000, { buyProfit: 12_500, craftProfit: 2_500 });

  assert.equal(matchesRanges(recipe, { minCost: 20_000, minProfit: 10_000 }), false);
  assert.equal(matchesRanges(recipe, { minCost: 20_000, minProfit: 2_500 }), true);
  assert.equal(matchesRanges(recipe, { minCost: 10_000, minProfit: 12_500 }), true);
  assert.equal(matchesRanges(recipe, { minCost: 10_000, minProfit: 12_500, estimateMethod: 'craft' }), false);
});

test('Cheapest participates in cost and profit filters as a single method', () => {
  const recipe = {
    ...entry(125, 10_000, 20_000, { buyProfit: 12_500, craftProfit: 2_500 }),
    cheapest: { cost: 8_000 },
    cheapestProfit: 14_500,
  };
  const bounds = { maxCost: 8_000, minProfit: 14_500 };

  assert.equal(matchesRanges(recipe, bounds), true);
  assert.equal(matchesRanges(recipe, { ...bounds, estimateMethod: 'cheapest' }), true);
  assert.equal(matchesRanges(recipe, { ...bounds, estimateMethod: 'buy' }), false);
  assert.equal(matchesRanges(recipe, { ...bounds, estimateMethod: 'craft' }), false);
  assert.equal(matchesRanges(recipe, { minCost: 9_000, minProfit: 14_500 }), false);
  assert.equal(matchesRanges({ ...recipe, cheapestProfit: null }, { minProfit: 0, estimateMethod: 'cheapest' }), false);
});

test('profit and fractional daily volume minima are inclusive, including zero and losses', () => {
  const recipe = entry(125, 10_000, 9_990, { buyProfit: -10, craftProfit: 0, soldPerDay: 0.125 });

  assert.equal(matchesRanges(recipe, { minProfit: -10, minVolume: 0.125, estimateMethod: 'buy' }), true);
  assert.equal(matchesRanges(recipe, { minProfit: -9, minVolume: 0.125, estimateMethod: 'buy' }), false);
  assert.equal(matchesRanges(recipe, { minProfit: 0, minVolume: 0.125, estimateMethod: 'craft' }), true);
  assert.equal(matchesRanges(recipe, { minProfit: 0, minVolume: 0.126, estimateMethod: 'craft' }), false);
  assert.equal(matchesRanges(entry(125, null, 0, { craftProfit: 0, soldPerDay: 0 }), { minVolume: 0, minProfit: 0 }), true);
});

test('missing profit and daily volume only disqualify an active minimum', () => {
  for (const missing of [null, undefined, NaN, Infinity]) {
    const recipe = entry(125, 1_000, 2_000, { buyProfit: missing, craftProfit: missing, soldPerDay: missing });
    assert.equal(matchesRanges(recipe, { minProfit: null, minVolume: null }), true);
    assert.equal(matchesRanges(recipe, { minProfit: -1 }), false);
    assert.equal(matchesRanges(recipe, { minVolume: 0 }), false);
  }

  assert.equal(matchesRanges(entry(125, 0, 0, { soldPerDay: -1 }), { minVolume: 0 }), false);
  assert.equal(matchesRanges(entry(125, null, 0, { craftProfit: 10 }), { minProfit: 10 }), true);
});
