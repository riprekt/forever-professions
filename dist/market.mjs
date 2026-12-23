const API = 'https://umbralmarket.com/api/forever/v1';
const HOUSE_ID = 114;
const HOUSE_SET = 'B';
const CACHE_KEY = `forever-professions:v2:eu:${HOUSE_ID}`;
export const MARKET_TTL = 15 * 60_000;
const FALLBACK_TTL = 24 * 60 * 60_000;
const DAY_SECONDS = 86_400;
const MARKET_DAYS = 5;
// Keep the existing key for saved auction fee preferences.
export const AUCTION_HOUSE_KEY = '22';

const feeds = {
  items: { path: `items?region=eu&set=${HOUSE_SET}&faction=horde`, normalize: normalizeItems },
  history: { path: `history?region=eu&house=${HOUSE_ID}`, normalize: normalizeHistory },
};
const pending = new Map();
const retryAt = new Map();
let memoryCache;

async function request(path) {
  if (Date.now() < retryAt.get(path)) throw new Error('Umbral Market asked us to wait before retrying.');
  const response = await fetch(`${API}/${path}`, { cache: 'no-cache', signal: AbortSignal.timeout(12_000) });
  if (!response.ok) {
    const after = response.headers.get('Retry-After');
    if (after) {
      const seconds = Number(after);
      retryAt.set(path, Number.isFinite(seconds) ? Date.now() + seconds * 1_000 : Date.parse(after));
    }
    throw new Error(`Umbral Market returned HTTP ${response.status}.`);
  }
  return response.json();
}

function load(path, normalize) {
  if (!pending.has(path)) {
    pending.set(path, request(path).then(normalize).finally(() => pending.delete(path)));
  }
  return pending.get(path);
}

function readCache() {
  let saved = memoryCache;
  try {
    const stored = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (stored && (!saved || stored.checkedAt > saved.checkedAt)) saved = stored;
  } catch {
    // Storage can be disabled or contain invalid JSON.
  }
  const recent = feed => validTimestamp(feed?.ts) && Date.now() - feed.ts * 1_000 < FALLBACK_TTL;
  const { items, history, checkedAt, latest } = saved ?? {};
  const validItems = recent(items) && Array.isArray(items.entries) && items.entries.length &&
    items.entries.every(entry => Array.isArray(entry) && Number.isSafeInteger(entry[0]) && price(entry[1]) !== null);
  const validHistory = recent(history) && Array.isArray(history.days) && history.days.length &&
    history.items && !Array.isArray(history.items) && typeof history.items === 'object' &&
    Object.values(history.items).every(Array.isArray);
  return {
    items: validItems ? items : null,
    history: validHistory ? history : null,
    checkedAt,
    latest: validTimestamp(latest) ? latest : 0,
  };
}

function writeCache(snapshot) {
  memoryCache = snapshot;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // The in-memory cache also works without storage permission.
  }
}

function isBound(recipe) {
  return recipe.bindOnPickup === true || (recipe.bindingKnown !== false && (recipe.tradeable === false || recipe.tradable === false));
}

function hasItemOutput(recipe) {
  return Number.isSafeInteger(recipe.itemId) && recipe.itemId > 0;
}

export function getAuctionRestriction(recipe) {
  if (!hasItemOutput(recipe)) return 'non-item';
  if (isBound(recipe)) return 'bound';
  if (recipe.bindingKnown === false) return 'unknown-binding';
  return null;
}

function price(value) {
  return Number.isFinite(value) && value > 0 ? value : null;
}

