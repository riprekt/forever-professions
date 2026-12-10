const API_ORIGIN = 'https://forever-ah.com';
const CACHE_PREFIX = 'forever-professions:v1:';
const REQUEST_INTERVAL = 1_050;
export const MARKET_TTL = 15 * 60_000;
const FALLBACK_TTL = 24 * 60 * 60_000;
const MAX_IDS = 100;
const MAX_RETRY_WAIT = 5_000;
// EU Normal Horde, Blizzard auction house ID 114.
export const AUCTION_HOUSE_KEY = '22';
const MARKET_KEY = `market:${AUCTION_HOUSE_KEY}:shared`;
const LEGACY_MARKET_KEYS = [`market:${AUCTION_HOUSE_KEY}`, `market:${AUCTION_HOUSE_KEY}:blacksmithing`];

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

async function request(path) {
  const run = requestQueue.then(async () => {
    let failure;
    for (let attempt = 0; attempt < 2; attempt++) {
      const wait = Math.max(0, nextRequestAt - Date.now());
      if (wait > MAX_RETRY_WAIT) break;
      await delay(wait);
      nextRequestAt = Date.now() + REQUEST_INTERVAL;

      let response;
      try {
        response = await fetch(`${API_ORIGIN}${path}`, {
          cache: 'no-cache',
          signal: AbortSignal.timeout(12_000),
        });
      } catch (error) {
        if (error.name !== 'TimeoutError' || attempt > 0) throw error;
        failure = error;
        nextRequestAt = Math.max(nextRequestAt, Date.now() + retryDelay(null));
        continue;
      }
      if (response.ok) return response.json();
      failure = Object.assign(new Error(`Forever AH returned HTTP ${response.status}.`), { status: response.status });
      if (response.status !== 429 && response.status !== 503) throw failure;

      const retryAfter = retryDelay(response.headers.get('Retry-After'));
      nextRequestAt = Math.max(nextRequestAt, Date.now() + retryAfter);
      if (retryAfter > MAX_RETRY_WAIT) break;
    }
    throw failure ?? new Error('Forever AH asked us to wait before trying again.');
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

function isBound(recipe) {
  return recipe.bindOnPickup === true || (recipe.bindingKnown !== false && (recipe.tradeable === false || recipe.tradable === false));
}

function hasItemOutput(recipe) {
  return Number.isSafeInteger(recipe.itemId) && recipe.itemId > 0;
}

function itemIds({ recipes, extraItemIds = [] }) {
  const ids = new Set(extraItemIds);
  for (const recipe of recipes) {
    if (hasItemOutput(recipe) && recipe.bindingKnown !== false && !isBound(recipe)) {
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

function olderTimestamp(first, second) {
  if (!Number.isFinite(Date.parse(second))) return first;
  return first === null || Date.parse(second) < Date.parse(first) ? second : first;
}

function savedQuotes(stored, ids) {
  const snapshots = isFresh(stored, FALLBACK_TTL) ? [stored] : LEGACY_MARKET_KEYS.map(readCache)
    .filter(cached => isFresh(cached, FALLBACK_TTL))
    .sort((a, b) => a.savedAt - b.savedAt);
  const needed = new Set(ids);
  const quotes = new Map();
  let updatedAt = null;
  for (const { value } of snapshots) {
    // A later snapshot can also tell us that a formerly priced item has no quote.
    for (const id of value.ids.split(',')) quotes.delete(Number(id));
    const entries = value.entries.filter(([id]) => needed.has(id));
    for (const [id, quote] of entries) quotes.set(id, quote);
    if (entries.length) updatedAt = olderTimestamp(updatedAt, value.updatedAt);
  }
  return { entries: [...quotes], updatedAt };
}

export async function getMarket(catalogs, { force = false, onUpdate, saveSnapshot = true } = {}) {
  // Keep the first catalog's IDs first for progressive display. Cache identity ignores that order.
  const ids = [...new Set(catalogs.flatMap(itemIds))];
  const idList = [...ids].sort((a, b) => a - b).join(',');
  const stored = readCache(MARKET_KEY);
  const fresh = stored?.value?.ids === idList && isFresh(stored, MARKET_TTL);
  if (!force && fresh) return marketResult(stored.value, true, false);

  const previous = savedQuotes(stored, ids);
  const quotes = new Map(previous.entries);
  const total = Math.ceil(ids.length / MAX_IDS);
  let updatedAt = null;
  let result = { quotes, updatedAt, cached: false, stale: false };

  if (previous.entries.length && total > 0) {
    onUpdate?.(marketResult(previous, true, !fresh), { completed: 0, total });
  }

  for (let batch = 0; batch < total; batch++) {
    const chunk = ids.slice(batch * MAX_IDS, (batch + 1) * MAX_IDS);
    const data = await request(`/v1/houses/${AUCTION_HOUSE_KEY}/market?ids=${chunk.join(',')}&limit=${MAX_IDS}`);
    if (!Array.isArray(data?.rows) || data.total > data.rows.length) {
      throw new Error('Forever AH returned an incomplete market snapshot.');
    }

    const requested = new Set(chunk);
    for (const id of requested) quotes.delete(id);
    for (const row of data.rows) {
      if (requested.has(row.item.item_id)) quotes.set(row.item.item_id, normalizeQuote(row));
    }
    updatedAt = olderTimestamp(updatedAt, data.as_of);

    const completed = batch + 1;
    const carriesPrevious = previous.entries.length > 0 && completed < total;
    result = {
      quotes: new Map(quotes),
      updatedAt: carriesPrevious ? olderTimestamp(updatedAt, previous.updatedAt) : updatedAt,
      cached: false,
      stale: carriesPrevious && !fresh,
    };
    onUpdate?.(result, { completed, total });
  }

  if (saveSnapshot) writeCache(MARKET_KEY, { ids: idList, entries: [...quotes], updatedAt });
  return result;
}

function auctionQuote(quote, basis) {
  if (basis === 'market' && price(quote?.market) !== null) {
    return { unitCost: quote.market, source: 'market' };
  }
  if (price(quote?.lowest) !== null) return { unitCost: quote.lowest, source: 'lowest' };
  return { unitCost: null, source: null };
}

export function priceReagent({ id, name, quantity, vendorBuy, vendorOnly }, quotes, basis) {
  const auction = auctionQuote(vendorOnly ? undefined : quotes?.get(id), basis);
  const vendor = price(vendorBuy);
  const useVendor = vendor !== null && (auction.unitCost === null || vendor < auction.unitCost);
  const unitCost = useVendor ? vendor : auction.unitCost;
  const cost = unitCost === null ? null : unitCost * quantity;
  return { id, name, quantity, unitCost, cost, source: useVendor ? 'vendor' : auction.source };
}

export function getEconomics(recipe, quotes, { fee = 0.05, basis = 'market' } = {}) {
  const reagents = recipe.reagents.map(reagent => priceReagent(reagent, quotes, basis));

  const missingReagents = reagents.filter(reagent => reagent.cost === null);
  const cost = missingReagents.length ? null : reagents.reduce((sum, reagent) => sum + reagent.cost, 0);
  const bound = isBound(recipe);
  const unknownBinding = recipe.bindingKnown === false;
  const nonItem = !hasItemOutput(recipe);
  const output = nonItem || bound || unknownBinding ? null : quotes?.get(recipe.itemId);
  const { unitCost: salePrice, source: saleSource } = auctionQuote(output, basis);
  const revenue = salePrice === null ? null : Math.round(salePrice * recipe.quantity);
  const feeBasisPoints = Math.round(fee * 10_000);
  const auctionFee = revenue === null ? null : Math.floor(revenue * feeBasisPoints / 10_000);
  const net = revenue === null ? null : revenue - auctionFee;
  const profit = net === null || cost === null ? null : net - cost;
  const roi = profit === null || cost === 0 ? null : profit / cost;

  let reason = null;
  if (nonItem) reason = 'non-item';
  else if (bound) reason = 'bound';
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
