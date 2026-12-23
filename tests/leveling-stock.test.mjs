import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildLevelingPlan, buildLevelingPlans, chooseLevelingPlan, priceLevelingPlan } from '../dist/leveling.mjs';
import { getLevelingRoutes } from '../dist/leveling-routes.mjs';

function catalog(profession) {
  const { recipes } = JSON.parse(readFileSync(new URL(`../dist/${profession}.json`, import.meta.url)));
  const [simple, budget, fastest] = getLevelingRoutes(profession);
  return { recipes, simple, budget, fastest };
}

function quantity(plan, id) {
  return plan.materials.find(item => item.id === id)?.quantity;
}

test('Tailoring uses skill-up bolts, then owned bolts, then prices only the shortfall', () => {
  const { recipes, simple, budget, fastest } = catalog('tailoring');
  const inventory = Object.freeze({ 2996: 20 });
  const quotes = new Map([[2589, { market: 10 }], [2996, { market: 100 }]]);
  const range = { current: 1, target: 75 };
  const choose = path => chooseLevelingPlan(buildLevelingPlans(path, recipes, range, inventory), quotes, 'market', inventory);

  for (const path of [simple, budget]) {
    const { plan, price } = choose(path);
    // 63 belts need 30 skill-up bolts + 20 owned + 13 extra crafts.
    assert.equal(plan.steps[1].preparations[0].crafts, 13);
    assert.equal(plan.craftCount, 106);
    assert.equal(quantity(plan, 2589), 86);
    assert.equal(quantity(plan, 2996), 20);
    assert.equal(quantity(price, 2996), 0);
    assert.equal(price.total, 86 * 10 + 63 * 10 + 60);
    assert.deepEqual([...plan.vendorStock], [[7026, 63]]);
  }
  const buy = choose(fastest);
  assert.equal(quantity(buy.plan, 2996), 33);
  assert.equal(quantity(buy.price, 2996), 13);
});

test('Alchemy rounds prep to whole batches and never vendors unused owned oil', () => {
  const { recipes, simple } = catalog('alchemy');
  const range = { current: 150, target: 155 };
  const craft = have => buildLevelingPlan(simple, recipes, range, undefined, { 6371: have });
  const partial = craft(7);
  // Two batches supply four of ten oil. The seventh owned oil stays in the player's bags.
  assert.equal(quantity(partial, 6371), 6);
  assert.equal(quantity(partial, 6359), 4);
  assert.equal(partial.steps[0].preparations[0].crafts, 2);
  assert.deepEqual([...partial.vendorStock], [[6373, 5]]);

  const covered = craft(11);
  assert.equal(quantity(covered, 6371), 10);
  assert.equal(quantity(covered, 6359), undefined);
  assert.deepEqual(covered.steps[0].preparations, []);
  assert.equal(covered.recipeFees, partial.recipeFees - 1_000);
  assert.deepEqual(covered.vendorStock, partial.vendorStock);
});

test('Enchanting reserves a Mote for the first rod before making later Motes in threes', () => {
  const { recipes, budget } = catalog('enchanting');
  const range = { current: 1, target: 21 };
  const craft = have => buildLevelingPlan(budget, recipes, range, undefined, { 247786: have });
  // 1 for the rod, 18 for enchants. Three owned Motes still require six batches.
  assert.equal(quantity(craft(3), 10940), 6);
  const plan = craft(4);
  assert.equal(quantity(plan, 247786), 4);
  assert.equal(quantity(plan, 10940), 5);
  assert.equal(plan.vendorStock.size, 0);
});

test('Blacksmithing shares owned grinding stones across both spurs steps and only trains on first shortfall', () => {
  const { recipes, budget } = catalog('blacksmithing');
  const range = { current: 210, target: 240 };
  const plan = buildLevelingPlan(budget, recipes, range, new Set([9920]), { 7966: 50 });
  assert.equal(quantity(plan, 7966), 50);
  assert.equal(quantity(plan, 7912), 19 * 4);
  assert.deepEqual(plan.steps[0].preparations, []);
  const [prep] = plan.steps.at(-1).preparations;
  assert.equal(prep.crafts, 19);
  assert.equal(prep.training.fee, 2_500);
});

test('Engineering shares powder between nested and direct needs and skips crafting owned tools', () => {
  const { recipes, budget } = catalog('engineering');
  const inventory = { 10561: 1, 10505: 1, 6219: 1, 5956: 1 };
  const plan = buildLevelingPlan(budget, recipes, { current: 238, target: 239 }, undefined, inventory);
  // Two batches of bombs need four powder directly and two more for triggers.
  assert.equal(quantity(plan, 7912), 5 * 2);
  assert.equal(quantity(plan, 3860), 3 * 3 + 2);
  assert.equal(quantity(plan, 2840), undefined);
  assert.equal(quantity(plan, 6219), 1);
  assert.equal(plan.recipeFees, 2_400 + 1_800 + 1_500 + 1_000);
  assert.deepEqual([...plan.vendorStock], [[10562, 8]]);
  const price = priceLevelingPlan(plan, new Map(), 'market', inventory);
  for (const id of Object.keys(inventory)) assert.equal(quantity(price, Number(id)), 0);
});
