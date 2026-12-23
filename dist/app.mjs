import { loadCatalog, PROFESSIONS } from './catalogs.mjs';
import itemIconFiles from './item-icons.mjs';
import { ITEM_QUALITIES } from './item-qualities.mjs';
import { buildRouteOptions, chooseRoutePlan, estimateLevelingVendorSales, FULL_LEVELING_RANGE, isLevelingRange, priceLevelingCraft, priceLevelingPlan } from './leveling.mjs';
import { getLevelingRoutes, LEVELING_PATHS } from './leveling-routes.mjs';
import { buildLedger } from './ledger.mjs';
import { AUCTION_HOUSE_KEY, getMarket, MARKET_TTL } from './market.mjs';
import { getAuctionDepth, readAuctionDepth } from './auction-depth.mjs';
import { createMaterialPlanner } from './materials.mjs';
import { getMarginHistory } from './margins.mjs';
import { renderMarginChart } from './margin-chart.mjs';
import { OPPORTUNITY_HALF_WEIGHT_VOLUME } from './opportunity.mjs';
import { PROFESSION_NAMES, maxSkill, normalizeProfile } from './professions.mjs';
import { matchesRanges } from './ranges.mjs';

const $ = id => document.getElementById(id);
const html = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const integer = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const compactVolume = new Intl.NumberFormat(undefined, { notation: 'compact', maximumSignificantDigits: 3 });
const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const PAGE_SIZE = 12;
const MARKET_RETRY_INTERVAL = 2 * 60_000;
const PREFERENCES = 'craft-ledger:preferences';
const levelingPaths = new Map([...PROFESSIONS.keys()].map(id => [id, getLevelingRoutes(id)]));
let profession;
const SOURCE_NAMES = { vendor: 'Vendor', market: '5-day market value', lowest: 'Lowest buyout', listings: 'Current listings', listingsVendor: 'Auctions + vendor' };
const ITEM_RARITIES = new Map([[1, 'Common'], [2, 'Uncommon'], [3, 'Rare'], [4, 'Epic'], [5, 'Legendary']]);
const OPPORTUNITY_METHOD_NAMES = { buy: 'Buy', craft: 'Craft', cheapest: 'Cheapest', either: 'Buy or Craft' };
const sortValue = {
  skill: entry => entry.recipe.skill,
  revenue: entry => entry.buy.revenue,
  volume: entry => entry.buy.soldPerDay,
  buyProfit: entry => entry.buy.profit,
  buyCost: entry => entry.buy.cost,
  craftProfit: entry => entry.craftProfit,
  craftCost: entry => entry.craft.cost,
  cheapestProfit: entry => entry.cheapestProfit,
  cheapestCost: entry => entry.cheapest.cost,
  opportunity: entry => entry.opportunity.score,
};
const preferences = loadPreferences();
const savedFee = preferences.fees?.[AUCTION_HOUSE_KEY];
const savedProfile = normalizeProfile(preferences.profile);

const state = {
  catalog: null,
  levelingRange: FULL_LEVELING_RANGE,
  levelingRoutes: [],
  levelingRoute: null,
  levelingStep: null,
  market: null,
  quotes: null,
  depth: null,
  marketLoading: false,
  marginStrategy: 'cheapest',
  profile: savedProfile,
  onlyAvailable: Boolean(savedProfile) && preferences.onlyAvailable === true,
  nextMarketCheckAt: 0,
  basis: preferences.basis === 'lowest' ? 'lowest' : 'market',
  levelingBasis: preferences.levelingBasis === 'market' ? 'market' : 'lowest',
  fee: Number.isFinite(savedFee) && savedFee >= 0 && savedFee <= 1 ? savedFee : 0.05,
  query: '',
  category: '',
  profitFilter: '',
  ranges: {},
  includeLegacy: false,
  sort: 'opportunity',
  direction: -1,
  page: 1,
  activeRecipe: null,
  entries: [],
  planMaterials: null,
};

function loadPreferences() {
  try { return JSON.parse(localStorage.getItem(PREFERENCES)) || {}; }
  catch { return {}; }
}

function savePreferences() {
  try { localStorage.setItem(PREFERENCES, JSON.stringify(preferences)); }
  catch { /* The current session still has these settings. */ }
}

function setStatus(message, kind) {
  for (const id of ['status', 'leveling-status']) {
    const status = $(id);
    if (status.textContent !== message) status.textContent = message;
    status.dataset.state = kind;
  }
}

function money(value, signed = false) {
  if (!Number.isFinite(value)) return '<span class="price-empty" aria-label="Unavailable">—</span>';
  const absolute = Math.round(Math.abs(value));
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
  const gold = Math.floor(absolute / 10_000);
  const silver = Math.floor(absolute / 100) % 100;
  const copper = absolute % 100;
  const parts = [[gold, 'gold', 'g'], [silver, 'silver', 's'], [copper, 'copper', 'c']];
  const visible = parts.filter(([amount, type]) => amount || (!absolute && type === 'copper'));
  const readable = `${value < 0 ? 'minus ' : signed && value > 0 ? 'plus ' : ''}${visible.map(([amount, type]) => `${amount} ${type}`).join(', ')}`;
  const amounts = visible.map(([amount, type, symbol], index) =>
    `<span class="amount">${index === 0 ? sign : ''}${integer.format(amount)}<span class="coin ${type}">${symbol}</span></span>`);
  return `<span class="price" aria-label="${readable}"><span aria-hidden="true">${amounts.join(' ')}</span></span>`;
}

function categoryOf(recipe) { return recipe.category || 'Other'; }

function isLegacy(recipe) {
  return recipe.legacy === true || recipe.seasonOfDiscovery === true || recipe.availability === 'legacy';
}

function itemLabel(itemId, name, quality = ITEM_QUALITIES[itemId]) {
  const label = html(name);
  const rarity = ITEM_RARITIES.get(quality);
  if (!(itemId > 0) || !rarity) return label;
  return `<span class="item-rarity" data-quality="${quality}" title="${rarity}">${label}<span class="sr-only"> (${rarity})</span></span>`;
}

function recipeLabel(recipe) {
  return `<span class="item-name">${itemLabel(recipe.itemId, recipe.name, recipe.quality)}</span>`;
}

function recipeIcon(recipe) {
  return itemIcon(recipe.itemId, recipe.quality, recipe.spellIcon);
}

function itemIcon(itemId, quality = ITEM_QUALITIES[itemId], file = itemIconFiles[itemId]) {
  const image = file ? `<img src="https://static.icy-veins.com/wp/static/icydb/wowf/icons/${file}.webp" alt="" decoding="async" loading="lazy">` : '';
  const rarity = itemId > 0 && ITEM_RARITIES.has(quality) ? ` data-quality="${quality}"` : '';
  return `<span class="item-icon"${rarity} aria-hidden="true">${image}</span>`;
}

function updateSettingsLabel() {
  const label = basis => basis === 'lowest' ? 'Current listings' : '5-day market value';
  $('leveling-basis').textContent = label(state.levelingBasis);
  $('settings-label').textContent = `${label(state.basis)} · ${decimal.format(state.fee * 100)}% cut`;
}

function hasProfitEstimate({ buy, craftProfit, cheapestProfit }) {
  return [buy.profit, craftProfit, cheapestProfit].some(Number.isFinite);
}

function isProfitable({ buy, craftProfit, cheapestProfit }) {
  return buy.profit > 0 || craftProfit > 0 || cheapestProfit > 0;
}

function rebuildEntries() {
  updateSettingsLabel();
  if (!state.catalog) return;
  if (state.depth) state.depth.collect = state.depth.ledger = new Set();
  const { entries, planMaterials } = buildLedger(state.catalog, state.quotes, state);
  state.entries = entries;
  state.planMaterials = state.basis === state.levelingBasis ? planMaterials :
    createMaterialPlanner(state.catalog.materialRecipes, state.quotes, { basis: state.levelingBasis, profile: state.profile });
  renderSummary();
  renderRows();
  renderLevelingPrices();
  if (state.activeRecipe !== null) renderDetails(state.activeRecipe);
}

function inCatalog(entry) {
  return (state.includeLegacy || !isLegacy(entry.recipe)) && (!state.onlyAvailable || !entry.restriction);
}

function renderSummary() {
  const available = state.entries.filter(inCatalog);
  $('total-count').textContent = state.catalog ? integer.format(available.length) : '—';
  const ready = state.market && state.catalog;
  $('priced-count').textContent = ready ? integer.format(available.filter(hasProfitEstimate).length) : '—';
  $('profit-count').textContent = ready ? integer.format(available.filter(isProfitable).length) : '—';
}

function compareEntries(left, right) {
  const { sort, direction } = state;
  let result = 0;
  if (sort === 'name') {
    result = byName.compare(left.recipe.name, right.recipe.name) * direction;
  } else {
    const first = sortValue[sort](left);
    const second = sortValue[sort](right);
    if (Number.isFinite(first) && Number.isFinite(second)) result = (first - second) * direction;
    else if (Number.isFinite(first) !== Number.isFinite(second)) result = Number.isFinite(first) ? -1 : 1;
  }
  return result || byName.compare(left.recipe.name, right.recipe.name) || left.recipe.id - right.recipe.id;
}

