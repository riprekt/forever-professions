import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { getEconomics } from '../dist/market.mjs';
import { createMaterialPlanner } from '../dist/materials.mjs';

function marketPrices(prices) {
  return new Map(prices.map(([id, market]) => [id, { market }]));
}

function material(id, quantity) {
  return { id, name: `Material ${id}`, quantity };
}

function recipe(itemId, quantity, reagents, overrides = {}) {
  return {
    id: itemId,
    itemId,
    name: `Recipe ${itemId}`,
    quantity,
    reagents,
    availability: 'observed',
    ...overrides,
  };
}

test('Craft makes both Mooncloth Bag intermediates even when buying them costs less', () => {
  const { recipes } = JSON.parse(readFileSync(new URL('../dist/tailoring.json', import.meta.url), 'utf8'));
  const bag = recipes.find(({ id }) => id === 18445);
  const prices = marketPrices([
    [14048, 50], [14047, 70],
    [14342, 200], [14256, 300],
    [249431, 20], [249430, 30], [249409, 40],
  ]);
  const plan = createMaterialPlanner(recipes, prices)(bag);
  const byId = new Map(plan.reagents.map(line => [line.id, line]));

  assert.equal(plan.cost, 7_420);
  assert.equal(plan.usedCrafting, true);
  assert.deepEqual(plan.missingReagents, []);

  const bolt = byId.get(14048);
  assert.equal(bolt.buyQuantity, 0);
  assert.equal(bolt.craftQuantity, 4);
  assert.equal(bolt.cost, 1_400);
  assert.equal(bolt.crafts[0].batches, 4);
  assert.equal(bolt.crafts[0].reagents[0].buyQuantity, 20);
  assert.equal(bolt.crafts[0].reagents[0].source, 'market');

  const mooncloth = byId.get(14342);
  assert.equal(mooncloth.buyQuantity, 0);
  assert.equal(mooncloth.craftQuantity, 1);
  assert.equal(mooncloth.cost, 600);
  assert.equal(mooncloth.crafts[0].station, 'Moonwell');
  assert.equal(mooncloth.crafts[0].cooldownSeconds, 342_000);
  assert.equal(mooncloth.crafts[0].reagents[0].buyQuantity, 2);

  assert.equal(byId.get(14341).source, 'vendor');
  assert.equal(byId.get(14341).buyQuantity, 1);
  assert.equal(byId.get(249431).source, 'market');
  assert.equal(byId.get(249431).buyQuantity, 10);
});

test('Craft rounds up at every level and makes the full quantity in whole batches', () => {
  const output = recipe(1, 1, [material(2, 5)]);
  const intermediate = recipe(2, 3, [material(3, 2)]);
  const nested = recipe(3, 3, [material(4, 1)]);
  const planner = createMaterialPlanner([output, intermediate, nested], marketPrices([[2, 1], [3, 1], [4, 60]]));
  const plan = planner(output);

  assert.equal(plan.cost, 120);
  const [intermediateLine] = plan.reagents;
  assert.equal(intermediateLine.source, 'craft');
  assert.equal(intermediateLine.buyQuantity, 0);
  assert.equal(intermediateLine.craftQuantity, 5);
  assert.equal(intermediateLine.surplus, 1);
  const [intermediateStep] = intermediateLine.crafts;
  assert.equal(intermediateStep.batches, 2);
  assert.equal(intermediateStep.quantity, 6);

  const [nestedLine] = intermediateStep.reagents;
  assert.equal(nestedLine.quantity, 4);
  assert.equal(nestedLine.buyQuantity, 0);
  assert.equal(nestedLine.craftQuantity, 4);
  assert.equal(nestedLine.surplus, 2);
  const [nestedStep] = nestedLine.crafts;
  assert.equal(nestedStep.batches, 2);
  assert.equal(nestedStep.quantity, 6);
  assert.equal(nestedStep.reagents[0].buyQuantity, 2);

  const twoBatches = planner(output, 2);
  assert.equal(twoBatches.cost, 180);
  assert.equal(twoBatches.reagents[0].quantity, 10);
  assert.equal(twoBatches.reagents[0].crafts[0].batches, 4);
});

