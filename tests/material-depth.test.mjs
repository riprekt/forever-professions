import assert from 'node:assert/strict';
import test from 'node:test';
import { priceLevelingCraft, priceLevelingPlan } from '../dist/leveling.mjs';
import { createMaterialPlanner } from '../dist/materials.mjs';

const item = (id, quantity) => ({ id, name: `Material ${id}`, quantity });
const recipe = (id, quantity, ...reagents) => ({
  id, itemId: id, quantity, name: `Recipe ${id}`, reagents, availability: 'observed',
});
const quote = (...levels) => ({ lowest: levels[0][0], book: { levels, more: 0 } });

test('direct, nested and repeated inputs share listings within each plan only', () => {
  const output = recipe(1, 1, item(2, 1), item(3, 1), item(4, 1), item(4, 1));
  const left = recipe(2, 1, item(4, 2));
  const right = recipe(3, 1, item(4, 3));
  const quotes = new Map([[4, quote([5, 2], [15, 4], [40, 1])]]);
  for (const strategy of ['craft', 'cheapest']) {
    const planner = createMaterialPlanner([output, left, right], quotes, { strategy, basis: 'lowest' });
    const plan = planner(output);
    assert.equal(plan.reagents.length, 3);
    assert.equal(plan.cost, 2 * 5 + 4 * 15 + 40);
    assert.equal(planner(output, 2).cost, null);
    assert.equal(planner(output).cost, plan.cost);
  }
});

test('Cheapest can mix a single-output recipe with only the inexpensive listings', () => {
  const output = recipe(1, 1, item(2, 5));
  const intermediate = recipe(2, 1, item(3, 1));
  const quotes = new Map([[2, quote([3, 1], [6, 2], [50, 2])], [3, quote([10, 5])]]);
  const planner = createMaterialPlanner([intermediate], quotes, { strategy: 'cheapest', basis: 'lowest' });
  const [line] = planner(output).reagents;
  assert.equal(line.source, 'mixed');
  assert.equal(line.buyQuantity, 3);
  assert.equal(line.buyUnitCost, 5);
  assert.equal(line.crafts[0].batches, 2);
  assert.equal(line.cost, 3 + 2 * 6 + 2 * 10);
});

test('Cheapest reserves direct purchases before optional crafts use the same material', () => {
  const output = recipe(1, 1, item(2, 1), item(3, 1));
  const intermediate = recipe(2, 1, item(3, 1));
  const quotes = new Map([[2, quote([8, 1])], [3, quote([3, 1], [50, 1])]]);
  const planner = createMaterialPlanner([intermediate], quotes, { strategy: 'cheapest', basis: 'lowest' });
  const plan = planner(output);
  assert.equal(plan.cost, 8 + 3);
  assert.deepEqual(plan.reagents.map(line => [line.id, line.buyQuantity]), [[2, 1], [3, 1]]);
});

test('a partial book can cover the remainder of a whole batch, but never funds extra units', () => {
  const output = recipe(1, 1, item(2, 5));
  const intermediate = recipe(2, 3, item(3, 1));
  const quotes = new Map([[2, quote([3, 1], [6, 1])], [3, quote([12, 1])]]);
  const planner = createMaterialPlanner([intermediate], quotes, { strategy: 'cheapest', basis: 'lowest' });
  const [line] = planner(output).reagents;
  assert.equal(line.buyQuantity, 2);
  assert.equal(line.crafts[0].batches, 1);
  assert.equal(line.cost, 3 + 6 + 12);
  assert.equal(planner(output, 2).cost, null);
});

test('a selected step reprices the actual remaining quantity after direct and nested inventory use', () => {
  const output = recipe(1, 1, item(2, 1), item(3, 1), item(4, 1));
  const step = { recipe: output, crafts: 1, materials: output.reagents };
  const recipes = [recipe(2, 1, item(4, 3)), recipe(3, 1, item(4, 3))];
  const quotes = new Map([[4, { lowest: 2, getBook: () => ({ levels: [[2, 2], [10, 3]], more: 0 }) }]]);
  const planner = createMaterialPlanner(recipes, quotes, { basis: 'lowest' });
  const craft = have => {
    const inventory = { 4: have };
    const { materials } = priceLevelingPlan(step, quotes, 'lowest', inventory);
    return priceLevelingCraft(step, materials, inventory, planner);
  };
  assert.equal(craft(1).cost, null);
  const plan = craft(2);
  assert.deepEqual(plan.reagents.map(line => line.crafts[0].reagents[0].need), [2, 3]);
  assert.equal(plan.cost, 2 * 2 + 3 * 10);
  assert.equal(craft(5).cost, 2 * 2);
  assert.equal(craft(7).cost, 0);
});

test('partially owned nested intermediates keep their remaining craft details expandable', () => {
  const output = recipe(1, 1, item(2, 1));
  const step = { recipe: output, crafts: 1, materials: output.reagents };
  const recipes = [recipe(2, 1, item(3, 5)), recipe(3, 1, item(4, 2))];
  const quotes = new Map([[4, quote([2, 2], [6, 8])]]);
  const planner = createMaterialPlanner(recipes, quotes, { basis: 'lowest' });
  const plan = priceLevelingCraft(step, step.materials, { 3: 3, 4: 1 }, planner);
  const nested = plan.reagents[0].crafts[0].reagents[0];
  assert.equal(nested.need, undefined);
  assert.equal(nested.crafts[0].batches, 2);
  assert.equal(nested.crafts[0].reagents[0].need, 3);
  assert.equal(plan.cost, 2 * 2 + 6);
});