function matches(entry) {
  const { recipe } = entry;
  if (!inCatalog(entry)) return false;
  if (state.category && categoryOf(recipe) !== state.category) return false;
  if (state.profitFilter === 'opportunity' && !(entry.opportunity.score > 0)) return false;
  if (state.profitFilter === 'profitable' && !isProfitable(entry)) return false;
  if (state.profitFilter === 'priced' && !hasProfitEstimate(entry)) return false;
  if (state.profitFilter === 'unpriced' && hasProfitEstimate(entry)) return false;
  if (!matchesRanges(entry, state.ranges)) return false;
  if (!state.query) return true;
  const names = [recipe.name, recipe.outputName, recipe.effect, recipe.buff, recipe.itemId, recipe.id, ...recipe.reagents.map(reagent => reagent.name)].join(' ').toLowerCase();
  return state.query.split(/\s+/).every(term => names.includes(term));
}

function strategyCell(cost, profit, costOnly) {
  if (costOnly) return `<td class="strategy-column"><span class="strategy-cost">Cost</span><strong>${money(cost)}</strong></td>`;
  return `<td class="strategy-column"><strong class="strategy-profit ${priceColor(profit)}">${money(profit, true)}</strong><span class="strategy-cost">Cost ${money(cost)}</span></td>`;
}

function recipeYield(recipe) {
  return recipe.outputName ? `${recipe.outputName} × ${integer.format(recipe.quantity)}` : `Makes ${integer.format(recipe.quantity)}`;
}

function dailyVolume(value) {
  if (value > 0 && value < 0.01) return `&lt;${decimal.format(0.01)}`;
  return Number.isFinite(value) ? decimal.format(value) : '—';
}

function volumeCell(value) {
  const full = dailyVolume(value);
  if (!(value >= 10)) return `<td class="volume-column">${full}</td>`;
  return `<td class="volume-column" title="${full}" aria-label="${full}"><span class="volume-full">${full}</span><span class="volume-short">${compactVolume.format(value)}</span></td>`;
}

function formatOpportunity({ score, method }) {
  if (score === null) return '';
  const formatted = score > 0 && score < 0.01 ? `<${decimal.format(0.01)}` : decimal.format(score);
  return `${formatted}${method ? ` · ${OPPORTUNITY_METHOD_NAMES[method]}` : ''}`;
}

function restrictionLabel(reason, recipe) {
  if (reason === 'profession') return `${recipe.profession} not selected`;
  if (reason === 'unknown-skill') return 'Skill requirement unknown';
  if (reason === 'skill') return `Requires ${recipe.profession} ${recipe.skillApproximate ? '≈' : ''}${recipe.skill}`;
  if (reason === 'cooldown') return 'Cooldowns excluded';
  return '';
}

function renderRows() {
  if (!state.catalog) return;
  const rows = $('rows');
  const focusedRecipe = document.activeElement?.dataset.recipe;
  const entries = state.entries.filter(matches).sort(compareEntries);
  const pages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages);
  const start = (state.page - 1) * PAGE_SIZE;

  const excluded = state.onlyAvailable && state.profile?.skills[PROFESSIONS.get(profession)] === undefined;
  const empty = excluded ? 'Select this profession in My Professions or turn off “Only recipes I can craft”.'
    : 'No recipes match the current filters.';
  rows.innerHTML = entries.slice(start, start + PAGE_SIZE).map(({ recipe, buy, craft, craftProfit, cheapest, cheapestProfit, opportunity, restriction }) => {
    const notes = [categoryOf(recipe)];
    const costOnly = buy.reason === 'non-item';
    if (recipe.effect) notes.push(recipe.effect);
    if (recipe.buff) notes.push(recipe.buff);
    if (recipe.quantity > 1) notes.push(recipeYield(recipe));
    if (isLegacy(recipe)) notes.push('Legacy');
    else if (buy.reason === 'bound') notes.push('Bound');
    const score = restriction ? `<span class="item-restriction">${html(restrictionLabel(restriction, recipe))}</span>`
      : opportunity.score > 0 ? `<span class="item-opportunity">Score ${html(formatOpportunity(opportunity))}</span>` : '';
    return `<tr data-id="${html(recipe.id)}">
      <td><button class="recipe-button" type="button" data-recipe="${html(recipe.id)}">${recipeIcon(recipe)}<span>${recipeLabel(recipe)}<span class="item-sub">${html(notes.join(' · '))}</span>${score}</span></button></td>
      <td class="skill-column">${recipe.skill == null ? '—' : integer.format(recipe.skill)}</td>
      <td class="sale-column">${recipe.effect ? '<span class="muted">Service</span>' : money(buy.revenue)}</td>${volumeCell(buy.soldPerDay)}
      ${strategyCell(buy.cost, buy.profit, costOnly)}${strategyCell(craft.cost, craftProfit, costOnly)}${strategyCell(cheapest.cost, cheapestProfit, costOnly)}
      <td class="open-column" aria-hidden="true"><span class="chevron"></span></td></tr>`;
  }).join('') || `<tr><td class="table-empty" colspan="8">${empty}</td></tr>`;
  if (focusedRecipe) rows.querySelector(`[data-recipe="${CSS.escape(focusedRecipe)}"]`)?.focus({ preventScroll: true });

  $('result-count').textContent = entries.length ? `${integer.format(start + 1)}–${integer.format(Math.min(start + PAGE_SIZE, entries.length))} of ${integer.format(entries.length)} recipes` : '0 recipes';
  $('page').textContent = `${state.page} / ${pages}`;
  $('prev').disabled = state.page === 1;
  $('next').disabled = state.page >= pages;

  document.querySelector('.recipe-table th[aria-sort]')?.removeAttribute('aria-sort');
  document.querySelector('.recipe-table [data-active-sort]')?.removeAttribute('data-active-sort');
  const sortButton = document.querySelector(`.recipe-table [data-sort="${state.sort}"]`);
  sortButton.toggleAttribute('data-active-sort', true);
  sortButton.closest('th').setAttribute('aria-sort', state.direction === 1 ? 'ascending' : 'descending');
}

function detailLine(label, value, className = '') {
  return `<div><dt>${label}</dt><dd class="${className}">${value}</dd></div>`;
}

function priceColor(value) { return value > 0 ? 'gain' : value < 0 ? 'loss' : ''; }

function includesCooldown(reagents) {
  return reagents.some(reagent => reagent.crafts.some(step => step.cooldownSeconds > 0 || includesCooldown(step.reagents)));
}

function comparison(entry) {
  const { buy, craft, craftProfit, cheapest, cheapestProfit } = entry;
  const hasSaleOutput = buy.reason !== 'non-item' && !entry.restriction;
  const estimates = [
    { cost: buy.cost, profit: buy.profit },
    { cost: craft.cost, profit: craftProfit },
    { cost: cheapest.cost, profit: cheapestProfit },
  ];
  const otherCost = Math.min(buy.cost ?? Infinity, craft.cost ?? Infinity);
  const savings = Number.isFinite(otherCost) && cheapest.cost !== null ? otherCost - cheapest.cost : 0;
  const cooldown = includesCooldown(cheapest.reagents) ? '<p class="comparison-note cooldown-note">The cheapest plan includes cooldowns.</p>' : '';
  return `<div class="comparison"><table>
    <caption class="sr-only">Sourcing estimates per finished craft</caption>
    <thead><tr><th scope="col">Per craft</th><th scope="col">Buy</th><th scope="col">Craft</th><th scope="col" class="cheapest-title">Cheapest</th></tr></thead>
    <tbody>
      <tr><th scope="row">Materials</th>${estimates.map(({ cost }) => `<td>${money(cost)}</td>`).join('')}</tr>
      ${hasSaleOutput ? `<tr><th scope="row">Net profit</th>${estimates.map(({ profit }) => `<td class="${priceColor(profit)}">${money(profit, true)}</td>`).join('')}</tr>
      <tr><th scope="row">Return on cost</th>${estimates.map(({ cost, profit }) => `<td>${cost && profit !== null ? percent.format(profit / cost) : '—'}</td>`).join('')}</tr>` : ''}
    </tbody>
  </table></div>${savings > 0 ? `<p class="comparison-note">Cheapest saves ${money(savings)} per craft compared with ${otherCost === buy.cost ? 'Buy' : 'Craft'}.</p>` : ''}${cooldown}`;
}

function craftingTime(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.ceil((seconds % 3600) / 60);
  return [hours ? `${integer.format(hours)}h` : '', minutes ? `${integer.format(minutes)}m` : ''].filter(Boolean).join(' ');
}

function craftSteps(reagent, parent = '') {
  return reagent.crafts.map(step => craftStep(step, reagent, `${parent}${reagent.id}.${step.recipeId}`)).join('');
}

function marketItemName(id, name, quality) {
  const label = itemLabel(id, name || `Item ${id}`, quality);
  if (!Number.isSafeInteger(id) || id <= 0) return label;
  return `<a class="market-item-link" href="https://umbralmarket.com/forever/item/${id}" target="_blank" rel="noopener">${label}</a>`;
}

function reagentLabel(reagent) {
  return `${marketItemName(reagent.id, reagent.name)} × ${integer.format(reagent.quantity)}`;
}

function levelingPreparations(preparations) {
  return preparations.map(item => `
    ${item.training ? `<p class="leveling-source">Train ${itemLabel(item.id, item.name)} at skill ${item.training.skill} · ${money(item.training.fee)}</p>` : ''}
    <p class="leveling-reagents leveling-prep">Craft ${reagentLabel(item)}</p>`).join('');
}

