import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import itemIconFiles from '../dist/item-icons.mjs';
import { buildLevelingPlan, buildLevelingPlans, chooseLevelingPlan, estimateLevelingVendorSales, isLevelingRange, priceLevelingCraft, priceLevelingPlan } from '../dist/leveling.mjs';
import { getLevelingRoutes, LEVELING_PATHS } from '../dist/leveling-routes.mjs';
import { createMaterialPlanner } from '../dist/materials.mjs';
import { VENDOR_SELL_PRICES } from '../dist/vendor-prices.mjs';

function route(profession, path = LEVELING_PATHS[profession], range) {
  const { recipes } = JSON.parse(readFileSync(new URL(`../dist/${profession}.json`, import.meta.url)));
  return buildLevelingPlan(path, recipes, range);
}

function budgetPlans(profession, range) {
  const { recipes } = JSON.parse(readFileSync(new URL(`../dist/${profession}.json`, import.meta.url)));
  const budget = getLevelingRoutes(profession).find(({ key }) => key === 'budget');
  return buildLevelingPlans(budget, recipes, range);
}

function completeQuotes(plans) {
  return new Map(plans.flatMap(plan => plan.materials.map(({ id }) => [id, { market: 100, lowest: 100 }])));
}

test('purchased recipe items have icons in every leveling route', () => {
  for (const profession of Object.keys(LEVELING_PATHS)) {
    for (const { steps } of getLevelingRoutes(profession)) {
      for (const { id, name } of steps.flatMap(step => step.unlock?.items ?? [])) {
        assert.ok(itemIconFiles[id] > 0, `Missing icon for ${name} (${id})`);
      }
    }
  }
});

test('Tailoring reuses its own bolts and budgets raw cloth for the shortfall', () => {
  const plan = route('tailoring');
  const materials = new Map(plan.materials.map(item => [item.id, item.quantity]));
  assert.equal(plan.steps.length, 14);
  assert.equal(plan.steps.at(-1).to, 300);
  assert.equal(plan.steps.at(-1).crafts, 67);
  assert.deepEqual(plan.steps[1].preparations.map(item => [item.id, item.quantity]), [[2996, 33]]);
  assert.equal(materials.has(2996), false);
  assert.equal(materials.has(14048), false);
  assert.equal(materials.get(2589), 470);
  assert.equal(materials.get(14047), 3330);
  assert.equal(materials.get(14504), 1);
  assert.equal(plan.recipeFees, 33_450);
});

test('Blacksmithing prices the four plans, materials, hammer and training', () => {
  const plan = route('blacksmithing');
  assert.equal(plan.steps.length, 9);
  assert.equal(plan.steps.at(-1).to, 300);
  assert.equal(plan.rankFees, 55_510);
  assert.equal(plan.recipeFees, 6_400);
  const quantity = id => plan.materials.find(item => item.id === id)?.quantity;
  assert.equal(quantity(12359), 1264);
  assert.equal(quantity(5956), 1);
  assert.deepEqual([7989, 12684, 12693, 12704].map(quantity), [1, 1, 1, 1]);

  const quotes = new Map(plan.materials.map(item => [item.id, { market: 150, lowest: 100 }]));
  const market = priceLevelingPlan(plan, quotes, 'market');
  const lowest = priceLevelingPlan(plan, quotes, 'lowest');
  assert.ok(market.total > lowest.total);
  assert.equal(market.materials.find(item => item.id === 5956).cost, 18);

  quotes.delete(12693);
  const partial = priceLevelingPlan(plan, quotes, 'lowest');
  assert.equal(partial.missing, 1);
  assert.equal(partial.total, null);
  assert.equal(partial.knownCost, lowest.total - 100);
});

test('shopping list costs only the remaining needs and keeps training costs', () => {
  const plan = {
    materials: [
      { id: 2589, name: 'Linen Cloth', quantity: 6 },
      { id: 2592, name: 'Wool Cloth', quantity: 3 },
    ],
    rankFees: 500,
    recipeFees: 50,
  };
  const quotes = new Map([[2589, { market: 100 }]]);

  const remaining = priceLevelingPlan(plan, quotes, 'market', { 2589: 2, 2592: 5 });
  assert.deepEqual(remaining.materials.map(({ quantity, cost, source }) => [quantity, cost, source]), [
    [4, 400, 'market'],
    [0, 0, null],
  ]);
  assert.equal(remaining.missing, 0);
  assert.equal(remaining.knownCost, 950);
  assert.equal(remaining.total, 950);

  const baseline = priceLevelingPlan(plan, quotes, 'market');
  assert.deepEqual(baseline.materials.map(({ quantity, cost }) => [quantity, cost]), [[6, 600], [3, null]]);
  assert.equal(baseline.missing, 1);
  assert.equal(baseline.knownCost, 1_150);
  assert.equal(baseline.total, null);
});