test('Craft leaves a missing-price intermediate unresolved without buying it', () => {
  const output = recipe(1, 1, [material(2, 5)]);
  const intermediate = recipe(2, 3, [material(3, 2)]);
  const plan = createMaterialPlanner([output, intermediate], marketPrices([[2, 1]]))(output);

  assert.equal(plan.cost, null);
  assert.equal(plan.blockedByCycle, false);
  const [line] = plan.reagents;
  assert.deepEqual(plan.missingReagents, [line]);
  assert.equal(line.source, 'craft');
  assert.equal(line.buyQuantity, 0);
  assert.equal(line.craftQuantity, 5);
  assert.equal(line.cost, null);
  const [step] = line.crafts;
  assert.equal(step.batches, 2);
  assert.equal(step.cost, null);
  assert.equal(step.reagents[0].id, 3);
  assert.equal(step.reagents[0].quantity, 4);
  assert.equal(step.reagents[0].cost, null);
});

test('Craft rejects cyclic routes and can use a separate acyclic craft for the item', () => {
  const output = recipe(1, 1, [material(2, 1)]);
  const cyclicRecipes = [output, recipe(2, 1, [material(3, 1)]), recipe(3, 1, [material(2, 1)])];
  const prices = marketPrices([[2, 1], [3, 1], [4, 80]]);
  const blocked = createMaterialPlanner(cyclicRecipes, prices)(output);
  assert.equal(blocked.cost, null);
  assert.equal(blocked.blockedByCycle, true);
  assert.equal(blocked.reagents[0].source, 'craft');
  assert.equal(blocked.reagents[0].buyQuantity, 0);

  const alternative = recipe(2, 1, [material(4, 1)], { id: 20 });
  const available = createMaterialPlanner([...cyclicRecipes, alternative], prices)(output);
  assert.equal(available.cost, 80);
  assert.equal(available.blockedByCycle, false);
  assert.equal(available.reagents[0].buyQuantity, 0);
  assert.equal(available.reagents[0].crafts[0].recipeId, 20);
});

test('Craft buys materials whose only catalog recipe is client-only or legacy', () => {
  const output = recipe(1, 1, [material(2, 1), material(3, 1)]);
  const client = recipe(2, 1, [material(4, 1)], { availability: 'client' });
  const legacy = recipe(3, 1, [material(4, 1)], { availability: 'legacy', legacy: true });
  const plan = createMaterialPlanner([output, client, legacy], marketPrices([[2, 20], [3, 30], [4, 1]]))(output);

  assert.equal(plan.cost, 50);
  assert.equal(plan.usedCrafting, false);
  assert.deepEqual(plan.reagents.map(({ source, buyQuantity }) => [source, buyQuantity]), [
    ['market', 1],
    ['market', 1],
  ]);
});

test('excluded intermediates stay unpriced when bound or missing a purchase quote', () => {
  const output = recipe(1, 1, [material(2, 1), material(3, 1)]);
  const alchemy = { profession: 'Alchemy', skill: 100 };
  const bound = recipe(2, 1, [material(4, 1)], { ...alchemy, bindOnPickup: true });
  const unquoted = recipe(3, 1, [material(4, 1)], alchemy);
  const prices = marketPrices([[2, 10], [4, 1]]);
  const profile = { skills: { Engineering: 300 }, allowCooldowns: true };
  for (const strategy of ['craft', 'cheapest']) {
    const plan = createMaterialPlanner([bound, unquoted], prices, { strategy, profile })(output);
    assert.equal(plan.cost, null);
    assert.equal(plan.usedCrafting, false);
    assert.deepEqual(plan.missingReagents.map(line => line.id), [2, 3]);
  }
});