function levelingStep({ from, to, yellow, recipe, crafts, materials, preparations, unlock, fee, alreadyLearned, rankNote }) {
  const source = unlock
    ? `${html(unlock.source)} · <a href="${html(unlock.link)}" target="_blank" rel="noopener">${itemLabel(unlock.items[0].id, unlock.items[0].name)}</a>`
    : fee ? `Trainer · ${money(fee)}` : alreadyLearned ? 'Learned earlier in this route' : 'Learned with profession';
  return `<li class="leveling-step" data-leveling-step="${from}">
    <button type="button" class="leveling-skill" id="leveling-step-${from}" aria-label="Ingredients for skill ${from} to ${to}" aria-controls="leveling-materials" aria-pressed="false">${from}–${to}</button>
    <div>
      <div class="leveling-recipe">
        <button type="button" class="recipe-button" data-leveling-recipe="${recipe.id}">${recipeIcon(recipe)}${recipeLabel(recipe)}</button>
        <span class="leveling-crafts">${to > yellow ? '≈' : ''}${integer.format(crafts)} crafts</span>
      </div>
      <p class="leveling-source">${source}${recipe.station ? ` · ${html(recipe.station)}` : ''}</p>
      ${rankNote ? `<p class="leveling-source">${html(rankNote)}</p>` : ''}
      <p class="leveling-reagents">${materials.map(reagentLabel).join(' · ')}</p>
      <div id="leveling-preparation-${from}">${levelingPreparations(preparations)}</div>
    </div>
  </li>`;
}

function buildScopedRoutes(range) {
  return buildRouteOptions(levelingPaths.get(profession), state.catalog.recipes, range,
    preferences.levelingInventory?.[profession]);
}

function isFullLevelingRange({ current, target }) {
  return current === FULL_LEVELING_RANGE.current && target === FULL_LEVELING_RANGE.target;
}

function applyLevelingRange(range) {
  const key = state.levelingRoute.key;
  state.levelingRoutes = buildScopedRoutes(range);
  state.levelingRange = range;
  (preferences.levelingRanges ??= {})[profession] = range;
  savePreferences();
  selectLevelingRoute(state.levelingRoutes.find(route => route.key === key));
}

function renderLevelingPath() {
  const path = LEVELING_PATHS[profession];
  const { current, target } = state.levelingRange;
  try {
    state.levelingRoutes = buildScopedRoutes(state.levelingRange);
  } catch (error) {
    $('leveling-content').innerHTML = '<p class="leveling-note">The leveling path is unavailable. The recipe ledger is still available.</p>';
    console.warn(error);
    return;
  }
  const choices = state.levelingRoutes.map(({ name, key }) =>
    `<button type="button" class="leveling-route-choice" data-leveling-route="${key}" aria-controls="leveling-steps leveling-materials" aria-pressed="false">
      <strong>${html(name)}</strong>
      <span class="leveling-route-count" id="leveling-route-count-${key}"></span>
      <span class="leveling-route-price" id="leveling-route-price-${key}"></span>
    </button>`).join('');
  $('leveling-content').innerHTML = `
    <form class="leveling-range-form" id="leveling-range-form" aria-label="Leveling skill range" novalidate>
      <label class="range-field" for="leveling-current">Current skill
        <input id="leveling-current" type="number" min="1" max="300" step="1" inputmode="numeric" value="${current}" aria-describedby="leveling-range-error" required>
      </label>
      <label class="range-field" for="leveling-target">Target skill
        <input id="leveling-target" type="number" min="1" max="300" step="1" inputmode="numeric" value="${target}" aria-describedby="leveling-range-error" required>
      </label>
      <button class="primary-button" type="submit">Update range</button>
      <button class="quiet-button" id="leveling-range-reset" type="button">Reset to 1–300</button>
      <p class="range-error" id="leveling-range-error" role="status"></p>
      <p class="leveling-note" id="leveling-range-assumptions">The estimate includes recipe costs for this range.</p>
    </form>
    <div class="leveling-route-choices" role="group" aria-label="Choose a leveling route">${choices}</div>
    <div class="leveling-intro">
      <p class="leveling-note">Budget picks the lowest raw cost across all three recipe lists. Craft counts include preparation and vary with skill-ups.</p>
      <a class="leveling-link" href="#leveling-materials">Jump to shopping list</a>
    </div>
    <div class="leveling-grid">
      <section class="leveling-sheet" aria-labelledby="leveling-steps-title">
        <div class="leveling-sheet-head">
          <div class="leveling-intro">
            <h3 id="leveling-steps-title">What to craft</h3>
            <a class="leveling-link" href="${html(path.trainers)}" target="_blank" rel="noopener">Trainer locations</a>
          </div>
        </div>
        <ol class="leveling-steps" id="leveling-steps"></ol>
      </section>
      <section class="leveling-sheet leveling-materials" id="leveling-materials" aria-labelledby="leveling-materials-title" tabindex="-1">
        <div class="leveling-sheet-head">
          <div>
            <h3 id="leveling-materials-title">Shopping list</h3>
            <p class="leveling-scope" id="leveling-scope" role="status"></p>
          </div>
          <dl class="leveling-budget">
            <div><dt id="leveling-cost-label"></dt><dd id="leveling-cost"></dd></div>
            <div id="leveling-craft-budget" hidden><dt>Craft intermediates</dt><dd id="leveling-craft-cost"></dd></div>
            <div id="leveling-vendor-budget" hidden><dt id="leveling-vendor-label"></dt><dd id="leveling-vendor-sales"></dd></div>
            <div id="leveling-net-budget" hidden><dt>Est. net leveling cost</dt><dd id="leveling-net-cost"></dd></div>
          </dl>
          <p class="leveling-budget-note" id="leveling-cost-note"></p>
          <p class="leveling-note" id="leveling-shopping-note"></p>
          <div class="leveling-shopping-actions" id="leveling-shopping-actions" hidden>
            <button type="button" class="quiet-button" id="leveling-clear">Show full route</button>
            <button type="button" class="quiet-button leveling-back" id="leveling-back">Back to selected step</button>
          </div>
          <div class="leveling-shopping-actions" id="leveling-shopping-copy" hidden>
            <button type="button" class="quiet-button" id="leveling-copy">Copy remaining list</button>
            <p class="leveling-note" id="leveling-copy-status" role="status"></p>
            <textarea id="leveling-copy-text" aria-label="Remaining shopping list" rows="5" readonly hidden></textarea>
          </div>
        </div>
        <div class="leveling-shopping-columns" id="leveling-shopping-columns" aria-hidden="true" hidden>
          <span>Material</span><span>Have</span><span>Need</span><span>Est. cost</span>
        </div>
        <ul class="leveling-shopping" id="leveling-shopping"></ul>
        <dl class="leveling-fees" id="leveling-fees">
          <div><dt>Profession ranks</dt><dd id="leveling-rank-fees"></dd></div>
          <div><dt>Trainer recipes</dt><dd id="leveling-recipe-fees"></dd></div>
        </dl>
      </section>
    </div>
    <p class="leveling-note leveling-source leveling-credits">Route estimates use current pricing settings and trainer fees before discounts. Fastest measures craft count.</p>`;
  const form = $('leveling-range-form');
  const currentInput = $('leveling-current');
  const targetInput = $('leveling-target');
  const errorOutput = $('leveling-range-error');
  function clearRangeError() {
    currentInput.removeAttribute('aria-invalid');
    targetInput.removeAttribute('aria-invalid');
    errorOutput.textContent = '';
  }
  form.addEventListener('input', clearRangeError);
  form.addEventListener('submit', event => {
    event.preventDefault();
    clearRangeError();
    const range = { current: currentInput.valueAsNumber, target: targetInput.valueAsNumber };
    const invalid = [currentInput, targetInput].filter(input => !input.validity.valid);
    if (invalid.length || !isLevelingRange(range)) {
      for (const input of invalid.length ? invalid : [targetInput]) input.setAttribute('aria-invalid', 'true');
      errorOutput.textContent = invalid.length
        ? 'Enter whole skill levels from 1 to 300.'
        : 'Target skill must be at least your current skill.';
      (invalid[0] ?? targetInput).focus();
      return;
    }
    applyLevelingRange(range);
  });
  $('leveling-range-reset').addEventListener('click', () => {
    currentInput.value = FULL_LEVELING_RANGE.current;
    targetInput.value = FULL_LEVELING_RANGE.target;
    clearRangeError();
    applyLevelingRange(FULL_LEVELING_RANGE);
  });
  selectLevelingRoute(state.levelingRoutes[0]);
}

function selectLevelingRoute(route) {
  state.levelingRoute = route;
  const { current, target } = state.levelingRange;
  const fullRange = isFullLevelingRange(state.levelingRange);
  $('leveling-title-range').textContent = current === target ? String(target) : `${current}–${target}`;
  $('leveling-range-assumptions').hidden = fullRange || current === target;
  $('leveling-clear').textContent = fullRange ? 'Show full route' : `Show ${current}–${target} list`;
  for (const choice of $('leveling-content').querySelectorAll('[data-leveling-route]')) {
    choice.setAttribute('aria-pressed', String(choice.dataset.levelingRoute === route.key));
  }
  renderLevelingSteps(route.plan);
  selectLevelingStep(null);
}