test('Engineering routes reach 300, keep their tools, and use distinct schematics', () => {
  const [simple, budget, fastest] = getLevelingRoutes('engineering').map(path => route('engineering', path));
  for (const plan of [simple, budget, fastest]) {
    assert.equal(plan.steps[0].from, 1);
    assert.equal(plan.steps.at(-1).to, 300);
    assert.equal(plan.steps.find(({ id }) => id === 7430).crafts, 1);
    assert.equal(plan.steps.find(({ id }) => id === 12590).crafts, 1);
    assert.equal(plan.materials.find(({ id }) => id === 5956).quantity, 1);
    assert.equal(plan.materials.find(({ id }) => id === 16042).quantity, 1);
    assert.equal(plan.materials.some(({ id }) => id === 6219), false);
    assert.equal(plan.steps.flatMap(step => step.preparations).some(({ id }) => id === 6219), false);
  }
  assert.ok(simple.recipeCount < Math.min(budget.recipeCount, fastest.recipeCount));
  assert.ok(fastest.craftCount < Math.min(simple.craftCount, budget.craftCount));
  assert.equal(simple.steps.at(-1).unlock.items[0].id, 16047);
  assert.equal(budget.steps.at(-1).unlock.items[0].id, 16051);
  assert.equal(budget.materials.some(({ id }) => id === 15992), false);
});

test('a late Engineering range budgets the spanner once and prices the bind-on-pickup schematic at the vendor', () => {
  const plan = route('engineering', undefined, { current: 275, target: 300 });
  const preparations = plan.steps.flatMap(step => step.preparations);
  assert.deepEqual(preparations.map(({ id, quantity }) => [id, quantity]), [[6219, 1]]);
  assert.equal(plan.materials.find(({ id }) => id === 2840).quantity, 6);
  assert.equal(plan.materials.find(({ id }) => id === 5956).quantity, 1);
  const { materials } = priceLevelingPlan(plan, new Map([[16047, { market: 10 }]]), 'market');
  const schematic = materials.find(({ id }) => id === 16047);
  assert.equal(schematic.source, 'vendor');
  assert.equal(schematic.cost, 16_000);

  const powderOnly = route('engineering', undefined, { current: 250, target: 260 });
  assert.equal(powderOnly.materials.some(({ id }) => id === 5956 || id === 2840), false);
});

test('Alchemy reuses Fire Oil and prices the bind-on-pickup recipe at the vendor', () => {
  const plan = route('alchemy');
  assert.equal(plan.steps.find(({ id }) => id === 7837).recipe.quantity, 2);
  assert.equal(plan.materials.some(({ id }) => id === 6371), false);

  const range = route('alchemy', undefined, { current: 200, target: 220 });
  const { materials } = priceLevelingPlan(range, new Map([[6057, { market: 10 }]]), 'market');
  const recipe = materials.find(({ id }) => id === 6057);
  assert.equal(recipe.source, 'vendor');
  assert.equal(recipe.cost, 2_000);
});

test('a late Budget Alchemy range compares Stonescale Oil with crafting it in batches', () => {
  const plans = budgetPlans('alchemy', { current: 265, target: 300 });
  const buy = plans.find(plan => plan.materials.some(({ id }) => id === 13423));
  const craft = plans.find(plan => plan.materials.some(({ id }) => id === 13422));
  const oil = buy.materials.find(({ id }) => id === 13423);
  const eel = craft.materials.find(({ id }) => id === 13422);

  assert.equal(oil.quantity, 2 * eel.quantity);
  assert.equal(craft.recipeFees, buy.recipeFees + 15_000);
  assert.equal(craft.materials.find(({ id }) => id === 13478).quantity, 1);
});

