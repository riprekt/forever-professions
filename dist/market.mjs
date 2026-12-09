const API_ORIGIN = 'https://forever-ah.com';
const CACHE_PREFIX = 'forever-professions:v1:';
const REQUEST_INTERVAL = 1_050;
const MARKET_TTL = 15 * 60_000;
const HOUSE_TTL = 5 * 60_000;
const FALLBACK_TTL = 24 * 60 * 60_000;
const MAX_IDS = 100;
const BLACKWATER_IDS = new Set([116, 117, 118, 121, 125]);
// Auction records in the same API ruleset can belong to distinct in-game markets.
// https://us.forums.blizzard.com/en/blizzard/t/wow-forever-auction-api-what-do-the-5-sets-of-auction-house/60822/2
const RULESETS_BY_HOUSE = {
  110: 'PvP', 113: 'PvP', 116: 'PvP',
  111: 'Normal', 114: 'Normal', 117: 'Normal',
  112: 'Hardcore', 115: 'Hardcore', 118: 'Hardcore',
  119: 'RP', 120: 'RP', 121: 'RP',
  123: 'RP PvP', 124: 'RP PvP', 125: 'RP PvP',
};

const memoryCache = new Map();
let requestQueue = Promise.resolve();
let nextRequestAt = 0;

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function retryDelay(value) {
  if (!value) return 2_000;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1_000);
  const until = Date.parse(value);
  return Number.isFinite(until) ? Math.max(0, until - Date.now()) : 2_000;
}

async function request(path, signal) {
  const run = requestQueue.then(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      signal?.throwIfAborted();
      const wait = Math.max(0, nextRequestAt - Date.now());
      if (wait > 5_000) break;
      await delay(wait);
      signal?.throwIfAborted();
      nextRequestAt = Date.now() + REQUEST_INTERVAL;

      const timeout = AbortSignal.timeout(12_000);
      const response = await fetch(`${API_ORIGIN}${path}`, {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (response.ok) return response.json();
      if (response.status !== 429) {
        throw new Error(`Forever AH returned HTTP ${response.status}.`);
      }

      const retryAfter = retryDelay(response.headers.get('Retry-After'));
      nextRequestAt = Math.max(nextRequestAt, Date.now() + retryAfter);
      if (retryAfter > 5_000) break;
    }
    throw new Error('Forever AH is rate limited. Try again shortly.');
  });

  requestQueue = run.catch(() => {});
  return run;
}

function readCache(key) {
  if (memoryCache.has(key)) return memoryCache.get(key);
  try {
    const cached = JSON.parse(localStorage.getItem(`${CACHE_PREFIX}${key}`));
    if (cached) memoryCache.set(key, cached);
    return cached;
  } catch {
    return null;
  }
}

function writeCache(key, value) {
  const cached = { savedAt: Date.now(), value };
  memoryCache.set(key, cached);
  try {
    localStorage.setItem(`${CACHE_PREFIX}${key}`, JSON.stringify(cached));
  } catch {
    // The in-memory cache also works without storage permission.
  }
}

function isFresh(cached, ttl) {
  return cached && Date.now() - cached.savedAt < ttl;
}

export async function getHouses({ force = false } = {}) {
  const cached = readCache('houses');
  if (!force && isFresh(cached, HOUSE_TTL)) return cached.value;

  try {
    const rows = await request('/v1/houses');
    if (!Array.isArray(rows) || !rows.length) {
      throw new Error('Forever AH returned no auction houses.');
    }
    const houses = rows.map(row => ({
      key: String(row.house_key),
      name: row.name,
      region: row.region,
      type: row.house_type,
      houseId: row.house_id,
      ruleset: RULESETS_BY_HOUSE[row.house_id] ?? null,
      updatedAt: row.last_snapshot,
      fee: BLACKWATER_IDS.has(row.house_id) ? 0.15 : 0.05,
    }));
    writeCache('houses', houses);
    return houses;
  } catch (error) {
    if (isFresh(cached, FALLBACK_TTL)) return cached.value;
    throw error;
  }
}

function isBound(recipe) {
  return recipe.bindOnPickup === true || (recipe.bindingKnown !== false && (recipe.tradeable === false || recipe.tradable === false));
}

function itemIds(recipes) {
  const ids = new Set();
  for (const recipe of recipes) {
    if (Number.isSafeInteger(recipe.itemId) && recipe.itemId > 0 && recipe.bindingKnown !== false && !isBound(recipe)) {
      ids.add(recipe.itemId);
    }
    for (const reagent of recipe.reagents) {
      if (Number.isSafeInteger(reagent.id) && reagent.id > 0) ids.add(reagent.id);
    }
  }
  return [...ids].sort((a, b) => a - b);
}