function renderLevelingSteps(plan) {
  $('leveling-steps').innerHTML = plan.steps.length
    ? plan.steps.map(levelingStep).join('')
    : '<li class="leveling-empty">You’re already at your target skill.</li>';
  $('leveling-rank-fees').innerHTML = money(plan.rankFees);
  $('leveling-recipe-fees').innerHTML = money(plan.recipeFees);
}

function selectLevelingStep(step) {
  displayLevelingStep(step);
  renderLevelingPrices();
}

function displayLevelingStep(step) {
  const previous = state.levelingStep;
  if (previous) $(`leveling-step-${previous.from}`)?.setAttribute('aria-pressed', 'false');
  if (step) $(`leveling-step-${step.from}`).setAttribute('aria-pressed', 'true');
  state.levelingStep = step;
  const route = state.levelingRoute;
  const { current, target } = state.levelingRange;
  $('leveling-scope').textContent = step
    ? `Skill ${step.from}–${step.to}`
    : isFullLevelingRange(state.levelingRange) ? 'Full route · Skill 1–300'
      : current === target ? `Skill ${target}` : `Remaining route · Skill ${current}–${target}`;
  $('leveling-shopping-actions').hidden = !step;
  $('leveling-fees').hidden = Boolean(step) || current === target;
  $('leveling-materials').toggleAttribute('data-range', Boolean(step));
  renderLevelingShopping(step ?? route.plan);
}

function levelingHaveField({ id, name }, craftKey) {
  const inventory = preferences.levelingInventory?.[profession];
  return `<label class="leveling-have">
    <span class="leveling-stock-label" aria-hidden="true">Have</span>
    <input type="text" inputmode="numeric" pattern="[0-9]*" placeholder="0" value="${html(inventory?.[id] ?? '')}"
      data-leveling-have="${id}" ${craftKey ? `data-leveling-craft-have="${html(craftKey)}"` : ''} aria-label="Have ${html(name)}">
  </label>`;
}

function renderLevelingShopping({ materials, steps }) {
  const selected = state.levelingStep;
  const shopping = $('leveling-shopping');
  const focused = document.activeElement;
  const focusedItem = focused?.dataset.levelingHave;
  $('leveling-shopping-columns').hidden = !materials.length;
  $('leveling-shopping-copy').hidden = !materials.length;
  // Keep the Have fields for crafted intermediates available even when none
  // have to be bought. These rows never add a purchase to the copied list.
  const rows = new Map(materials.map(item => [item.id, { ...item }]));
  for (const step of steps ?? []) {
    for (const { id, name, quantity } of step.preparations) {
      const row = rows.get(id) ?? { id, name, quantity: 0 };
      row.crafting = (row.crafting ?? 0) + quantity;
      rows.set(id, row);
    }
  }
  shopping.innerHTML = [...rows.values()].sort((a, b) => byName.compare(a.name, b.name)).map(item =>
    `<li>
      <span class="leveling-item">${itemIcon(item.id)}<span>${reagentLabel({ ...item, quantity: item.quantity + (item.crafting ?? 0) })}
        ${item.crafting ? `<small>Craft ${integer.format(item.crafting)} from listed materials</small>` : ''}</span></span>
      ${levelingHaveField(item)}
      <span class="leveling-need"><span class="sr-only">Need </span><span class="leveling-stock-label" aria-hidden="true">Need</span><span id="leveling-need-${item.id}">0</span></span>
      <span class="leveling-item-price" id="leveling-price-${item.id}"><small>Included</small></span>
      <div class="leveling-fills" id="leveling-fills-${item.id}" hidden></div>
      ${selected ? `<div class="leveling-craft-details" id="leveling-craft-${item.id}" hidden></div>` : ''}
    </li>`).join('') || '<li class="leveling-empty">No materials needed.</li>';
  if (focusedItem) {
    const field = shopping.querySelector(`[data-leveling-have="${focusedItem}"]`);
    if (field) {
      field.value = focused.value;
      field.focus({ preventScroll: true });
      field.setSelectionRange(focused.selectionStart, focused.selectionEnd);
    }
  }
}

function updateLevelingPlan(route, plan) {
  const previous = route.plan;
  route.plan = plan;
  if (route !== state.levelingRoute) return;
  const skill = state.levelingStep?.from;
  const step = plan.steps.find(s => s.from <= skill && skill < s.to);
  renderLevelingSteps(plan);
  if (step && previous.path === plan.path) {
    state.levelingStep = step;
    $(`leveling-step-${step.from}`).setAttribute('aria-pressed', 'true');
  } else displayLevelingStep(step ?? null);
}

function levelingMissingPrices(count) {
  return count ? `${integer.format(count)} ${count === 1 ? 'item still needs' : 'items still need'} a price.` : '';
}

function renderLevelingPrices() {
  if (!state.levelingRoute) return;
  const { quotes, levelingBasis: basis, depth } = state;
  if (depth) depth.collect = depth.leveling = new Set();
  const inventory = preferences.levelingInventory?.[profession];
  const totals = new Map(state.levelingRoutes.map(route => {
    const { plan, price: cost } = chooseRoutePlan(route, quotes, basis, inventory);
    if (plan !== route.plan) updateLevelingPlan(route, plan);
    $(`leveling-route-count-${route.key}`).textContent =
      `${integer.format(plan.recipeCount)} recipes · ≈${integer.format(plan.craftCount)} crafts`;
    const sale = estimateLevelingVendorSales(plan);
    const netCost = cost.total !== null && sale.total !== null ? cost.total - sale.total : null;
    return [route.key, { plan, cost, sale, netCost }];
  }));
  const priced = [...totals.values()].map(({ cost }) => cost.total).filter(total => total !== null);
  const routeHasSteps = state.levelingRange.current < state.levelingRange.target;
  const cheapest = routeHasSteps && priced.length > 1 ? Math.min(...priced) : null;
  for (const [key, { plan, cost, netCost }] of totals) {
    const { total } = cost;
    const lowest = total !== null && total === cheapest;
    const short = cost.materials.find(item => item.availability === 'short');
    let note = '';
    if (short) note = `${short.name} · ${integer.format(short.shortfall)} short`;
    else if (total === null) note = levelingMissingPrices(cost.missing);
    else if (routeHasSteps && priced.length === 1) note = 'Only fully priced route';
    else if (lowest) note = 'Lowest raw cost';
    if (total !== null && routeHasSteps && key === 'budget' && plan.path.key !== 'budget') {
      note += ` · Uses ${plan.path.name} steps`;
    }
    $(`leveling-route-price-${key}`).innerHTML = `
      <span class="leveling-route-cost"><span>Raw cost</span>${money(total)}</span>
      <span class="leveling-route-cost"><span>After vendor sales</span>${money(netCost)}</span>
      ${note ? `<span class="leveling-route-price-note">${html(note)}</span>` : ''}`;
  }
  const selected = state.levelingStep;
  const { cost, sale, netCost } = totals.get(state.levelingRoute.key);
  const { materials, missing, knownCost, total } = selected
    ? priceLevelingPlan(selected, quotes, basis, inventory)
    : cost;
  const showVendorBudget = !selected && routeHasSteps;
  $('leveling-vendor-budget').hidden = !showVendorBudget;
  $('leveling-net-budget').hidden = !showVendorBudget;
  if (showVendorBudget) {
    $('leveling-vendor-label').textContent = sale.missing ? 'Known vendor proceeds' : 'Est. vendor proceeds';
    $('leveling-vendor-sales').innerHTML = money(sale.total ?? sale.knownTotal);
    $('leveling-net-cost').innerHTML = money(netCost);
  }
  const craft = selected ? priceLevelingCraft(selected, materials, inventory, state.planMaterials) : null;
  const canCraft = Boolean(craft?.usedCrafting);
  $('leveling-copy').textContent = canCraft ? 'Copy remaining buy list' : 'Copy remaining list';
  $('leveling-craft-budget').hidden = !canCraft;
  $('leveling-craft-cost').innerHTML = money(craft?.cost);
  const costLabel = selected ? (canCraft ? 'Buy remaining materials' : 'Est. remaining cost') : 'Est. raw cost';
  $('leveling-cost-label').textContent = missing ? (canCraft ? 'Known buy subtotal' : 'Known subtotal') : costLabel;
  $('leveling-cost').innerHTML = money(total ?? knownCost);
  const craftNote = state.profile ? 'Intermediate costs use My Professions.' : 'Craft estimates assume you know the intermediate recipes.';
  $('leveling-shopping-note').textContent = !routeHasSteps ? '' : selected
    ? canCraft ? craftNote : 'Ingredients for this step’s estimated crafts.'
    : state.levelingRoute.key === 'budget' && state.levelingRoute.plan.path.key !== 'budget'
      ? `Uses the ${state.levelingRoute.plan.path.name} steps. The list includes extra crafts and shared training fees.`
      : state.levelingRoute.note;
  $('leveling-cost-note').textContent = [
    levelingMissingPrices(missing),
    basis === 'market' && routeHasSteps ? 'Historical estimate. Choose Current listings to check quantities at each price.' : '',
    canCraft && craft.cost === null ? 'Craft estimate unavailable.' : '',
    !selected && routeHasSteps && !missing ? 'Includes materials, recipe purchases and training.' : '',
    showVendorBudget && netCost === null ? 'Net cost needs complete material and vendor prices.' : '',
  ].filter(Boolean).join(' ');
  const crafted = new Map(craft?.reagents.filter(reagent => reagent.craftQuantity > 0).map(reagent => [reagent.id, reagent]));
  for (const { id, quantity, cost, source, fills, availability, shortfall } of materials) {
    $(`leveling-need-${id}`).textContent = integer.format(quantity);
    const reagent = crafted.get(id);
    const label = availability === 'short' ? `${integer.format(shortfall)} short`
      : availability === 'truncated' ? 'More prices needed'
        : availability === 'unknown' ? 'Quantity unverified'
          : quantity === 0 ? 'On hand' : SOURCE_NAMES[source] ?? 'Unpriced';
    $(`leveling-price-${id}`).innerHTML = reagent
      ? `<span class="leveling-price-compare"><span>Buy ${money(cost)}${availability ? `<small>${label}</small>` : ''}</span><span>Craft ${money(reagent.cost)}</span></span>`
      : `${money(cost)}<small>${label}</small>`;
    const breakdown = $(`leveling-fills-${id}`);
    breakdown.hidden = !fills?.length;
    if (!breakdown.hidden) {
      const open = breakdown.querySelector('details')?.open;
      breakdown.innerHTML = `<details${open ? ' open' : ''}><summary>Purchase prices · ${integer.format(fills.length)} ${fills.length === 1 ? 'tier' : 'tiers'}</summary>
        ${fills.map(fill => `<div>${integer.format(fill.units)} × ${money(fill.unit)}${fill.vendor ? ' from vendor' : ''}</div>`).join('')}</details>`;
    }
    if (selected) {
      const details = $(`leveling-craft-${id}`);
      details.hidden = !reagent?.crafts.length;
      if (details.hidden) details.replaceChildren();
      else renderCraftDetails(details, craftSteps(reagent));
    }
  }
  updateLevelingCopy();
  if (depth) {
    depth.collect = null;
    queueMicrotask(loadRequiredListings);
  }
}