test('Budget compares remaining costs after using saved inventory, including unpriced stock', () => {
  const plans = budgetPlans('alchemy');
  const quotes = completeQuotes(plans);
  const oil = 13423;
  const craft = chooseLevelingPlan(plans, quotes, 'market');
  assert.equal(craft.plan.materials.some(item => item.id === oil), false);

  const partial = chooseLevelingPlan(plans, quotes, 'market', { [oil]: 50 });
  assert.equal(partial.price.materials.find(item => item.id === oil).quantity, 14);
  assert.ok(partial.price.total < craft.price.total);
  assert.ok(partial.plan.craftCount < craft.plan.craftCount);

  quotes.delete(oil);
  const covered = chooseLevelingPlan(plans, quotes, 'market', { [oil]: 64 });
  assert.equal(covered.plan, partial.plan);
  assert.equal(covered.price.missing, 0);
  assert.equal(covered.price.total, partial.price.total - 14 * 100);
  assert.equal(chooseLevelingPlan(plans, quotes, 'market', { [oil]: 50 }).plan, craft.plan);
});

test('a selected step prices its direct ingredients without unrelated materials or training', () => {
  const plan = route('tailoring');
  const step = plan.steps.find(step => step.from === 30);
  const quotes = new Map([[2996, { market: 20 }]]);
  const priced = priceLevelingPlan(step, quotes, 'market');
  assert.deepEqual(priced.materials.map(({ id, quantity }) => [id, quantity]), [[2996, 63], [2320, 63]]);
  assert.equal(priced.total, 1890);
  assert.equal(priceLevelingPlan(plan, quotes, 'market').total, null);
});

test('a selected step uses inventory to price purchases and reduce intermediate batches', () => {
  const { recipes } = JSON.parse(readFileSync(new URL('../dist/alchemy.json', import.meta.url)));
  const { steps: [step] } = buildLevelingPlan(LEVELING_PATHS.alchemy, recipes, { current: 150, target: 155 });
  const quotes = new Map([[6371, { market: 100 }], [6359, { market: 10 }]]);
  const buy = priceLevelingPlan(step, quotes, 'market', { 6371: 7, 3356: 5 });
  const remaining = new Map(buy.materials.map(({ id, quantity }) => [id, quantity]));

  assert.deepEqual([...remaining], [[6371, 3], [3356, 0], [3372, 5]]);
  assert.equal(buy.missing, 0);
  assert.ok(step.fee > 0);
  assert.equal(buy.total, 500);

  const planner = createMaterialPlanner(recipes, quotes);
  const craft = planner(step.recipe, step.crafts, remaining);
  const fireOil = craft.reagents.find(({ id }) => id === 6371);
  const fullOil = planner(step.recipe, step.crafts).reagents.find(({ id }) => id === 6371);
  assert.equal(fullOil.crafts[0].batches, 5);
  assert.equal(fireOil.crafts[0].batches, 2);
  assert.equal(craft.cost, 248);
});

test('a selected step shares raw inventory across direct and nested crafting ingredients', () => {
  const { recipes } = JSON.parse(readFileSync(new URL('../dist/engineering.json', import.meta.url)));
  const budget = getLevelingRoutes('engineering').find(({ key }) => key === 'budget');
  const { steps: [step] } = buildLevelingPlan(budget, recipes, { current: 160, target: 175 });
  const quotes = new Map([[2841, { market: 2 }], [2319, { market: 3 }], [2838, { market: 4 }]]);
  const planner = createMaterialPlanner(recipes, quotes);
  const estimate = wool => {
    const inventory = { 2592: wool };
    const { materials } = priceLevelingPlan(step, quotes, 'market', inventory);
    return priceLevelingCraft(step, materials, inventory, planner);
  };
  const nestedWool = plan => plan.reagents.flatMap(reagent => reagent.crafts.flatMap(craft => craft.reagents))
    .filter(({ id }) => id === 2592).map(({ need, cost }) => [need, cost]);

  const partial = estimate(50);
  assert.deepEqual(nestedWool(partial), [[0, 0], [10, null]]);
  assert.equal(partial.cost, null);

  const covered = estimate(60);
  assert.deepEqual(nestedWool(covered), [[0, 0], [0, 0]]);
  assert.equal(covered.cost, 285);
});

