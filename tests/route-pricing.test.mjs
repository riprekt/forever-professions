import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { getLevelingRoutes, LEVELING_PATHS } from '../dist/leveling-routes.mjs';
import { buildLevelingPlan, buildRouteOptions, chooseRoutePlan, estimateLevelingVendorSales, priceLevelingPlan } from '../dist/leveling.mjs';
import { getEconomics, priceReagent } from '../dist/market.mjs';

const recipes = profession => JSON.parse(readFileSync(new URL(`../dist/${profession}.json`, import.meta.url))).recipes;
const quote = (...levels) => ({ lowest: levels[0][0], book: { levels, more: 0 } });
const runecloth = quote([56, 1], [487, 46], [488, 773], [489, 420], [490, 62], [499, 378], [500, 3247]);

test('Runecloth uses seven actual price tiers for 3,330 units, after subtracting Have', () => {
  const item = { id: 14047, name: 'Runecloth', quantity: 3330 };
  const quotes = new Map([[14047, { ...runecloth, market: 501 }]]);
  const line = priceReagent(item, quotes, 'lowest');
  assert.equal(line.cost, 1649064);
  assert.deepEqual(line.fills.at(-1), { units: 1650, unit: 500 });
  assert.equal(priceReagent(item, quotes, 'market').cost, 3330 * 501);
  const scope = { materials: [item] };
  assert.equal(priceLevelingPlan(scope, quotes, 'lowest', { 14047: 330 }).total, 1484064);
  assert.equal(priceLevelingPlan(scope, quotes, 'lowest', { 14047: 3328 }).total, 56 + 487);
  assert.equal(priceLevelingPlan(scope, quotes, 'lowest', { 14047: 4000 }).total, 0);
});

test('a vendor fills only the remaining units after cheaper auctions and never overrides vendor-only restrictions', () => {
  const item = { id: 1, quantity: 10, vendorBuy: 50 };
  const quotes = new Map([[1, quote([20, 2], [40, 4], [80, 20])]]);
  const order = priceReagent(item, quotes, 'lowest');
  assert.equal(order.cost, 400);
  assert.equal(order.source, 'listingsVendor');
  assert.deepEqual(order.fills.at(-1), { units: 4, unit: 50, vendor: true });
  assert.equal(priceReagent({ ...item, vendorOnly: true }, quotes, 'lowest').cost, 500);
  quotes.set(1, quote([20, 2]));
  assert.equal(priceReagent(item, quotes, 'lowest').cost, 440);
});

test('missing, short or truncated orders cannot be silently extended at a quoted unit price', () => {
  const item = { id: 1, quantity: 4 };
  const quotes = new Map([[1, { lowest: 8, getBook: () => undefined }]]);
  assert.equal(priceReagent(item, quotes, 'lowest').cost, null);
  assert.equal(priceReagent({ ...item, quantity: 1 }, quotes, 'lowest').cost, 8);
  quotes.set(1, quote([8, 2]));
  const short = priceReagent(item, quotes, 'lowest');
  assert.equal(short.cost, null);
  assert.equal(short.availability, 'short');
  assert.equal(short.shortfall, 2);
  quotes.get(1).book.more = 3;
  const truncated = priceReagent({ ...item, vendorBuy: 30 }, quotes, 'lowest');
  assert.equal(truncated.availability, 'truncated');
  assert.equal(truncated.cost, null);
  assert.equal(priceLevelingPlan({ materials: [item] }, quotes, 'lowest').total, null);
  quotes.set(1, quote([1, 1], [10, 3]));
  const buy = getEconomics({ reagents: [item, item] }, quotes, { basis: 'lowest' });
  assert.equal(buy.cost, null);
  assert.equal(buy.missingReagents[0].shortfall, 4);
});