function updateLevelingCopy() {
  const invalid = $('leveling-shopping').querySelector('[aria-invalid="true"]');
  $('leveling-copy').disabled = Boolean(invalid);
  $('leveling-copy-status').textContent = invalid ? 'Enter a whole quantity of 0 or more.' : '';
  $('leveling-copy-text').hidden = true;
}

async function copyLevelingShopping() {
  const route = state.levelingRoute;
  const step = state.levelingStep;
  const inventory = preferences.levelingInventory?.[profession];
  const { materials, missing } = priceLevelingPlan(step ?? route.plan, state.quotes, state.levelingBasis, inventory);
  const items = materials.filter(item => item.quantity > 0).sort((a, b) => byName.compare(a.name, b.name));
  const estimates = [`${$('leveling-cost-label').textContent} · ${$('leveling-cost').textContent}`];
  for (const id of ['leveling-vendor-budget', 'leveling-net-budget']) {
    const summary = $(id);
    if (!summary.hidden) {
      estimates.push(`${summary.querySelector('dt').textContent} · ${summary.querySelector('dd').textContent}`);
    }
  }
  const text = [
    `${PROFESSIONS.get(profession)} · ${route.name} · ${$('leveling-scope').textContent}`,
    items.map(({ quantity, name }) => `${integer.format(quantity)} × ${name}`).join('\n') || 'No items to buy.',
    [...estimates, step ? levelingMissingPrices(missing) : $('leveling-cost-note').textContent].filter(Boolean).join('\n'),
  ].join('\n\n');
  const status = $('leveling-copy-status');
  const fallback = $('leveling-copy-text');
  try {
    await navigator.clipboard.writeText(text);
    if (state.levelingRoute !== route || state.levelingStep?.from !== step?.from) return;
    fallback.hidden = true;
    status.textContent = 'Shopping list copied.';
  } catch {
    if (state.levelingRoute !== route || state.levelingStep?.from !== step?.from) return;
    fallback.value = text;
    fallback.hidden = false;
    status.textContent = 'Select and copy the shopping list.';
    fallback.focus();
    fallback.select();
  }
}

function renderCraftDetails(container, contents) {
  const expanded = new Set([...container.querySelectorAll('details[open]')].map(step => step.dataset.step));
  const focused = container.contains(document.activeElement) ? document.activeElement : null;
  const focusedStep = focused?.closest('summary')?.parentElement.dataset.step;
  const drafts = [...container.querySelectorAll('[data-leveling-craft-have]')].filter(input =>
    input === focused || input.hasAttribute('aria-invalid'));
  container.innerHTML = contents;
  for (const step of container.querySelectorAll('details[data-step]')) {
    step.open = expanded.has(step.dataset.step);
    if (step.dataset.step === focusedStep) step.querySelector('summary').focus({ preventScroll: true });
  }
  for (const draft of drafts) {
    const key = CSS.escape(draft.dataset.levelingCraftHave);
    const input = container.querySelector(`[data-leveling-craft-have="${key}"]`);
    if (!input) continue;
    input.value = draft.value;
    if (draft.hasAttribute('aria-invalid')) input.setAttribute('aria-invalid', 'true');
    if (draft === focused) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(draft.selectionStart, draft.selectionEnd, draft.selectionDirection);
    }
  }
  if (focused?.id === 'margin-strategy') container.querySelector('#margin-strategy')?.focus({ preventScroll: true });
}

function craftStep(step, item, key) {
  const skill = step.skill == null ? '' : `${step.skillApproximate ? '≈' : ''}${integer.format(step.skill)}`;
  const requirements = [[step.profession, skill].filter(Boolean).join(' ')];
  if (step.name !== item.name) requirements.push(step.name);
  if (step.batches > 1 && step.cooldownSeconds) requirements.push(`${integer.format(step.batches)} crafts`);
  if (step.station) requirements.push(step.station);
  if (step.tools?.length) requirements.push(...step.tools);
  if (step.cooldownSeconds) requirements.push(`${craftingTime(step.cooldownSeconds)} cooldown per craft`);
  const inputs = step.reagents.map(reagent => {
    const { need } = reagent;
    const editable = need !== undefined;
    const source = editable ? (need === 0 ? 'On hand' : SOURCE_NAMES[reagent.buySource] ?? 'Unpriced') : materialSourcing(reagent);
    const material = `<div class="craft-input">${itemIcon(reagent.id)}<div>${reagentLabel(reagent)} · ${money(reagent.cost)}
      <small>${html(source)}</small></div></div>`;
    return editable
      ? `<li class="leveling-craft-stock">${material}${levelingHaveField(reagent, `${key}.${reagent.id}`)}
        <span class="leveling-need"><span class="leveling-stock-label">Need</span> ${integer.format(need)}</span></li>`
      : `<li>${material}${craftSteps(reagent, `${key}.`)}</li>`;
  }).join('');
  return `<div class="craft-step"><details data-step="${html(key)}"><summary>Make ${integer.format(step.quantity)} ${itemLabel(item.id, item.name)} · ${money(step.cost)}</summary>
    ${inputs ? `<ul>${inputs}</ul>` : ''}</details>
    ${requirements.length ? `<p>${html(requirements.join(' · '))}</p>` : ''}</div>`;
}

function materialSourcing(reagent) {
  const desc = [];
  if (reagent.buyQuantity > 0 && reagent.buySource) desc.push(`Buy ${integer.format(reagent.buyQuantity)} · ${SOURCE_NAMES[reagent.buySource]}`);
  if (reagent.craftQuantity > 0) desc.push(`Craft ${integer.format(reagent.craftQuantity)}`);
  if (reagent.surplus > 0) desc.push(`${integer.format(reagent.surplus)} left over`);
  return desc.join(' · ') || 'Price unavailable';
}

function materialPlan(plan, method) {
  return plan.reagents.map(reagent => `<li class="material-row">${itemIcon(reagent.id)}
    <div>${reagentLabel(reagent)}<small>${html(materialSourcing(reagent))}</small></div>
    <span>${money(reagent.cost)}</span>${craftSteps(reagent, `${method}.`)}</li>`).join('');
}