function count(value) {
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function getMarketDays() {
  const today = Math.floor(Date.now() / (1_000 * DAY_SECONDS)) * DAY_SECONDS;
  const firstDay = today - (MARKET_DAYS - 1) * DAY_SECONDS;
  return Array.from({ length: MARKET_DAYS }, (_, index) => firstDay + index * DAY_SECONDS);
}

function recentDays(days) {
  const window = getMarketDays();
  const firstDay = window[0];
  const today = window.at(-1);
  return days.flatMap((day, index) => Number.isSafeInteger(day) && day >= firstDay && day <= today ? [index] : []);
}

function validTimestamp(ts) {
  return Number.isSafeInteger(ts) && ts > 0 && ts * 1_000 <= Date.now() + 5 * 60_000;
}

function checkHouse(data) {
  if (data?.region !== 'eu' || data.house !== HOUSE_ID || data.set !== HOUSE_SET ||
      data.faction !== 'horde' || !validTimestamp(data.ts) || !Array.isArray(data.fields)) {
    throw new Error('Expected an EU Normal Horde auction snapshot.');
  }
}

function latestTimestamp(data) {
  const house = data?.region === 'eu' && data.sets?.find(set => set.set === HOUSE_SET && set.houses?.horde === HOUSE_ID);
  if (!validTimestamp(house?.updated)) throw new Error('Missing EU Normal Horde scan time.');
  return house.updated;
}

export function normalizeItems(data) {
  checkHouse(data);
  const { fields, rows, ts } = data;
  const idIndex = fields.indexOf('id');
  const priceIndex = fields.indexOf('minp');
  const salesIndex = fields.indexOf('sold_per_day');
  if (!Array.isArray(rows) || [idIndex, priceIndex, salesIndex].includes(-1)) {
    throw new Error('Umbral Market returned an incomplete price list.');
  }

  // Random suffixes have separate listings but share an item ID and one EU sales estimate.
  const entries = new Map();
  for (const row of rows) {
    const id = row?.[idIndex];
    const lowest = price(row?.[priceIndex]);
    if (!Number.isSafeInteger(id) || id <= 0 || lowest === null) continue;
    const previous = entries.get(id);
    if (!previous || lowest < previous[1]) entries.set(id, [id, lowest, count(row[salesIndex])]);
  }
  if (!entries.size) throw new Error('Umbral Market returned no usable buyouts.');
  return { ts, entries: [...entries.values()] };
}

export function normalizeHistory(data) {
  checkHouse(data);
  const { days, fields, items, ts } = data;
  const column = fields.indexOf('mkt');
  if (data.res !== '1d' || !Array.isArray(days) || column < 0 || !items || typeof items !== 'object' || Array.isArray(items)) {
    throw new Error('Umbral Market returned an incomplete price history.');
  }
  const indices = recentDays(days);
  const daily = {};
  for (const [id, series] of Object.entries(items)) {
    if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0 || !Array.isArray(series)) continue;
    const values = indices.map(index => price(series[index]?.[column]));
    if (values.some(value => value !== null)) daily[id] = values;
  }
  if (!Object.keys(daily).length) throw new Error('Umbral Market returned no recent daily prices.');
  return { ts, days: indices.map(index => days[index]), items: daily };
}

function marketResult({ items, history }, cached, failed = []) {
  const quotes = new Map();
  for (const [id, lowest, soldPerDay] of items?.entries ?? []) {
    quotes.set(id, { lowest, soldPerDay });
  }
  if (history) {
    // Re-evaluate the window on cache hits, including across UTC midnight.
    const indices = recentDays(history.days);
    for (const [key, daily] of Object.entries(history.items)) {
      const prices = indices.map(index => daily[index]).filter(value => value !== null);
      if (!prices.length) continue;
      const id = Number(key);
      const market = Math.round(prices.reduce((sum, value) => sum + value, 0) / prices.length);
      quotes.set(id, { ...quotes.get(id), market });
    }
  }
  const updatedAt = new Date((items?.ts ?? history.ts) * 1_000).toISOString();
  return { quotes, updatedAt, history, hasBuyouts: Boolean(items), cached, failed };
}

export async function getMarket({ force = false, onUpdate } = {}) {
  const snapshot = readCache();
  const { items, history, checkedAt } = snapshot;
  const saved = items || history ? marketResult(snapshot, true) : null;
  const complete = items && history && items.ts === snapshot.latest && history.ts === snapshot.latest;
  if (!force && complete && Date.now() - checkedAt < MARKET_TTL) return saved;
  if (saved) onUpdate?.(saved);

  // The house list is small. Only download the full feeds for a new scan or to fill a gap.
  let latest = snapshot.latest;
  if (saved) {
    try {
      latest = Math.max(latest, await load('houses?region=eu', latestTimestamp));
    } catch (error) {
      if (complete) throw error;
      // The missing feed can still recover without the scan time.
    }
  }
  const needed = Object.keys(feeds).filter(key => !snapshot[key] || snapshot[key].ts < latest);
  let received = 0;
  await Promise.all(needed.map(async key => {
    const { path, normalize } = feeds[key];
    let feed;
    try {
      feed = await load(path, normalize);
    } catch {
      // Keep any saved data. The timestamp comparison below identifies feeds to retry.
      return;
    }
    if (!snapshot[key] || feed.ts > snapshot[key].ts) {
      snapshot[key] = feed;
      received++;
      if (!saved && received === 1 && needed.length > 1) onUpdate?.(marketResult(snapshot, false));
    }
  }));
  if (!saved && !received) throw new Error('Umbral Market prices are unavailable.');
  // The two endpoints can roll over at slightly different times.
  latest = Math.max(latest, snapshot.items?.ts ?? 0, snapshot.history?.ts ?? 0);
  const failed = Object.keys(feeds).filter(key => snapshot[key]?.ts !== latest);
  snapshot.checkedAt = Date.now();
  snapshot.latest = latest;
  writeCache(snapshot);
  return received ? marketResult(snapshot, false, failed) : { ...saved, failed };
}

