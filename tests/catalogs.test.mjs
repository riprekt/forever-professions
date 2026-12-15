import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadCatalog, PROFESSIONS } from '../dist/catalogs.mjs';
import { getEconomics, getMarketDays } from '../dist/market.mjs';
import { getMarginHistory } from '../dist/margins.mjs';
import { createMaterialPlanner } from '../dist/materials.mjs';
import itemIconFiles from '../dist/item-icons.mjs';
import { ITEM_QUALITIES } from '../dist/item-qualities.mjs';

const readCatalog = path => JSON.parse(readFileSync(new URL(`../dist/${path}`, import.meta.url)));
const localResponse = async path => ({ ok: true, json: () => readCatalog(path) });
const catalogs = new Map();
const line = (plan, id) => plan.reagents.find(reagent => reagent.id === id);
const recipe = (catalog, id) => catalog.recipes.find(entry => entry.id === id);

test.before(async t => {
  const fetch = t.mock.method(globalThis, 'fetch', localResponse);
  for (const id of PROFESSIONS.keys()) catalogs.set(id, await loadCatalog(id));
  fetch.mock.restore();
});

test('each tab keeps its own listings and shares the same intermediate recipes', () => {
  const shared = new Set(catalogs.get('tailoring').materialRecipes);
  for (const [id, catalog] of catalogs) {
    assert.equal(catalog.incomplete, false);
    assert.deepEqual(catalog.recipes.map(r => r.id), readCatalog(`${id}.json`).recipes.map(r => r.id));
    assert.equal(catalog.materialRecipes.length, shared.size);
    assert.ok(catalog.materialRecipes.every(r => shared.has(r) && r.profession));
  }
  for (const r of shared) {
    if ([...PROFESSIONS.values()].includes(r.profession)) continue;
    for (const item of r.reagents) {
      assert.ok(itemIconFiles[item.id], item.name);
      assert.ok(ITEM_QUALITIES[item.id], item.name);
    }
  }
});

test('a failed supporting catalog leaves the active ledger available and can be retried', async t => {
  const { loadCatalog } = await import('../dist/catalogs.mjs?retry');
  const fetch = t.mock.method(globalThis, 'fetch', async path =>
    path === './alchemy.json' ? { ok: false, status: 503 } : localResponse(path));
  const partial = await loadCatalog('blacksmithing');
  assert.ok(partial.incomplete);
  assert.ok(recipe(partial, 1306535));
  assert.ok(!partial.materialRecipes.some(r => r.profession === 'Alchemy'));
  await assert.rejects(loadCatalog('alchemy'), /503/);
  fetch.mock.mockImplementation(localResponse);
  const recovered = await loadCatalog('blacksmithing');
  assert.equal(recovered.incomplete, false);
  assert.ok(recovered.materialRecipes.some(r => r.profession === 'Alchemy'));
  assert.equal(recovered.recipes, partial.recipes);
});

test('Greenhammer compares buying bars against Alchemy and Mining at each price basis', () => {
  const catalog = catalogs.get('blacksmithing');
  const hammer = recipe(catalog, 1306535);
  const quotes = new Map([
    [274030, { market: 1000, lowest: 1000 }], // Malleable Essence of Nature
    [251290, { market: 100, lowest: 30 }],   // Legionite Bar
    [251291, { market: 10, lowest: 8 }],     // Heavy Thorium Bar
    [248815, { market: 6, lowest: 12 }],     // Heavy Thorium Ore
    [248819, { market: 40, lowest: 40 }],    // Fel Crystal
  ]);
  const plan = (strategy, basis) => createMaterialPlanner(catalog.materialRecipes, quotes, { strategy, basis })(hammer);
  assert.equal(getEconomics(hammer, quotes).cost, 2260);
  const cheapest = plan('cheapest', 'market');
  assert.equal(cheapest.cost, 2142); // 2 essences, 17 ores and 1 crystal
  assert.equal(line(cheapest, 274030).buyQuantity, 2);
  const [transmute] = line(cheapest, 251290).crafts;
  assert.equal(transmute.profession, 'Alchemy');
  assert.equal(transmute.skill, 275);
  assert.deepEqual(transmute.tools, ["Philosopher's Stone"]);
  assert.equal(transmute.cooldownSeconds, 47 * 3600);
  assert.equal(line(transmute, 248819).buyQuantity, 1);
  const [smelt] = line(transmute, 251291).crafts;
  assert.equal(smelt.profession, 'Mining');
  assert.equal(smelt.station, 'Molten Foundry');
  assert.equal(line(smelt, 248815).buyQuantity, 1);
  assert.equal(line(line(cheapest, 251291).crafts[0], 248815).buyQuantity, 16);

  const purchase = plan('cheapest', 'lowest');
  assert.equal(purchase.usedCrafting, false);
  assert.equal(purchase.cost, 2158);
  assert.equal(plan('craft', 'lowest').cost, 2244);

  const history = {
    days: getMarketDays().slice(-2),
    items: Object.fromEntries([...quotes].map(([id, quote]) => [id, [quote.lowest, quote.market]])),
  };
  const { days } = getMarginHistory(hammer, catalog.materialRecipes, history);
  assert.deepEqual(days.slice(-2).map(day => day.reagentCost), [2158, 2142]);
});