function renderDetails(id) {
  const entry = state.entries.find(candidate => String(candidate.recipe.id) === id);
  if (!entry) return false;
  const { recipe, buy, craft, cheapest, opportunity, restriction } = entry;
  const { reason, revenue, fee, net, salePrice, saleSource, soldPerDay } = buy;
  const loading = $('status').dataset.state === 'loading';
  const notes = [categoryOf(recipe)];
  if (reason !== 'non-item') notes.push(recipeYield(recipe));
  if (recipe.effect) notes.push(recipe.effect);
  if (recipe.buff) notes.push(recipe.buff);
  if (recipe.skill != null) notes.unshift(`Skill ${recipe.skillApproximate ? '≈' : ''}${integer.format(recipe.skill)}`);
  if (recipe.specialization) notes.push(recipe.specialization);
  if (recipe.cooldownSeconds) notes.push(`${craftingTime(recipe.cooldownSeconds)} cooldown`);
  const warnings = [];
  if (restriction) warnings.push(`My Professions · ${html(restrictionLabel(restriction, recipe))}. Profit and Opportunity are hidden.`);
  if (isLegacy(recipe)) warnings.push('This recipe is flagged as legacy in the game data. Its availability in WoW: Forever is unconfirmed.');
  else if (recipe.availability === 'client') warnings.push('The game client lists this recipe. Its in-game acquisition is unconfirmed.');
  if (recipe.effect) warnings.push('This enchant is applied directly to gear. Estimates cover materials only.');
  else if (reason === 'non-item') warnings.push('This recipe modifies an existing item. The ledger estimates its material cost.');
  else if (reason === 'bound') warnings.push('The crafted item is bound and cannot be sold on the auction house.');
  else if (reason === 'unknown-binding') warnings.push('The crafted item’s tradeability is unverified.');
  else if (!loading && !state.market) warnings.push('Auction prices are unavailable for this view.');
  else if (!loading && reason === 'missing-output') warnings.push('No sale price is available for this item under the current pricing settings.');
  if (loading && (reason === 'missing-output' || cheapest.missingReagents.length)) warnings.push('Some auction prices are still loading.');
  else if (state.market && cheapest.missingReagents.length) warnings.push('Some materials have no priced source.');
  const materials = materialPlan(cheapest, 'cheapest');
  const craftWarning = craft.blockedByCycle ? 'An intermediate recipe depends on its own output.' :
    craft.missingReagents.length ? 'Some items in this plan could not be priced.' : '';
  const saleBasis = saleSource ? ` <small class="muted">(${SOURCE_NAMES[saleSource]})</small>` : '';
  const demand = dailyVolume(soldPerDay);
  const score = formatOpportunity(opportunity);
  const margin = getMarginHistory(recipe, state.catalog.materialRecipes, state.market?.history, {
    fee: state.fee, strategy: state.marginStrategy, profile: state.profile,
  });

  const detail = $('recipe-detail');
  renderCraftDetails(detail, `
    <div class="detail-title">${recipeIcon(recipe)}<div><h2 id="recipe-title">${marketItemName(recipe.itemId, recipe.name, recipe.quality)}</h2><p class="detail-meta">${html(notes.join(' · '))}</p></div></div>
    ${warnings.map(warning => `<p class="detail-reason">${warning}</p>`).join('')}
    ${comparison(entry)}
    ${renderMarginChart(margin, { fee: state.fee, strategy: state.marginStrategy, loading: loading && !state.market?.history, money })}
    ${reason === 'non-item' ? '' : `<dl class="detail-list">
      ${detailLine(`Sale price per item${saleBasis}`, money(salePrice))}
      ${detailLine('Gross sale value', money(revenue))}
      ${detailLine(`Auction cut (${decimal.format(state.fee * 100)}%)`, money(fee))}
      ${detailLine('Net sale proceeds', money(net))}
    </dl>
    <p class="detail-meta">Est. EU average sales/day ${demand}${score ? ` · Opportunity ${html(score)}` : ''}</p>`}
    <h3 class="detail-heading">Cheapest materials</h3>
    ${materials ? `<ul class="material-list">${materials}</ul>` : '<p class="muted">No item reagents listed in the game data.</p>'}
    ${craft.usedCrafting ? `<details class="craft-breakdown" data-step="craft-materials"><summary>Craft materials</summary>
      ${craftWarning ? `<p class="comparison-note">${craftWarning}</p>` : ''}
      <ul class="material-list">${materialPlan(craft, 'craft')}</ul></details>` : ''}
    ${recipe.source ? `<p class="detail-meta">Source · ${html(recipe.source)}</p>` : ''}
    ${recipe.station ? `<p class="detail-meta">Crafting station · ${html(recipe.station)}</p>` : ''}
    ${recipe.tools?.length ? `<p class="detail-meta">Required tools · ${html(recipe.tools.join(', '))}</p>` : ''}
    <p class="detail-foot">${state.profile ? 'Material plans use My Professions and assume you know the recipes and have the required tools and stations.' : 'Estimates assume access to all listed professions, recipes, tools, stations and cooldowns.'} Available stacks can affect purchase costs. TradeSkillMaster estimates daily sales for an average EU auction house. <a href="https://umbralmarket.com/forever" target="_blank" rel="noopener">Data by Umbral Market</a>.</p>`);
  return true;
}

function marketDate(market) {
  const time = Date.parse(market.updatedAt);
  return Number.isFinite(time) ? timestamp.format(time) : '';
}

// Collect only multi-unit orders that need a price ladder, separately for
// each view. A single unit can use the minimum from the whole-house scan.
function attachListings(market) {
  const seconds = Date.parse(market.updatedAt) / 1000;
  if (!market.hasBuyouts) {
    state.depth = null;
    state.quotes = market.quotes;
    return;
  }
  if (state.depth?.seconds !== seconds) {
    state.depth = {
      seconds, books: readAuctionDepth(market.quotes.keys(), seconds),
      ledger: new Set(), leveling: new Set(), collect: null, request: null,
    };
  }
  const depth = state.depth;
  function getBook(id) {
    depth.collect?.add(id);
    return depth.books.get(id);
  }
  state.quotes = new Map();
  for (const [id, quote] of market.quotes) {
    state.quotes.set(id, quote.lowest ? { ...quote, getBook } : quote);
  }
}

async function loadRequiredListings() {
  const { depth } = state;
  if (!depth || !state.catalog || document.visibilityState !== 'visible') return;
  const leveling = !$('leveling').hidden;
  const status = $(leveling ? 'leveling-listings' : 'ledger-listings');
  const ids = leveling ? depth.leveling : depth.ledger;
  const key = [profession, leveling, ...ids].join(',');
  if (depth.request?.key === key && Date.now() < depth.request.retryAt) return;
  const request = depth.request = { key, retryAt: Infinity };
  const active = () => depth === state.depth && depth.request === request && document.visibilityState === 'visible';
  const remaining = [...ids].filter(id => !depth.books.has(id));
  status.hidden = !remaining.length;
  if (!remaining.length) return;
  const progress = count => {
    status.textContent = `Checking listing quantities · ${ids.size - remaining.length + count} of ${ids.size} items`;
  };
  progress(0);
  await getAuctionDepth(remaining, depth.seconds, {
    shouldContinue: active,
    onProgress(books, count) {
      progress(count);
      for (const [id, book] of books) depth.books.set(id, book);
      if (leveling && state.basis !== 'lowest') renderLevelingPrices();
      else rebuildEntries();
    },
  });
  if (!active()) {
    if (depth.request === request) depth.request = null;
    return;
  }
  const missing = remaining.some(id => !depth.books.has(id));
  status.hidden = !missing;
  if (missing) {
    status.textContent = 'Some listing quantities are unavailable. Incomplete orders have no total.';
    request.retryAt = Date.now() + MARKET_RETRY_INTERVAL;
  }
}

function showMarket(market) {
  const alreadyShown = state.market?.quotes === market.quotes;
  state.market = market;
  if (!alreadyShown) {
    attachListings(market);
    rebuildEntries();
  }
  else if (state.activeRecipe !== null) renderDetails(state.activeRecipe);
}

function marketStatus(market, unchanged, aged) {
  const date = marketDate(market);
  if (!market.history) return 'History unavailable · Using lowest buyouts';
  if (!market.hasBuyouts) return 'Buyouts and EU sales unavailable · Five-day prices only';
  if (market.failed.length === 2) return `Showing saved prices from ${date} · Retrying…`;
  if (market.failed.includes('history')) return `Buyouts from ${date} · History is behind`;
  if (market.failed.includes('items')) return `Buyouts and EU sales are behind · ${date}`;
  if (aged) return `Older market snapshot · ${date}`;
  return unchanged ? `No newer auction snapshot · ${date}` : `Market snapshot · ${date}`;
}

async function loadMarket(force = false) {
  if (state.marketLoading || (!force && Date.now() < state.nextMarketCheckAt)) return;
  state.marketLoading = true;
  const previous = state.market;
  let nextCheck = MARKET_TTL;
  $('refresh').disabled = true;
  $('refresh').setAttribute('aria-busy', 'true');
  setStatus(previous ? 'Checking for new auction prices…' : 'Loading auction prices…', 'loading');

  try {
    const market = await getMarket({
      // The visible-tab timer already handles backoff, including retries after a manual check.
      force: force || Boolean(previous),
      onUpdate(snapshot) {
        if (previous && snapshot.cached) return;
        const message = snapshot.cached ? `Showing saved prices from ${marketDate(snapshot)} · Checking for updates…`
          : snapshot.hasBuyouts ? 'Buyouts loaded · Loading five-day prices…'
            : 'Five-day prices loaded · Loading buyouts and EU sales…';
        setStatus(message, 'loading');
        showMarket(snapshot);
      },
    });
    if (market.failed.length) nextCheck = MARKET_RETRY_INTERVAL;
    const aged = Date.now() - Date.parse(market.updatedAt) > 3 * 60 * 60_000;
    const unchanged = force && previous?.updatedAt === market.updatedAt && market.cached;
    setStatus(marketStatus(market, unchanged, aged), market.failed.length || aged ? 'stale' : 'ready');
    showMarket(market);
  } catch (error) {
    nextCheck = MARKET_RETRY_INTERVAL;
    const date = state.market && marketDate(state.market);
    setStatus(date ? `Couldn’t refresh · Showing prices from ${date}` : 'Prices unavailable · Retrying automatically', 'error');
    if (state.activeRecipe !== null) renderDetails(state.activeRecipe);
    console.warn(error);
  } finally {
    state.marketLoading = false;
    state.nextMarketCheckAt = Date.now() + nextCheck;
    $('refresh').disabled = false;
    $('refresh').removeAttribute('aria-busy');
  }
}