test('Budget can replace its entire recipe list, including training, patterns, skill steps and vendor sales', () => {
  const paths = getLevelingRoutes('tailoring');
  const routes = buildRouteOptions(paths, recipes('tailoring'));
  const [simple, budget, fastest] = routes;
  const quotes = new Map(budget.plans.flatMap(plan => plan.materials.map(({ id }) => [id, quote([100, 100000])])));
  for (const id of [2996, 4305, 4339, 14048]) quotes.set(id, quote([5000, 10000]));
  quotes.set(14498, quote([1000000, 1]));
  const choose = () => chooseRoutePlan(budget, quotes, 'lowest');
  const winner = choose();
  assert.equal(winner.plan, simple.plan);
  assert.equal(winner.price.total, priceLevelingPlan(simple.plan, quotes, 'lowest').total);
  assert.equal(winner.plan.steps.at(-1).from, 260);
  assert.equal(estimateLevelingVendorSales(winner.plan).total, 1425094);
  quotes.set(14498, quote([1, 1]));
  assert.equal(choose().plan.steps.at(-1).from, 280);
  assert.equal(estimateLevelingVendorSales(choose().plan).total, 1428350);
  quotes.delete(14498);
  assert.equal(choose().plan, simple.plan);
  assert.ok(budget.plans.includes(fastest.plan));
});

test('Budget is no more expensive than either complete alternative across professions, ranges and inventory', () => {
  for (const profession of Object.keys(LEVELING_PATHS)) {
    const paths = getLevelingRoutes(profession);
    const catalog = recipes(profession);
    for (const [current, target] of [[1, 300], [63, 80], [150, 225], [210, 240], [267, 300], [300, 300]]) {
      const inventory = { 2996: 20, 7966: 4, 10505: 12, 13423: 13, 247786: 4, 14048: 79 };
      const routes = buildRouteOptions(paths, catalog, { current, target }, inventory);
      const quotes = new Map(routes[1].plans.flatMap(plan => plan.materials.map(({ id }) =>
        [id, { ...quote([1, 3], [10 + id % 500, 10000]), market: 100 + id % 211 }])));
      for (const basis of ['lowest', 'market']) {
        const [simple, budget, fastest] = routes.map(route => chooseRoutePlan(route, quotes, basis, inventory));
        assert.notEqual(budget.price.total, null, profession);
        assert.ok(budget.price.total <= Math.min(simple.price.total, fastest.price.total), profession);
        for (const index of [0, 2]) {
          const fixed = buildLevelingPlan(paths[index], catalog, { current, target }, undefined, inventory);
          assert.deepEqual(routes[index].plan.materials, fixed.materials);
          assert.equal(routes[index].plan.craftCount, fixed.craftCount);
        }
      }
    }
  }
});

test('Budget combines owned, purchased and crafted bolts when neither source can cover the whole order', () => {
  const inventory = { 2996: 20 };
  const paths = getLevelingRoutes('tailoring');
  const routes = buildRouteOptions(paths, recipes('tailoring'), { current: 1, target: 75 }, inventory);
  const quotes = new Map([[2589, quote([10, 78])], [2996, quote([15, 4])]]);
  const [simple, budget, fastest] = routes.map(route => chooseRoutePlan(route, quotes, 'lowest', inventory));
  assert.equal(simple.price.total, null);
  assert.equal(fastest.price.total, null);
  assert.equal(budget.price.total, 78 * 10 + 4 * 15 + 63 * 10 + 60);
  assert.equal(budget.plan.steps[1].preparations[0].crafts, 9);
  assert.equal(budget.price.materials.find(line => line.id === 2996).quantity, 4);
  assert.equal(budget.plan.vendorStock.has(2996), false);
  quotes.set(2589, quote([10, 999]));
  quotes.set(2996, quote([15, 4], [80, 999]));
  assert.equal(chooseRoutePlan(routes[1], quotes, 'lowest', inventory).price.total, budget.price.total);
});

test('late Enchanting prepares the runed rod once without buying a bound rod to craft its own ingredients', () => {
  const [, budget] = getLevelingRoutes('enchanting');
  const plan = buildLevelingPlan(budget, recipes('enchanting'), { current: 63, target: 80 });
  assert.ok(plan.materials.every(item => item.id !== 6218));
  assert.equal(plan.materials.find(item => item.id === 247786).quantity, 1);
  assert.equal(plan.steps.flatMap(step => step.preparations).filter(prep => prep.id === 6218).length, 1);
});
