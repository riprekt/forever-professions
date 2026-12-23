import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadCatalog, PROFESSIONS } from '../dist/catalogs.mjs';
import { buildLedger } from '../dist/ledger.mjs';
import { getEconomics, getMarketDays } from '../dist/market.mjs';
import { getMarginHistory } from '../dist/margins.mjs';
import { createMaterialPlanner } from '../dist/materials.mjs';
import { PROFESSION_NAMES, maxSkill } from '../dist/professions.mjs';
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
  assert.deepEqual(new Set([...shared].map(r => r.profession)), new Set(PROFESSION_NAMES));
  for (const [id, catalog] of catalogs) {
    assert.equal(catalog.incomplete, false);
    assert.deepEqual(catalog.recipes.map(r => r.id), readCatalog(`${id}.json`).recipes.map(r => r.id));
    assert.equal(catalog.materialRecipes.length, shared.size);
    assert.ok(catalog.materialRecipes.every(r => shared.has(r) && r.profession));
  }
  for (const r of shared) {
    assert.ok(r.skill <= maxSkill(r.profession), r.name);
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

test('Cooking shares one catalog of item recipes with icons, materials and distinct legacy entries', () => {
  const catalog = catalogs.get('cooking');
  const { recipes, materialRecipes } = catalog;
  assert.equal(PROFESSION_NAMES.filter(name => name === 'Cooking').length, 1);
  assert.deepEqual(materialRecipes.filter(r => r.profession === 'Cooking'), recipes);
  assert.equal(new Set(recipes.map(r => r.id)).size, recipes.length);
  for (const r of recipes) {
    assert.ok(itemIconFiles[r.itemId] && r.quantity > 0, r.name);
    for (const item of r.reagents) assert.ok(itemIconFiles[item.id] && ITEM_QUALITIES[item.id], item.name);
  }
  const campfire = recipe(catalog, 1229737);
  assert.equal(campfire.itemId, 279981);
  assert.deepEqual(campfire.tools, ['Flint and Tinder']);
  assert.equal(recipe(catalog, 1225763).availability, 'legacy');
});

test('food bonuses leave auction sales intact and vendor prices use individual units', () => {
  const catalog = catalogs.get('cooking');
  const soup = recipe(catalog, 18243);
  assert.equal(soup.station, 'Cooking Fire');
  assert.match(soup.buff, /22 Spell Damage/);
  const quotes = new Map([[13759, { market: 100 }], [13931, { market: 200, soldPerDay: 4 }]]);
  const sale = getEconomics(soup, quotes);
  assert.equal(sale.cost, 105);
  assert.equal(sale.profit, 85);
  assert.equal(sale.soldPerDay, 4);
  const kabob = recipe(catalog, 2549);
  assert.equal(kabob.quantity, 3);
  assert.equal(getEconomics(kabob, new Map([[1015, { market: 10 }]])).cost, 22);
  assert.equal(getEconomics(recipe(catalog, 7755), new Map()).cost, null);
});

test('an Iron Oven batch makes five chops using one unit of Alchemy rocket fuel', () => {
  const catalog = catalogs.get('cooking');
  const chops = recipe(catalog, 25659);
  assert.equal(chops.station, 'Iron Oven');
  const quotes = new Map([
    [21023, { market: 100 }], [21024, { market: 100 }], [8150, { market: 10 }],
    [9061, { market: 200 }], [4625, { market: 10 }], [9260, { market: 20 }],
  ]);
  const { entries: [entry] } = buildLedger({ ...catalog, recipes: [chops] }, quotes);
  assert.equal(entry.buy.revenue, 500);
  assert.equal(entry.buy.cost, 350);
  assert.equal(entry.cheapest.cost, 220);
  const fuel = line(entry.cheapest, 9061);
  assert.equal(fuel.crafts[0].profession, 'Alchemy');
  assert.equal(fuel.surplus, 1);
});

test('an unverified Cooking recipe cannot pass a skill limit or earn a sale estimate', () => {
  const catalog = catalogs.get('cooking');
  const stew = recipe(catalog, 1255241);
  assert.equal(stew.availability, 'client');
  const quotes = new Map([[stew.itemId, { market: 1000 }]]);
  const profile = { skills: { Cooking: 100 }, allowCooldowns: true };
  const { entries: [entry] } = buildLedger({ ...catalog, recipes: [stew] }, quotes, { profile });
  assert.equal(entry.restriction, 'unknown-skill');
  assert.equal(entry.buy.reason, 'unknown-binding');
  assert.equal(entry.buy.revenue, null);
});

test('Leatherworking shares one catalog across professions and separates legacy patterns', () => {
  const { recipes, materialRecipes } = catalogs.get('leatherworking');
  assert.equal(PROFESSION_NAMES.filter(name => name === 'Leatherworking').length, 1);
  assert.deepEqual(materialRecipes.filter(r => r.profession === 'Leatherworking'), recipes);
  assert.equal(new Set(recipes.map(r => r.id)).size, recipes.length);
  const pants = recipes.filter(r => r.name === 'Guardian Pants');
  assert.equal(pants.find(r => !r.legacy).id, 7147);
  assert.equal(pants.find(r => r.legacy).id, 439114);
  for (const r of recipes) {
    assert.ok(itemIconFiles[r.itemId], r.name);
    for (const item of r.reagents) assert.ok(itemIconFiles[item.id] && ITEM_QUALITIES[item.id], item.name);
  }
});

test('Leatherworking records specialist patterns, station requirements and bound outputs', () => {
  const catalog = catalogs.get('leatherworking');
  const cloak = recipe(catalog, 22927);
  assert.equal(cloak.specialization, 'Tribal Leatherworking');
  assert.equal(cloak.station, 'Sewing Machine');
  const boots = recipe(catalog, 1255045);
  assert.equal(boots.reagents.find(item => item.id === 7067).quantity, 2);
  assert.equal(getEconomics(boots, new Map([[boots.itemId, { market: 50000 }]])).reason, 'bound');
});

test('Cured Rugged Hide makes a pair and respects the Salt Shaker cooldown', () => {
  const catalog = catalogs.get('leatherworking');
  const pants = recipe(catalog, 1255029);
  const quotes = new Map([
    [15407, { market: 500 }], [8171, { market: 50 }], [15409, { market: 100 }], [8150, { market: 10 }],
  ]);
  const hides = (Leatherworking, allowCooldowns = true) => line(createMaterialPlanner(catalog.materialRecipes, quotes, {
    strategy: 'cheapest', profile: { skills: { Leatherworking }, allowCooldowns },
  })(pants), 15407);
  assert.equal(hides(224).cost, 500);
  assert.equal(hides(249).cost, 150);
  assert.equal(hides(300, false).cost, 150);
  const hide = hides(300);
  assert.equal(hide.cost, 60);
  assert.equal(hide.surplus, 1);
  assert.equal(hide.crafts[0].station, 'Tanning Rack');
  const [salt] = line(hide.crafts[0], 15409).crafts;
  assert.deepEqual(salt.tools, ['Salt Shaker']);
  assert.equal(salt.cooldownSeconds, 71 * 3600);
});

test('Blacksmithing can use Guardian Gloves once the leatherworker reaches 165', () => {
  const catalog = catalogs.get('blacksmithing');
  const gloves = (Leatherworking) => line(createMaterialPlanner(catalog.materialRecipes, new Map(), {
    profile: { skills: { Blacksmithing: 300, Leatherworking }, allowCooldowns: true },
  })(recipe(catalog, 9954)), 5966);
  assert.equal(gloves(164).crafts.length, 0);
  const [craft] = gloves(165).crafts;
  assert.equal(craft.recipeId, 7156);
  assert.equal(line(craft, 4236).crafts[0].skill, 125);
});

test('Enchanting is a single shared catalog with distinct live and legacy recipes', () => {
  const { recipes, materialRecipes } = catalogs.get('enchanting');
  assert.equal(PROFESSION_NAMES.filter(name => name === 'Enchanting').length, 1);
  assert.equal(new Set(recipes.map(r => r.id)).size, recipes.length);
  for (const id of [17180, 17181]) {
    const shared = materialRecipes.filter(r => r.id === id);
    assert.equal(shared.length, 1);
    assert.ok(recipes.includes(shared[0]));
    assert.equal(shared[0].skill, 250);
    assert.equal(shared[0].availability, 'observed');
  }
  const wands = recipes.filter(r => r.itemId === 217287);
  assert.equal(wands.find(r => !r.legacy).id, 14810);
  assert.equal(wands.find(r => r.legacy).id, 439134);
  for (const r of recipes) {
    assert.ok(r.itemId ? itemIconFiles[r.itemId] : r.spellIcon && r.effect, r.name);
    for (const item of r.reagents) {
      assert.ok(itemIconFiles[item.id] && ITEM_QUALITIES[item.id], item.name);
    }
  }
});

test('a direct enchant prices materials without treating the spell or gear as an auction', () => {
  const catalog = catalogs.get('enchanting');
  const crusader = recipe(catalog, 20034);
  assert.equal(crusader.itemId, null);
  assert.deepEqual(crusader.tools, ['Runed Arcanite Rod']);
  const quotes = new Map([
    [14344, { market: 100 }], [12811, { market: 250 }],
    [crusader.id, { market: 5000, soldPerDay: 15 }],
  ]);
  const { entries: [entry] } = buildLedger({ ...catalog, recipes: [crusader] }, quotes);
  assert.equal(entry.buy.reason, 'non-item');
  assert.equal(entry.buy.soldPerDay, null);
  assert.deepEqual([entry.buy.cost, entry.craft.cost, entry.cheapest.cost], [900, 900, 900]);
  assert.deepEqual([entry.buy.profit, entry.craftProfit, entry.cheapestProfit], [null, null, null]);
  assert.equal(entry.opportunity.score, null);
  assert.equal(getMarginHistory(crusader, catalog.materialRecipes, priceHistory(quotes)), null);
});

test('Dust to Motes sells three items and can supply a wand in one batch', () => {
  const catalog = catalogs.get('enchanting');
  const quotes = new Map([[10940, { market: 6 }], [247786, { market: 20, soldPerDay: 1 }]]);
  const motes = getEconomics(recipe(catalog, 1245320), quotes);
  assert.equal(motes.revenue, 60);
  assert.equal(motes.profit, 51);
  const wand = recipe(catalog, 1245321);
  assert.equal(getEconomics(wand, quotes).cost, 48); // Simple Wood and one vendor Mote
  const plan = createMaterialPlanner(catalog.materialRecipes, quotes, { strategy: 'cheapest' })(wand);
  assert.equal(plan.cost, 44);
  assert.equal(line(plan, 247786).surplus, 2);
});

test('a bound runed rod can use Blacksmithing and Mining at the saved skill thresholds', () => {
  const catalog = catalogs.get('enchanting');
  const rod = recipe(catalog, 7795);
  const quotes = new Map([
    [6339, { market: 500 }], [6338, { market: 100 }], [2842, { market: 30 }],
    [2775, { market: 10 }], [2835, { market: 1 }], [10940, { market: 1 }],
    [10938, { market: 1 }], [1210, { market: 1 }],
  ]);
  assert.equal(getEconomics(rod, quotes).reason, 'bound');
  const cost = (Blacksmithing, Mining) => createMaterialPlanner(catalog.materialRecipes, quotes, {
    strategy: 'cheapest', profile: { skills: { Enchanting: 100, Blacksmithing, Mining }, allowCooldowns: true },
  })(rod).cost;
  assert.equal(cost(79, 75), 108);
  assert.equal(cost(80, 74), 42);
  assert.equal(cost(80, 75), 22);
});

function greenhammerQuotes() {
  return new Map([
    [274030, { market: 1000, lowest: 1000 }], // Malleable Essence of Nature
    [251290, { market: 100, lowest: 30 }],   // Legionite Bar
    [251291, { market: 10, lowest: 8 }],     // Heavy Thorium Bar
    [248815, { market: 6, lowest: 12 }],     // Heavy Thorium Ore
    [248819, { market: 40, lowest: 40 }],    // Fel Crystal
  ]);
}

function priceHistory(quotes) {
  return {
    days: getMarketDays().slice(-2),
    items: Object.fromEntries([...quotes].map(([id, quote]) => [id, [quote.lowest, quote.market]])),
  };
}

test('Greenhammer compares buying bars against Alchemy and Mining at each price basis', () => {
  const catalog = catalogs.get('blacksmithing');
  const hammer = recipe(catalog, 1306535);
  const quotes = greenhammerQuotes();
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

  const { days } = getMarginHistory(hammer, catalog.materialRecipes, priceHistory(quotes));
  assert.deepEqual(days.slice(-2).map(day => day.reagentCost), [2158, 2142]);
});

test('Greenhammer uses available professions, skills and cooldowns throughout the plan', () => {
  const catalog = catalogs.get('blacksmithing');
  const hammer = recipe(catalog, 1306535);
  const quotes = greenhammerQuotes();
  for (const strategy of ['craft', 'cheapest']) {
    const plan = (skills, allowCooldowns = true) => createMaterialPlanner(catalog.materialRecipes, quotes, {
      strategy, profile: { skills: { Blacksmithing: 300, ...skills }, allowCooldowns },
    })(hammer);

    const miner = plan({ Mining: 300 });
    assert.equal(miner.cost, 2196);
    assert.equal(line(miner, 251290).buyQuantity, 1);
    assert.equal(line(miner, 251291).craftQuantity, 16);
    assert.equal(plan({ Mining: 300, Alchemy: 274 }).cost, miner.cost);
    assert.equal(plan({ Mining: 300, Alchemy: 275 }, false).cost, miner.cost);
    assert.equal(plan({ Mining: 300, Alchemy: 275 }).cost, 2142);

    const alchemist = plan({ Mining: 299, Alchemy: 275 });
    assert.equal(alchemist.cost, 2210);
    assert.equal(line(alchemist, 251291).buyQuantity, 16);
    assert.equal(line(line(alchemist, 251290).crafts[0], 251291).buyQuantity, 1);
  }
});

test('Greenhammer margin history uses the same profile as today’s estimates', () => {
  const catalog = catalogs.get('blacksmithing');
  const hammer = recipe(catalog, 1306535);
  const quotes = greenhammerQuotes();
  quotes.set(hammer.itemId, { market: 2300, lowest: 2300 });
  const profile = { skills: { Blacksmithing: 300, Mining: 300 }, allowCooldowns: true };
  const history = priceHistory(quotes);
  for (const [strategy, costs, profit, expectedBreakEven] of [
    ['craft', [2222, 2196], -11, 2311],
    ['cheapest', [2158, 2196], -11, 2311],
    ['buy', [2158, 2260], -75, 2378],
  ]) {
    const { days, breakEven } = getMarginHistory(hammer, catalog.materialRecipes, history, { strategy, profile });
    assert.deepEqual(days.slice(-2).map(day => day.reagentCost), costs, strategy);
    assert.equal(days.at(-1).profit, profit, strategy);
    assert.equal(breakEven, expectedBreakEven, strategy);
  }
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