function refreshVisibleMarket() {
  if (document.visibilityState === 'visible') {
    void loadMarket();
    void loadRequiredListings();
  }
}

function renderCatalog(catalog) {
  state.catalog = catalog;
  $('catalog-warning').hidden = !catalog.incomplete;
  const categories = [...new Set(state.catalog.recipes.map(categoryOf))].sort(byName.compare);
  $('category').insertAdjacentHTML('beforeend', categories.map(category => `<option value="${html(category)}">${html(category)}</option>`).join(''));
  $('legacy-control').hidden = !state.catalog.recipes.some(isLegacy);
  const source = state.catalog.source;
  const link = state.catalog.sourceUrl;
  const build = state.catalog.build ? ` · ${html(state.catalog.build)}` : '';
  if (source && typeof source === 'string') {
    $('catalog-credit').innerHTML = `Recipes from ${link && /^https:\/\//.test(link) ? `<a href="${html(link)}" target="_blank" rel="noopener">${html(source)}</a>` : html(source)}${build}.`;
  }
  renderLevelingPath();
  rebuildEntries();
}

function resetPage() { state.page = 1; renderRows(); }

const rangeForm = $('range-filters');
const rangeToggle = $('toggle-ranges');
const skillInputs = [$('min-skill'), $('max-skill')];
const costInputs = [$('min-cost'), $('max-cost')];
const profitInput = $('min-profit');
const volumeInput = $('min-volume');
const rangeInputs = [...skillInputs, ...costInputs, profitInput, volumeInput];

function readBounds(inputs, multiplier, invalidMessage, reversedMessage) {
  const values = inputs.map(input => {
    if (input.value === '') return null;
    return multiplier === null ? input.valueAsNumber : Math.round(input.valueAsNumber * multiplier);
  });
  const validNumber = multiplier === null ? Number.isFinite : Number.isSafeInteger;
  const invalid = inputs.filter((input, index) => !input.validity.valid || (values[index] !== null && !validNumber(values[index])));
  if (invalid.length) return { error: invalidMessage, invalid };
  const [min, max = null] = values;
  if (min !== null && max !== null && min > max) return { error: reversedMessage, invalid: inputs };
  return { min, max };
}

function updateRangeFilters() {
  const estimateMethod = $('estimate-method').value;
  const skill = readBounds(skillInputs, 1, 'Enter skill as a non-negative whole number.', 'Minimum skill must be at most maximum skill.');
  const cost = readBounds(costInputs, 10_000, 'Enter a gold amount with up to four decimal places.', 'Minimum cost must be at most maximum cost.');
  const profit = readBounds([profitInput], 10_000, 'Enter minimum profit in gold with up to four decimal places.');
  const volume = readBounds([volumeInput], null, 'Enter minimum sales per day as a non-negative number.');
  const failure = [skill, cost, profit, volume].find(bounds => bounds.error);
  $('clear-ranges').disabled = estimateMethod === 'either' && !rangeInputs.some(input => input.value !== '' || input.validity.badInput);
  for (const input of rangeInputs) input.removeAttribute('aria-invalid');
  $('range-error').textContent = failure?.error ?? '';
  if (failure) {
    for (const input of failure.invalid) input.setAttribute('aria-invalid', 'true');
    return;
  }

  state.ranges = {
    minSkill: skill.min, maxSkill: skill.max,
    minCost: cost.min, maxCost: cost.max,
    minProfit: profit.min, minVolume: volume.min,
    estimateMethod,
  };
  const active = [skill, cost, profit, volume].filter(({ min, max }) => min !== null || max !== null).length;
  $('range-count').hidden = active === 0;
  $('range-count').textContent = active ? `(${active})` : '';
  rangeToggle.toggleAttribute('data-filtered', active > 0);
  resetPage();
}

rangeToggle.addEventListener('click', () => {
  rangeForm.hidden = !rangeForm.hidden;
  rangeToggle.setAttribute('aria-expanded', String(!rangeForm.hidden));
});
rangeForm.addEventListener('input', updateRangeFilters);
rangeForm.addEventListener('submit', event => event.preventDefault());
$('clear-ranges').addEventListener('click', () => { rangeForm.reset(); updateRangeFilters(); });

$('search').addEventListener('input', event => { state.query = event.target.value.trim().toLowerCase(); resetPage(); });
$('category').addEventListener('change', event => { state.category = event.target.value; resetPage(); });
$('profit-filter').addEventListener('change', event => { state.profitFilter = event.target.value; resetPage(); });
$('include-legacy').addEventListener('change', event => { state.includeLegacy = event.target.checked; renderSummary(); resetPage(); });
$('only-available').addEventListener('change', event => {
  state.onlyAvailable = event.target.checked;
  preferences.onlyAvailable = state.onlyAvailable;
  savePreferences();
  renderSummary();
  resetPage();
});
$('refresh').addEventListener('click', () => loadMarket(true));
$('prev').addEventListener('click', () => { state.page -= 1; renderRows(); $('ledger').scrollIntoView({ block: 'start' }); });
$('next').addEventListener('click', () => { state.page += 1; renderRows(); $('ledger').scrollIntoView({ block: 'start' }); });

for (const button of document.querySelectorAll('[data-sort]')) {
  button.addEventListener('click', () => {
    const sort = button.dataset.sort;
    const ascending = sort === 'name' || sort === 'skill' || sort.endsWith('Cost');
    state.direction = state.sort === sort ? -state.direction : ascending ? 1 : -1;
    state.sort = sort;
    resetPage();
  });
}

function openRecipe(id) {
  if (!renderDetails(id)) return;
  state.activeRecipe = id;
  $('recipe-dialog').showModal();
}

$('recipe-detail').addEventListener('change', ({ target }) => {
  if (target.id !== 'margin-strategy') return;
  state.marginStrategy = target.value;
  renderDetails(state.activeRecipe);
});

$('rows').addEventListener('click', event => {
  const row = event.target.closest('tr[data-id]');
  if (row) openRecipe(row.dataset.id);
});
$('leveling-content').addEventListener('input', ({ target: input }) => {
  if (!input.matches('[data-leveling-have]')) return;
  const quantity = Number(input.value);
  const valid = input.validity.valid && Number.isSafeInteger(quantity);
  if (valid) {
    input.removeAttribute('aria-invalid');
    const id = input.dataset.levelingHave;
    const inventory = ((preferences.levelingInventory ??= {})[profession] ??= {});
    if (quantity > 0) inventory[id] = quantity;
    else delete inventory[id];
    for (const other of $('leveling-shopping').querySelectorAll(`[data-leveling-have="${id}"]`)) {
      if (other === input) continue;
      other.value = quantity > 0 ? String(quantity) : '';
      other.removeAttribute('aria-invalid');
    }
    savePreferences();
    const updated = buildScopedRoutes(state.levelingRange);
    for (const route of state.levelingRoutes) {
      const { plans, splits } = updated.find(candidate => candidate.key === route.key);
      Object.assign(route, { plans, splits });
    }
    renderLevelingPrices();
  } else {
    input.setAttribute('aria-invalid', 'true');
    updateLevelingCopy();
  }
});
$('leveling-content').addEventListener('click', event => {
  const control = event.target.closest('button, a');
  if (control?.matches('a')) return;
  if (control?.dataset.levelingRecipe) {
    openRecipe(control.dataset.levelingRecipe);
    return;
  }
  if (control?.dataset.levelingRoute) {
    const route = state.levelingRoutes.find(candidate => candidate.key === control.dataset.levelingRoute);
    if (route !== state.levelingRoute) selectLevelingRoute(route);
    return;
  }
  if (control?.id === 'leveling-clear') {
    selectLevelingStep(null);
    $('leveling-materials').focus({ preventScroll: true });
    return;
  }
  if (control?.id === 'leveling-back') {
    $(`leveling-step-${state.levelingStep.from}`).focus();
    return;
  }
  if (control?.id === 'leveling-copy') {
    void copyLevelingShopping();
    return;
  }
  const row = event.target.closest('[data-leveling-step]');
  if (!row) return;
  const step = state.levelingRoute.plan.steps.find(candidate => candidate.from === Number(row.dataset.levelingStep));
  const selection = state.levelingStep === step ? null : step;
  selectLevelingStep(selection);
  if (selection && window.matchMedia('(max-width: 850px)').matches) {
    $('leveling-materials').focus({ preventScroll: true });
    $('leveling-materials').scrollIntoView({ block: 'start' });
  }
});
$('recipe-dialog').addEventListener('close', () => { state.activeRecipe = null; });
$('recipe-dialog').addEventListener('click', event => { if (event.target === $('recipe-dialog')) $('recipe-dialog').close(); });
document.addEventListener('error', event => {
  if (event.target instanceof HTMLImageElement && event.target.parentElement?.classList.contains('item-icon')) {
    event.target.remove();
  }
}, true);

function updateProfileLabel() {
  const profile = state.profile;
  $('open-profile').toggleAttribute('data-active', Boolean(profile));
  $('profile-filter').hidden = !profile;
  $('only-available').checked = state.onlyAvailable;
  $('profile-count').hidden = !profile;
  $('profile-summary').hidden = !profile;
  if (!profile) return;
  const name = PROFESSIONS.get(profession);
  const skill = profile.skills[name];
  const summary = skill === undefined ? `${name} not selected` : skill === null ? 'Any skill' : `${name} ${skill}`;
  $('profile-count').textContent = `${Object.keys(profile.skills).length}/${PROFESSION_NAMES.length}`;
  $('profile-summary').textContent = profile.allowCooldowns ? summary : `${summary} · No cooldowns`;
}