test('Cheapest can turn a loss into a profit by crafting Runecloth bolts and buying Mooncloth', () => {
  const { recipes } = JSON.parse(readFileSync(new URL('../dist/tailoring.json', import.meta.url), 'utf8'));
  const bag = recipes.find(({ id }) => id === 18445);
  const prices = marketPrices([
    [bag.itemId, 7_500], [14048, 400], [14047, 70],
    [14342, 200], [14256, 300],
    [249431, 20], [249430, 30], [249409, 40],
  ]);
  const buy = getEconomics(bag, prices);
  const craft = createMaterialPlanner(recipes, prices)(bag);
  const cheapest = createMaterialPlanner(recipes, prices, { strategy: 'cheapest' })(bag);
  const byId = new Map(cheapest.reagents.map(line => [line.id, line]));

  assert.equal(buy.profit, -95);
  assert.equal(buy.net - craft.cost, -295);
  assert.equal(buy.net - cheapest.cost, 105);
  assert.equal(byId.get(14048).craftQuantity, 4);
  assert.equal(byId.get(14048).buyQuantity, 0);
  assert.equal(byId.get(14342).craftQuantity, 0);
  assert.equal(byId.get(14342).buyQuantity, 1);
});

test('Cheapest can buy the remainder of an intermediate after crafting a whole batch', () => {
  const output = recipe(1, 1, [material(2, 5)]);
  const intermediate = recipe(2, 3, [material(3, 1)]);
  const plan = createMaterialPlanner([output, intermediate], marketPrices([[2, 30], [3, 70]]), {
    strategy: 'cheapest',
  })(output);
  const [line] = plan.reagents;

  assert.equal(plan.cost, 130);
  assert.equal(line.source, 'mixed');
  assert.equal(line.buySource, 'market');
  assert.equal(line.buyUnitCost, 30);
  assert.equal(line.buyQuantity, 2);
  assert.equal(line.craftQuantity, 3);
  assert.equal(line.surplus, 0);
  assert.equal(line.crafts[0].batches, 1);
});

test('Cheapest still mixes purchases when only a nested recipe has a batch yield', () => {
  const output = recipe(1, 1, [material(2, 5)]);
  const intermediate = recipe(2, 1, [material(3, 1)]);
  const batched = recipe(3, 3, [material(4, 1)]);
  const plan = createMaterialPlanner([output, intermediate, batched], marketPrices([[2, 30], [4, 70]]), {
    strategy: 'cheapest',
  })(output);
  assert.equal(plan.cost, 130);
  assert.equal(plan.reagents[0].buyQuantity, 2);
  assert.equal(plan.reagents[0].crafts[0].batches, 3);
  assert.equal(plan.reagents[0].crafts[0].reagents[0].crafts[0].batches, 1);
});

test('Cheapest buys an uncraftable nested reagent and prefers buying on a tie', () => {
  const output = recipe(1, 1, [material(2, 1), material(5, 1)]);
  const intermediate = recipe(2, 1, [material(3, 1)]);
  const unpriced = recipe(3, 1, [material(4, 1)]);
  const tied = recipe(5, 1, [material(3, 1)]);
  const plan = createMaterialPlanner([output, intermediate, unpriced, tied], marketPrices([[3, 20], [5, 20]]), {
    strategy: 'cheapest',
  })(output);
  const [crafted, bought] = plan.reagents;

  assert.equal(plan.cost, 40);
  assert.equal(crafted.craftQuantity, 1);
  assert.equal(crafted.crafts[0].reagents[0].buyQuantity, 1);
  assert.equal(bought.buyQuantity, 1);
  assert.deepEqual(bought.crafts, []);
});

test('Cheapest can buy through a cycle only when a purchase quote resolves it', () => {
  const output = recipe(1, 1, [material(2, 1)]);
  const recipes = [output, recipe(2, 1, [material(3, 1)]), recipe(3, 1, [material(2, 1)])];
  const available = createMaterialPlanner(recipes, marketPrices([[2, 20]]), { strategy: 'cheapest' })(output);
  const unavailable = createMaterialPlanner(recipes, new Map(), { strategy: 'cheapest' })(output);

  assert.equal(available.cost, 20);
  assert.equal(available.blockedByCycle, false);
  assert.equal(available.reagents[0].buyQuantity, 1);
  assert.equal(unavailable.cost, null);
  assert.equal(unavailable.blockedByCycle, true);
  assert.equal(unavailable.missingReagents[0].id, 2);
});