function price(value) {
  return Number.isFinite(value) && value > 0 ? value : null;
}

function count(value) {
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function normalizeQuote({ current, stats }) {
  return {
    lowest: price(current?.min_unit),
    median: price(current?.median_unit),
    market: price(stats?.market_value),
    units: count(current?.quantity),
    soldPerDay: count(stats?.sold_per_day),
  };
}

function marketResult(snapshot, cached, stale) {
  return { quotes: new Map(snapshot.entries), updatedAt: snapshot.updatedAt, cached, stale };
}

export async function getMarket(house, recipes, { force = false, onProgress, signal } = {}) {
  signal?.throwIfAborted();
  const houseKey = String(house?.key ?? house ?? '');
  if (!/^\d+$/.test(houseKey)) throw new Error('Choose an auction house first.');

  const ids = itemIds(recipes);
  const idList = ids.join(',');
  const key = `market:${houseKey}`;
  const stored = readCache(key);
  const cached = stored?.value?.ids === idList ? stored : null;
  if (!force && isFresh(cached, MARKET_TTL)) return marketResult(cached.value, true, false);

  const quotes = new Map();
  const total = Math.ceil(ids.length / MAX_IDS);
  let updatedAt = null;

  try {
    onProgress?.({ completed: 0, total });
    for (let completed = 0; completed < total; completed++) {
      const chunk = ids.slice(completed * MAX_IDS, (completed + 1) * MAX_IDS);
      const data = await request(`/v1/houses/${houseKey}/market?ids=${chunk.join(',')}&limit=${MAX_IDS}`, signal);
      if (!Array.isArray(data.rows) || data.total > data.rows.length) {
        throw new Error('Forever AH returned an incomplete market snapshot.');
      }
      if (Number.isFinite(Date.parse(data.as_of)) && (!updatedAt || Date.parse(data.as_of) < Date.parse(updatedAt))) {
        updatedAt = data.as_of;
      }
      for (const row of data.rows) quotes.set(row.item.item_id, normalizeQuote(row));
      onProgress?.({ completed: completed + 1, total });
    }
    signal?.throwIfAborted();
    const snapshot = { ids: idList, entries: [...quotes], updatedAt };
    writeCache(key, snapshot);
    return marketResult(snapshot, false, false);
  } catch (error) {
    signal?.throwIfAborted();
    if (isFresh(cached, FALLBACK_TTL)) return marketResult(cached.value, true, true);
    throw error;
  }
}

function auctionQuote(quote, basis) {
  if (basis === 'market' && price(quote?.market) !== null) {
    return { unitCost: quote.market, source: 'market' };
  }
  if (price(quote?.lowest) !== null) return { unitCost: quote.lowest, source: 'lowest' };
  return { unitCost: null, source: null };
}

export function getEconomics(recipe, quotes, { fee = 0.05, basis = 'market' } = {}) {
  const reagents = recipe.reagents.map(reagent => {
    const { id, name, quantity, vendorBuy } = reagent;
    const auction = auctionQuote(quotes?.get(id), basis);
    const vendor = price(vendorBuy);
    const useVendor = vendor !== null && (auction.unitCost === null || vendor < auction.unitCost);
    const unitCost = useVendor ? vendor : auction.unitCost;
    const cost = unitCost === null ? null : unitCost * quantity;
    return { id, name, quantity, unitCost, cost, source: useVendor ? 'vendor' : auction.source };
  });

  const missingReagents = reagents.filter(reagent => reagent.cost === null);
  const cost = missingReagents.length ? null : reagents.reduce((sum, reagent) => sum + reagent.cost, 0);
  const bound = isBound(recipe);
  const unknownBinding = recipe.bindingKnown === false;
  const output = bound || unknownBinding ? null : quotes?.get(recipe.itemId);
  const { unitCost: salePrice, source: saleSource } = auctionQuote(output, basis);
  const revenue = salePrice === null ? null : Math.round(salePrice * recipe.quantity);
  const feeBasisPoints = Math.round(fee * 10_000);
  const auctionFee = revenue === null ? null : Math.floor(revenue * feeBasisPoints / 10_000);
  const net = revenue === null ? null : revenue - auctionFee;
  const profit = net === null || cost === null ? null : net - cost;
  const roi = profit === null || cost === 0 ? null : profit / cost;

  let reason = null;
  if (bound) reason = 'bound';
  else if (unknownBinding) reason = 'unknown-binding';
  else if (salePrice === null) reason = 'missing-output';
  else if (cost === null) reason = 'missing-reagents';

  return {
    cost,
    salePrice,
    saleSource,
    revenue,
    fee: auctionFee,
    net,
    profit,
    roi,
    soldPerDay: output?.soldPerDay ?? null,
    reagents,
    missingReagents,
    reason,
  };
}