test('Justicar’s Gauntlet can craft Engineering sandpaper from Tailoring bolts and buy other inputs', () => {
  const catalog = catalogs.get('blacksmithing');
  const quotes = new Map([
    [249432, { market: 100 }], [249425, { market: 5 }], [2996, { market: 50 }], [2589, { market: 3 }],
    [3859, { market: 7 }], [3486, { market: 9 }], [249410, { market: 11 }], [7079, { market: 12 }],
  ]);
  const plan = createMaterialPlanner(catalog.materialRecipes, quotes, { strategy: 'cheapest' })(recipe(catalog, 1252319));
  assert.equal(plan.cost, 216);
  const [sandpaper] = line(plan, 249432).crafts;
  assert.equal(sandpaper.profession, 'Engineering');
  assert.equal(line(sandpaper, 249425).buyQuantity, 8);
  const [bolts] = line(sandpaper, 2996).crafts;
  assert.equal(bolts.profession, 'Tailoring');
  assert.equal(line(bolts, 2589).buyQuantity, 8);
  assert.equal(line(plan, 249410).buyQuantity, 2);
});

test('Engineering compares Blacksmithing parts and Alchemy fuel in whole batches', () => {
  const catalog = catalogs.get('engineering');
  const quotes = new Map([
    [9060, { market: 100 }], [3860, { market: 5 }], [3577, { market: 3 }], [6037, { market: 4 }],
    [9061, { market: 40 }], [4625, { market: 10 }], [9260, { market: 15 }],
    [18631, { market: 80 }], [10561, { market: 12 }],
  ]);
  const plan = createMaterialPlanner(catalog.materialRecipes, quotes, { strategy: 'cheapest' })(recipe(catalog, 26443));
  const [cylinders] = line(plan, 9060).crafts;
  assert.equal(cylinders.profession, 'Blacksmithing');
  assert.equal(cylinders.cost, 3 * (5 * 5 + 3 + 4));
  const fuel = line(plan, 9061);
  assert.equal(fuel.crafts[0].profession, 'Alchemy');
  assert.equal(fuel.craftQuantity, 2);
  assert.equal(fuel.buyQuantity, 1);
  assert.equal(fuel.cost, 105);
});

test('essence exchanges need a purchased input and never force a cycle in Craft', () => {
  const catalog = catalogs.get('blacksmithing');
  const gauntlets = recipe(catalog, 16655);
  const quotes = new Map([
    [10620, { market: 3 }], [11176, { market: 2 }], [7910, { market: 5 }],
    [7078, { market: 40 }], [7082, { market: 10 }],
  ]);
  const craft = createMaterialPlanner(catalog.materialRecipes, quotes)(gauntlets);
  assert.equal(line(craft, 7078).buyQuantity, 2);
  const cheapest = createMaterialPlanner(catalog.materialRecipes, quotes, { strategy: 'cheapest' })(gauntlets);
  const [exchange] = line(cheapest, 7078).crafts;
  assert.equal(line(exchange, 7082).buyQuantity, 2);
  assert.equal(cheapest.cost, craft.cost - 60);
  const [enchanted] = line(cheapest, 12655).crafts;
  assert.equal(enchanted.profession, 'Enchanting');
  assert.equal(line(enchanted, 12359).crafts[0].profession, 'Mining');
});

test('all recipes resolve without cycles and Cheapest beats or matches both available estimates', () => {
  for (const { recipes, materialRecipes } of catalogs.values()) {
    const quotes = new Map(materialRecipes.flatMap(r => r.reagents.map(item => [item.id, { market: item.id % 500 + 1 }])));
    for (const r of materialRecipes) if (r.bindOnPickup) quotes.delete(r.itemId);
    const craft = createMaterialPlanner(materialRecipes, quotes);
    const cheapest = createMaterialPlanner(materialRecipes, quotes, { strategy: 'cheapest' });
    for (const r of recipes) {
      const buyCost = getEconomics(r, quotes).cost;
      const craftCost = craft(r).cost;
      const cheapestCost = cheapest(r).cost;
      assert.ok(Number.isFinite(craftCost) && Number.isFinite(cheapestCost), r.name);
      assert.ok(cheapestCost <= Math.min(buyCost ?? Infinity, craftCost), r.name);
    }
  }
});