test('Runecloth Shoulders can price bolts and the raw cloth for the whole range independently', () => {
  const { recipes } = JSON.parse(readFileSync(new URL('../dist/tailoring.json', import.meta.url)));
  const step = buildLevelingPlan(LEVELING_PATHS.tailoring, recipes).steps.at(-1);
  const quotes = new Map([
    [14048, { market: 100 }], [14047, { market: 9 }],
    [14227, { market: 13 }], [8170, { market: 7 }], [14341, { market: 19 }],
  ]);
  const buy = () => priceLevelingPlan(step, quotes, 'market');
  const craft = () => createMaterialPlanner(recipes, quotes)(step.recipe, step.crafts);
  const buyCost = buy().total;
  const craftCost = craft().cost;
  const bolts = craft().reagents.find(item => item.id === 14048);
  assert.equal(bolts.quantity, 469);
  assert.equal(bolts.crafts[0].reagents[0].id, 14047);
  assert.equal(bolts.crafts[0].reagents[0].quantity, 2345);
  assert.equal(buyCost - craftCost, 469 * 100 - 2345 * 9);

  quotes.delete(14048);
  assert.equal(buy().total, null);
  assert.equal(craft().cost, craftCost);
  quotes.set(14048, { market: 100 });
  quotes.delete(14047);
  assert.equal(buy().total, buyCost);
  assert.equal(craft().cost, null);
});

test('the alternative routes reach 300 with distinct cost and craft tradeoffs', () => {
  for (const profession of ['tailoring', 'blacksmithing', 'alchemy']) {
    const [simple, budget, fastest] = getLevelingRoutes(profession).map(path => route(profession, path));
    for (const plan of [simple, budget, fastest]) {
      assert.equal(plan.steps[0].from, 1);
      assert.equal(plan.steps.at(-1).to, 300);
    }
    assert.ok(simple.recipeCount < budget.recipeCount && simple.recipeCount < fastest.recipeCount);
    assert.ok(fastest.craftCount < Math.min(simple.craftCount, budget.craftCount));
    if (profession === 'tailoring') {
      assert.ok(fastest.materials.some(item => item.id === 14048));
      assert.ok(budget.materials.some(item => item.id === 14498));
    } else if (profession === 'blacksmithing') {
      const repeats = budget.steps.filter(step => step.alreadyLearned).map(({ id, fee, unlock }) => [id, fee, unlock]);
      assert.deepEqual(repeats, [[2668, 0, null], [9964, 0, null]]);
      assert.equal(budget.materials.find(item => item.id === 7989).quantity, 1);
      assert.ok(fastest.materials.some(item => item.id === 12713));
    }
  }
});

test('Budget Tailoring can buy one intermediate and craft another after crediting skill-up crafts', () => {
  const plans = budgetPlans('tailoring');
  const quotes = completeQuotes(plans);
  quotes.set(2589, { market: 10, lowest: 10 });
  quotes.set(14047, { market: 40, lowest: 10 });
  quotes.set(14048, { market: 100, lowest: 90 });
  const market = chooseLevelingPlan(plans, quotes, 'market');
  const quantities = ({ materials }) => new Map(materials.map(({ id, quantity }) => [id, quantity]));
  const purchases = quantities(market.plan);
  assert.equal(purchases.get(2589), 470);
  assert.equal(purchases.has(2996), false);
  assert.equal(purchases.get(14047), 85);
  assert.equal(purchases.get(14048), 583);
  assert.ok(market.price.total < priceLevelingPlan(plans[0], quotes, 'market').total);

  const lowest = quantities(chooseLevelingPlan(plans, quotes, 'lowest').plan);
  assert.equal(lowest.get(14047), 3_000);
  assert.equal(lowest.has(14048), false);

  quotes.delete(14504);
  const partial = chooseLevelingPlan(plans, quotes, 'market');
  assert.equal(partial.price.total, null);
  assert.equal(partial.plan, market.plan);
  quotes.delete(14048);
  const missingBolts = chooseLevelingPlan(plans, quotes, 'market');
  assert.equal(quantities(missingBolts.plan).get(14047), 3_000);
  assert.equal(missingBolts.price.missing, 1);
});

