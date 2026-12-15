import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLedger } from '../dist/ledger.mjs';
import { getMarginHistory } from '../dist/margins.mjs';
import { normalizeProfile, PROFESSION_NAMES } from '../dist/professions.mjs';

test('default, reset and invalid settings leave the ledger unrestricted', () => {
  const skills = Object.fromEntries(PROFESSION_NAMES.map(name => [name, null]));
  assert.equal(normalizeProfile(), null);
  assert.equal(normalizeProfile({ skills, allowCooldowns: true }), null);
  assert.deepEqual(normalizeProfile({ skills, allowCooldowns: false }), { skills, allowCooldowns: false });
  assert.equal(normalizeProfile({ skills: {}, allowCooldowns: true }), null);
  assert.equal(normalizeProfile({ skills, allowCooldowns: 'false' }), null);
  for (const Mining of [0, -1, 150.5, 301, '100']) {
    assert.equal(normalizeProfile({ skills: { Mining }, allowCooldowns: true }), null);
  }
});

test('a saved profile distinguishes omitted professions from unlimited and capped skills', () => {
  const profile = { skills: { Tailoring: null, 'First Aid': 1, Alchemy: 315 }, allowCooldowns: false };
  assert.deepEqual(normalizeProfile(JSON.parse(JSON.stringify(profile))), profile);
});

const output = {
  itemId: 1, quantity: 1, profession: 'Blacksmithing', skill: 100,
  reagents: [{ id: 2, quantity: 2 }],
};
const bar = {
  itemId: 2, quantity: 1, profession: 'Mining', skill: 75, availability: 'observed',
  reagents: [{ id: 3, quantity: 1 }],
};
const quotes = new Map([
  [1, { market: 10_000, soldPerDay: 10 }], [2, { market: 5_000 }], [3, { market: 2_000 }],
]);

function price(profile, recipe = output) {
  const catalog = { recipes: [recipe], materialRecipes: [recipe, bar] };
  return buildLedger(catalog, quotes, { profile }).entries[0];
}

test('available intermediates change both profit and Opportunity at the exact skill threshold', () => {
  const withMining = price({ skills: { Blacksmithing: 100, Mining: 75 }, allowCooldowns: true });
  assert.deepEqual(withMining, price());
  assert.equal(withMining.buy.profit, -500);
  assert.equal(withMining.cheapestProfit, 5_500);
  assert.equal(withMining.opportunity.score, 0.275);

  const withoutMining = price({ skills: { Blacksmithing: null, Mining: 74 }, allowCooldowns: true });
  assert.equal(withoutMining.restriction, null);
  assert.equal(withoutMining.craftProfit, -500);
  assert.equal(withoutMining.cheapestProfit, -500);
  assert.equal(withoutMining.opportunity.score, 0);
});

test('excluded final recipes retain costs and sale quotes without appearing profitable', () => {
  const recipe = { ...output, cooldownSeconds: 60 };
  for (const [restriction, skills, allowCooldowns] of [
    ['profession', { Mining: 75 }, true],
    ['skill', { Mining: 75, Blacksmithing: 99 }, true],
    ['cooldown', { Mining: 75, Blacksmithing: 100 }, false],
  ]) {
    const profile = { skills, allowCooldowns };
    const entry = price(profile, recipe);
    assert.equal(entry.restriction, restriction);
    assert.equal(entry.buy.revenue, 10_000);
    assert.equal(entry.cheapest.cost, 4_000);
    assert.equal(entry.buy.profit, null);
    assert.equal(entry.craftProfit, null);
    assert.equal(entry.cheapestProfit, null);
    assert.equal(entry.opportunity.score, null);
    assert.equal(getMarginHistory(recipe, [bar], null, { profile }), null);
  }
});