function auctionQuote(quote, basis) {
  if (basis === 'market' && price(quote?.market) !== null) {
    return { unitCost: quote.market, source: 'market' };
  }
  if (price(quote?.lowest) !== null) return { unitCost: quote.lowest, source: 'lowest' };
  return { unitCost: null, source: null };
}

// Offset skips units already allocated to another ingredient in the same craft.
export function priceReagent({ id, name, quantity, vendorBuy, vendorOnly }, quotes, basis, offset = 0) {
  const quote = vendorOnly ? undefined : quotes?.get(id);
  const auction = auctionQuote(quote, basis);
  const vendor = price(vendorBuy);
  const useVendor = vendor !== null && (auction.unitCost === null || vendor <= auction.unitCost);
  if (!useVendor && auction.source === 'lowest' && (quote.book !== undefined || (quote.getBook && quantity + offset > 1))) {
    const book = quote.getBook ? quote.getBook(id) : quote.book;
    const line = { id, name, quantity, source: 'listings', cost: null, unitCost: null };
    if (!book) return { ...line, availability: 'unknown' };

    let remaining = quantity;
    let cost = 0;
    const fills = [];
    for (const [unit, available] of book.levels) {
      if (vendor !== null && unit >= vendor) break;
      const skipped = Math.min(available, offset);
      offset -= skipped;
      const units = Math.min(remaining, available - skipped);
      if (!units) continue;
      fills.push({ units, unit });
      cost += units * unit;
      remaining -= units;
      if (!remaining) break;
    }
    if (remaining && book.more && (vendor === null || book.levels.at(-1)?.[0] < vendor)) {
      return { ...line, availability: 'truncated', shortfall: remaining, fills };
    }
    if (remaining && vendor === null) return { ...line, availability: 'short', shortfall: remaining, fills };
    if (remaining) {
      line.source = fills.length ? 'listingsVendor' : 'vendor';
      fills.push({ units: remaining, unit: vendor, vendor: true });
      cost += remaining * vendor;
    }
    return { ...line, cost, unitCost: cost / quantity, fills };
  }
  const unitCost = useVendor ? vendor : auction.unitCost;
  const cost = unitCost === null ? null : unitCost * quantity;
  return { id, name, quantity, unitCost, cost, source: useVendor ? 'vendor' : auction.source };
}

export function combinedReagents(recipe) {
  const byId = new Map();
  for (const reagent of recipe.reagents) {
    const previous = byId.get(reagent.id);
    byId.set(reagent.id, previous ? { ...previous, quantity: previous.quantity + reagent.quantity } : reagent);
  }
  return [...byId.values()];
}

export function getEconomics(recipe, quotes, { fee = 0.05, basis = 'market' } = {}) {
  const reagents = combinedReagents(recipe).map(reagent => priceReagent(reagent, quotes, basis));

  const missingReagents = reagents.filter(reagent => reagent.cost === null);
  const cost = missingReagents.length ? null : reagents.reduce((sum, reagent) => sum + reagent.cost, 0);
  const restriction = getAuctionRestriction(recipe);
  const output = restriction === null ? quotes?.get(recipe.itemId) : null;
  const { unitCost: salePrice, source: saleSource } = auctionQuote(output, basis);
  const revenue = salePrice === null ? null : Math.round(salePrice * recipe.quantity);
  const feeBasisPoints = Math.round(fee * 10_000);
  const auctionFee = revenue === null ? null : Math.floor(revenue * feeBasisPoints / 10_000);
  const net = revenue === null ? null : revenue - auctionFee;
  const profit = net === null || cost === null ? null : net - cost;
  const roi = profit === null || cost === 0 ? null : profit / cost;

  let reason = restriction;
  if (reason === null) {
    if (salePrice === null) reason = 'missing-output';
    else if (cost === null) reason = 'missing-reagents';
  }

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