test('Budget Blacksmithing accounts for the one-time training fee across both Mithril Spurs steps', () => {
  const plans = budgetPlans('blacksmithing');
  const quotes = completeQuotes(plans);
  quotes.set(7966, { market: 80, lowest: 80 });
  quotes.set(7912, { market: 10, lowest: 11 });
  const market = chooseLevelingPlan(plans, quotes, 'market');
  const { plan } = market;
  assert.equal(plan.recipeFees, plans[0].recipeFees + 2_500);
  assert.equal(plan.recipeCount, plans[0].recipeCount + 1);
  assert.equal(plan.craftCount, plans[0].craftCount + 69);
  assert.equal(plan.materials.find(({ id }) => id === 7912).quantity, 306);
  assert.equal(plan.materials.some(({ id }) => id === 7966), false);
  assert.equal(priceLevelingPlan(plans[0], quotes, 'market').total - market.price.total, 260);
  assert.deepEqual(plan.steps.flatMap(step => step.preparations.map(({ quantity, training }) => [quantity, training?.fee])), [
    [45, 2_500], [24, undefined],
  ]);
  assert.equal(chooseLevelingPlan(plans, quotes, 'lowest').plan, plans[0]);
});

test('a range inside one step recalculates its skill-up odds and only budgets remaining supplies', () => {
  const plan = route('tailoring', undefined, { current: 285, target: 290 });
  assert.deepEqual(plan.steps.map(({ from, to, crafts }) => [from, to, crafts]), [[285, 290, 9]]);
  assert.deepEqual(plan.materials.map(({ id, quantity }) => [id, quantity]), [
    [14504, 1], [14047, 315], [14227, 18], [8170, 36], [14341, 9],
  ]);
  assert.equal(plan.recipeCount, 2);
  assert.equal(plan.rankFees, 0);
  assert.equal(plan.recipeFees, 10_000);
  assert.equal(plan.steps[0].alreadyLearned, false);

  const atPattern = route('tailoring', undefined, { current: 260, target: 261 });
  assert.equal(atPattern.materials.find(({ id }) => id === 14504).quantity, 1);
});

test('a range credits only crafts inside it and trains skipped intermediate recipes when needed', () => {
  const across = route('tailoring', undefined, { current: 205, target: 220 });
  assert.deepEqual(across.steps.map(({ from, to, crafts }) => [from, to, crafts]), [[205, 215, 17], [215, 220, 5]]);
  assert.equal(across.materials.find(({ id }) => id === 14047).quantity, 85);
  assert.deepEqual(across.steps[1].preparations, []);

  const later = route('tailoring', undefined, { current: 215, target: 220 });
  assert.equal(later.materials.find(({ id }) => id === 14047).quantity, 75);
  assert.equal(later.steps[0].preparations[0].quantity, 15);
  assert.equal(later.steps[0].preparations[0].training.fee, 10_000);
  assert.equal(later.recipeFees, 20_000);
});

test('vendor proceeds count only the crafted outputs left after the requested range', () => {
  const [simple, , fastest] = getLevelingRoutes('tailoring');
  const across = { current: 205, target: 220 };
  const simplePlan = route('tailoring', simple, across);
  const fastPlan = route('tailoring', fastest, across);
  const laterPlan = route('tailoring', simple, { current: 215, target: 220 });
  const vendorPrices = { 13856: 20, 14048: 1_000 };

  assert.equal(simplePlan.vendorStock.get(14048), 2);
  assert.equal(fastPlan.vendorStock.get(14048), undefined);
  assert.equal(laterPlan.vendorStock.get(14048), undefined);
  assert.deepEqual(estimateLevelingVendorSales(simplePlan, vendorPrices),
    { total: 2_100, knownTotal: 2_100, missing: 0 });
  assert.deepEqual(estimateLevelingVendorSales(fastPlan, vendorPrices),
    { total: 200, knownTotal: 200, missing: 0 });
  assert.deepEqual(estimateLevelingVendorSales(simplePlan, { 14048: 1_000 }),
    { total: null, knownTotal: 2_000, missing: 1 });

  const engineering = route('engineering');
  assert.equal(engineering.vendorStock.has(6219), false);
  const laterEngineering = route('engineering', undefined, { current: 275, target: 300 });
  assert.equal(laterEngineering.vendorStock.has(6219), false);
});

test('vendor proceeds include batch yields and distinguish zero prices from missing prices', () => {
  const oil = route('alchemy', undefined, { current: 130, target: 133 });
  assert.equal(oil.vendorStock.get(6371), 6);
  assert.deepEqual(estimateLevelingVendorSales(oil, { 6371: 25 }),
    { total: 150, knownTotal: 150, missing: 0 });
  assert.deepEqual(estimateLevelingVendorSales(oil, { 6371: 0 }),
    { total: 0, knownTotal: 0, missing: 0 });

  assert.deepEqual(estimateLevelingVendorSales(oil, {}),
    { total: null, knownTotal: 0, missing: 1 });
});

