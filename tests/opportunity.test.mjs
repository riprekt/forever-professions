import assert from 'node:assert/strict';
import test from 'node:test';
import { getOpportunity, OPPORTUNITY_HALF_WEIGHT_VOLUME } from '../dist/opportunity.mjs';

test('opportunity selects the more profitable available sourcing method', () => {
  const volume = OPPORTUNITY_HALF_WEIGHT_VOLUME;
  assert.deepEqual(getOpportunity(40_000, 20_000, volume), { score: 2, method: 'buy' });
  assert.deepEqual(getOpportunity(20_000, 40_000, volume), { score: 2, method: 'craft' });
  assert.deepEqual(getOpportunity(null, 40_000, volume), { score: 2, method: 'craft' });
  assert.deepEqual(getOpportunity(40_000, NaN, volume), { score: 2, method: 'buy' });
  assert.deepEqual(getOpportunity(40_000, 40_000, volume), { score: 2, method: 'either' });
});

test('opportunity uses Cheapest when it improves on Buy and Craft', () => {
  const volume = OPPORTUNITY_HALF_WEIGHT_VOLUME;
  assert.deepEqual(getOpportunity(20_000, 30_000, volume, 40_000), { score: 2, method: 'cheapest' });
  assert.deepEqual(getOpportunity(null, null, volume, 40_000), { score: 2, method: 'cheapest' });
  assert.deepEqual(getOpportunity(40_000, 20_000, volume, 40_000), { score: 2, method: 'buy' });
  assert.deepEqual(getOpportunity(20_000, 40_000, volume, 40_000), { score: 2, method: 'craft' });
  assert.deepEqual(getOpportunity(40_000, 40_000, volume, 40_000), { score: 2, method: 'either' });
  assert.deepEqual(getOpportunity(null, null, 0, 40_000), { score: 0, method: null });
  assert.deepEqual(getOpportunity(null, null, volume, -1), { score: 0, method: null });
  assert.deepEqual(getOpportunity(null, null, volume, Infinity), { score: null, method: null });
});

test('opportunity preserves unavailable inputs and distinguishes known zero scores', () => {
  for (const volume of [null, undefined, NaN, Infinity, -1, '10']) {
    assert.deepEqual(getOpportunity(40_000, 20_000, volume), { score: null, method: null });
  }
  assert.deepEqual(getOpportunity(null, Infinity, 10), { score: null, method: null });
  assert.deepEqual(getOpportunity(null, undefined, 0), { score: null, method: null });
  assert.deepEqual(getOpportunity(40_000, 20_000, 0), { score: 0, method: null });
  assert.deepEqual(getOpportunity(0, -20_000, 10), { score: 0, method: null });
  assert.deepEqual(getOpportunity(-1, null, 10), { score: 0, method: null });
});

test('a frequently sold craft can outrank a higher margin with fewer sales', () => {
  const infrequent = getOpportunity(40_000, 20_000, 2);
  const frequent = getOpportunity(15_000, 10_000, 10);

  assert.equal(frequent.score, 0.75);
  assert.ok(frequent.score > infrequent.score);
});

test('a rarely sold Bottomless Bag ranks below modest profits on regularly sold bags', () => {
  const bottomless = getOpportunity(1_469_501, 7_560_109, 0.04);
  const redMageweave = getOpportunity(317, 1_152, 188.97);
  const runecloth = getOpportunity(-1_012, 613, 29.5);

  assert.equal(bottomless.method, 'craft');
  assert.ok(bottomless.score > 0 && bottomless.score < 0.01);
  assert.ok(bottomless.score < redMageweave.score);
  assert.ok(bottomless.score < runecloth.score);
});

test('the extra sales penalty tapers off at one sale per day', () => {
  const score = volume => getOpportunity(10_000, null, volume).score;
  assert.equal(score(0.5), 0.5 / 10.5 * 0.25);
  assert.equal(score(1), 1 / 11);
  assert.equal(score(2), 2 / 12);
});