$('profile-rows').innerHTML = PROFESSION_NAMES.map(name => `
  <div class="profile-row">
    <label><input type="checkbox" value="${name}"> ${name}</label>
    <input type="number" min="1" max="${maxSkill(name)}" step="1" inputmode="numeric" placeholder="Any" aria-label="${name} skill">
  </div>`).join('');
const profileRows = [...$('profile-rows').children].map(row => ({
  toggle: row.querySelector('[type=checkbox]'),
  skill: row.querySelector('[type=number]'),
}));

function updateProfileFields() {
  const selected = profileRows.filter(({ toggle }) => toggle.checked).length;
  $('profile-all').checked = selected === profileRows.length;
  $('profile-all').indeterminate = selected > 0 && selected < profileRows.length;
  for (const { toggle, skill } of profileRows) skill.disabled = !toggle.checked;
  $('profile-error').textContent = selected ? '' : 'Select at least one profession.';
  $('profile-form').querySelector('[type=submit]').disabled = !selected;
}

function fillProfile(profile) {
  for (const { toggle, skill } of profileRows) {
    toggle.checked = !profile || Object.hasOwn(profile.skills, toggle.value);
    skill.value = profile?.skills[toggle.value] ?? '';
  }
  $('profile-cooldowns').checked = profile?.allowCooldowns ?? true;
  updateProfileFields();
}

$('open-profile').addEventListener('click', () => {
  fillProfile(state.profile);
  $('profile-dialog').showModal();
  $('profile-dialog').scrollTop = 0;
});
$('profile-all').addEventListener('change', event => {
  for (const { toggle } of profileRows) toggle.checked = event.target.checked;
  updateProfileFields();
});
$('profile-rows').addEventListener('change', updateProfileFields);
$('reset-profile').addEventListener('click', () => fillProfile(null));
$('cancel-profile').addEventListener('click', () => $('profile-dialog').close());
$('profile-form').addEventListener('submit', event => {
  event.preventDefault();
  const skills = {};
  for (const { toggle, skill } of profileRows) {
    if (toggle.checked) skills[toggle.value] = skill.value === '' ? null : skill.valueAsNumber;
  }
  state.profile = normalizeProfile({ skills, allowCooldowns: $('profile-cooldowns').checked });
  if (!state.profile) {
    state.onlyAvailable = false;
    delete preferences.onlyAvailable;
  }
  preferences.profile = state.profile;
  savePreferences();
  updateProfileLabel();
  state.page = 1;
  rebuildEntries();
  $('profile-dialog').close();
});

function updateBasisHelp() {
  $('basis-help').textContent = $('basis').value === 'lowest'
    ? 'Buy the cheapest available units first, then move up each price tier. Incomplete orders have no total. Sale estimates use the lowest listing.'
    : 'Historical estimate for this view. Averages up to five daily market values, with current listings as a fallback. Historical prices do not check available quantities.';
}

function openSettings() {
  $('basis').value = $('leveling').hidden ? state.basis : state.levelingBasis;
  $('fee').value = (state.fee * 100).toFixed(2).replace(/\.?0+$/, '');
  updateBasisHelp();
  $('settings-dialog').showModal();
}

for (const button of document.querySelectorAll('[data-open-settings]')) {
  button.addEventListener('click', openSettings);
}
$('basis').addEventListener('change', updateBasisHelp);
$('cancel-settings').addEventListener('click', () => $('settings-dialog').close());
$('settings-form').addEventListener('submit', event => {
  event.preventDefault();
  const setting = $('leveling').hidden ? 'basis' : 'levelingBasis';
  state[setting] = preferences[setting] = $('basis').value;
  state.fee = $('fee').valueAsNumber / 100;
  (preferences.fees ??= {})[AUCTION_HOUSE_KEY] = state.fee;
  savePreferences();
  state.page = 1;
  rebuildEntries();
  $('settings-dialog').close();
});

document.addEventListener('keydown', event => {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || $('ledger').hidden || document.querySelector('dialog[open]')) return;
  if (event.target.closest('input, textarea, select, [contenteditable]')) return;
  event.preventDefault();
  $('search').focus();
});

$('opportunity-formula').textContent = `Base score = best positive net profit in gold × sales/day ÷ (sales/day + ${OPPORTUNITY_HALF_WEIGHT_VOLUME}).`;
$('opportunity-weight').textContent = `At ${OPPORTUNITY_HALF_WEIGHT_VOLUME} estimated sales per day, profit gets half weight. The label shows which sourcing method gives that profit.`;

const professionLinks = document.querySelectorAll('.site-nav [data-profession]');

function resetProfessionView() {
  if (state.depth) state.depth.request = null;
  $('ledger-listings').hidden = $('leveling-listings').hidden = true;
  Object.assign(state, {
    catalog: null, entries: [], planMaterials: null, activeRecipe: null,
    levelingRoutes: [], levelingRoute: null, levelingStep: null,
    query: '', category: '', profitFilter: '', includeLegacy: false,
    sort: 'opportunity', direction: -1,
  });
  $('recipe-dialog').close();
  $('settings-dialog').close();
  $('profile-dialog').close();
  $('search').value = '';
  $('category').length = 1;
  $('profit-filter').value = '';
  $('include-legacy').checked = false;
  $('legacy-control').hidden = true;
  rangeForm.reset();
  rangeForm.hidden = true;
  rangeToggle.setAttribute('aria-expanded', 'false');
  updateRangeFilters();
  for (const id of ['total-count', 'priced-count', 'profit-count']) $(id).textContent = '—';
  $('prev').disabled = true;
  $('next').disabled = true;
  $('page').textContent = '—';
  $('rows').innerHTML = '<tr><td class="table-empty" colspan="8">Loading recipes…</td></tr>';
  $('result-count').textContent = 'Loading recipes…';
  $('catalog-credit').textContent = '';
  $('catalog-warning').hidden = true;
  $('leveling-title-range').textContent = '';
  $('leveling-content').innerHTML = '<p class="leveling-note">Loading the leveling path…</p>';
}

async function selectProfession() {
  const requested = new URLSearchParams(location.search).get('profession');
  const selected = PROFESSIONS.has(requested) ? requested : 'tailoring';
  if (selected === profession) return;
  if (profession) resetProfessionView();
  profession = selected;
  updateProfileLabel();

  const savedRange = preferences.levelingRanges?.[profession];
  state.levelingRange = isLevelingRange(savedRange) ? savedRange : FULL_LEVELING_RANGE;
  const name = PROFESSIONS.get(profession);
  document.title = `${name} · The Craft Ledger`;
  document.querySelector('meta[name="description"]').content = `Level WoW: Forever ${name} from 1 to 300 and estimate crafting costs and profits using five-day market prices.`;
  $('profession-title').textContent = name;
  $('profession-title').closest('.profession').dataset.profession = profession;
  $('skill-legend').textContent = `${name} skill`;
  $('recipe-caption').textContent = `${name} opportunity scores, estimated EU average sales per day, material costs, and net profit`;
  for (const link of professionLinks) {
    if (link.dataset.profession === profession) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }

  try {
    const catalog = await loadCatalog(selected);
    if (selected !== profession || state.catalog?.recipes === catalog.recipes) return;
    renderCatalog(catalog);
    if (location.hash === '#leveling-materials') $('leveling-materials')?.scrollIntoView();
  } catch (error) {
    if (selected !== profession) return;
    $('rows').innerHTML = '<tr><td class="table-empty" colspan="8">Couldn’t load the recipe catalog. Reload the page to retry.</td></tr>';
    $('result-count').textContent = 'Catalog unavailable';
    $('leveling-content').textContent = 'Couldn’t load the recipe catalog. Reload the page to retry.';
    console.warn(error);
  }
}

function updateView() {
  const leveling = location.hash === '#leveling' || location.hash === '#leveling-materials';
  $('ledger').hidden = leveling;
  $('leveling').hidden = !leveling;
  $(leveling ? 'ledger-view' : 'leveling-view').removeAttribute('aria-current');
  $(leveling ? 'leveling-view' : 'ledger-view').setAttribute('aria-current', 'page');
  const skip = document.querySelector('.skip-link');
  skip.href = leveling ? '#leveling' : '#ledger';
  skip.textContent = leveling ? 'Skip to leveling path' : 'Skip to recipe ledger';
  for (const link of professionLinks) {
    link.hash = leveling ? 'leveling' : '';
  }
  queueMicrotask(loadRequiredListings);
}

for (const link of professionLinks) {
  link.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (link.href !== location.href) history.pushState(null, '', link.href);
    updateView();
    void selectProfession();
    window.scrollTo(0, 0);
  });
}
window.addEventListener('popstate', () => {
  updateView();
  void selectProfession();
});
window.addEventListener('hashchange', () => {
  updateView();
  $(location.hash.slice(1))?.scrollIntoView();
});
updateView();
void selectProfession();
document.addEventListener('visibilitychange', refreshVisibleMarket);
setInterval(refreshVisibleMarket, 60_000);
void loadMarket();