test('all curated leveling paths have vendor prices for their crafted outputs', () => {
  for (const profession of Object.keys(LEVELING_PATHS)) {
    const { recipes } = JSON.parse(readFileSync(new URL(`../dist/${profession}.json`, import.meta.url)));
    const outputIds = new Map(recipes.map(({ id, itemId }) => [id, itemId]));
    const paths = getLevelingRoutes(profession);
    for (const path of paths) {
      for (const { id } of [...path.steps, ...(path.optionalPrep ?? [])]) {
        const price = VENDOR_SELL_PRICES[outputIds.get(id)];
        assert.ok(Number.isSafeInteger(price) && price >= 0, `Missing vendor price for ${profession} recipe ${id}`);
      }
      for (const plan of buildLevelingPlans(path, recipes)) {
        const sale = estimateLevelingVendorSales(plan);
        assert.equal(sale.missing, 0);
        assert.ok(sale.total > 0);
      }
    }
  }
});

test('Budget Tailoring includes both patterns when starting at skill 267', () => {
  const [plan] = budgetPlans('tailoring', { current: 267, target: 300 });
  assert.deepEqual(plan.steps.map(({ from, to, unlock }) => [from, to, unlock.items[0].id]), [
    [267, 280, 14498], [280, 300, 14504],
  ]);
  assert.equal(plan.materials.find(({ id }) => id === 14498).quantity, 1);
  assert.equal(plan.materials.find(({ id }) => id === 14504).quantity, 1);
  assert.equal(plan.recipeFees, 10_000);
  assert.deepEqual(plan.steps.flatMap(step => step.preparations.map(({ training }) => training?.fee)), [10_000, undefined]);
});

test('Budget reprices a shortened range and includes the Mithril Spurs plans on first use', () => {
  const plans = budgetPlans('blacksmithing', { current: 235, target: 240 });
  const quotes = completeQuotes(plans);
  quotes.set(7966, { market: 100, lowest: 160 });
  quotes.set(7912, { market: 10, lowest: 10 });
  const buy = chooseLevelingPlan(plans, quotes, 'market').plan;
  assert.equal(buy.materials.find(({ id }) => id === 7966).quantity, 24);
  assert.equal(buy.materials.find(({ id }) => id === 7989).quantity, 1);
  assert.equal(buy.recipeFees, 0);

  const craft = chooseLevelingPlan(plans, quotes, 'lowest').plan;
  assert.equal(craft.materials.find(({ id }) => id === 7912).quantity, 96);
  assert.equal(craft.materials.find(({ id }) => id === 7989).quantity, 1);
  assert.equal(craft.recipeFees, 2_500);
  assert.equal(craft.steps[0].alreadyLearned, false);
});

test('skill-cap fees, tools, and validation are limited to the requested range', () => {
  for (const [current, target, fee] of [[1, 2, 10], [70, 75, 0], [75, 76, 500], [149, 151, 5_000], [225, 226, 50_000], [226, 227, 0]]) {
    assert.equal(route('blacksmithing', undefined, { current, target }).rankFees, fee);
  }
  const stoneOnly = route('blacksmithing', undefined, { current: 40, target: 75 });
  assert.equal(stoneOnly.materials.some(({ id }) => id === 5956), false);
  const equipment = route('blacksmithing', undefined, { current: 80, target: 85 });
  assert.equal(equipment.materials.find(({ id }) => id === 5956).quantity, 1);

  const plan = route('blacksmithing', undefined, { current: 300, target: 300 });
  assert.deepEqual(plan.steps, []);
  assert.deepEqual(plan.materials, []);
  assert.equal(plan.recipeCount, 0);
  assert.equal(priceLevelingPlan(plan).total, 0);
  for (const invalid of [{ current: 0, target: 1 }, { current: 100, target: 99 }, { current: 1.5, target: 300 }, { current: 1, target: 301 }]) {
    assert.equal(isLevelingRange(invalid), false);
    assert.throws(() => route('blacksmithing', undefined, invalid), /Invalid leveling skill range/);
  }
});
