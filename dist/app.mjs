import itemIconFiles from './item-icons.mjs';
import { AUCTION_HOUSE_KEY, getEconomics, getMarket } from './market.mjs';
import { createMaterialPlanner } from './materials.mjs';
import { getOpportunity, OPPORTUNITY_HALF_WEIGHT_VOLUME } from './opportunity.mjs';
import { matchesRanges } from './ranges.mjs';

const $ = id => document.getElementById(id);
const html = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const integer = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const PAGE_SIZE = 12;
const PREFERENCES = 'craft-ledger:preferences';
const PROFESSIONS = new Map([
  ['tailoring', 'Tailoring'],
  ['blacksmithing', 'Blacksmithing'],
]);
const requestedProfession = new URLSearchParams(location.search).get('profession');
const profession = PROFESSIONS.has(requestedProfession) ? requestedProfession : 'tailoring';
const SOURCE_NAMES = { vendor: 'Vendor', market: 'Market value', lowest: 'Lowest buyout' };
const OPPORTUNITY_METHOD_NAMES = { buy: 'Buy', craft: 'Craft', either: 'Either' };
const sortValue = {
  skill: entry => entry.recipe.skill,
  revenue: entry => entry.buy.revenue,
  volume: entry => entry.buy.soldPerDay,
  buyProfit: entry => entry.buy.profit,
  buyCost: entry => entry.buy.cost,
  craftProfit: entry => entry.craftProfit,
  craftCost: entry => entry.craft.cost,
  opportunity: entry => entry.opportunity.score,
};
const preferences = loadPreferences();
const savedFee = preferences.fees?.[AUCTION_HOUSE_KEY];

const state = {
  catalog: null,
  market: null,
  basis: preferences.basis === 'lowest' ? 'lowest' : 'market',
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
  const status = $('status');
  if (status.textContent !== message) status.textContent = message;
  status.dataset.state = kind;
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
  return `<span class="price" aria-label="${readable}"><span aria-hidden="true">${sign}${visible.map(([amount, type, symbol]) => `<span class="amount">${integer.format(amount)}</span><span class="coin ${type}">${symbol}</span>`).join('')}</span></span>`;
}

function categoryOf(recipe) { return recipe.category || 'Other'; }

function isLegacy(recipe) {
  return recipe.legacy === true || recipe.seasonOfDiscovery === true || recipe.availability === 'legacy';
}

function itemIcon(itemId) {
  const file = itemIconFiles[itemId];
  const image = file ? `<img src="https://static.icy-veins.com/wp/static/icydb/wowf/icons/${file}.webp" alt="" decoding="async" loading="lazy">` : '';
  return `<span class="item-icon" aria-hidden="true">${image}</span>`;
}

function updateSettingsLabel() {
  $('settings-label').textContent = `${SOURCE_NAMES[state.basis]} · ${decimal.format(state.fee * 100)}% cut`;
}

function hasProfitEstimate({ buy, craftProfit }) {
  return Number.isFinite(buy.profit) || Number.isFinite(craftProfit);
}

function isProfitable({ buy, craftProfit }) { return buy.profit > 0 || craftProfit > 0; }

function rebuildEntries() {
  const recipes = state.catalog?.recipes ?? [];
  const quotes = state.market?.quotes;
  const planMaterials = createMaterialPlanner(recipes, quotes, { basis: state.basis });
  state.entries = recipes.map(recipe => {
    const buy = getEconomics(recipe, quotes, { fee: state.fee, basis: state.basis });
    const craft = planMaterials(recipe);
    const craftProfit = craft.cost === null || buy.net === null ? null : buy.net - craft.cost;
    const opportunity = getOpportunity(buy.profit, craftProfit, buy.soldPerDay);
    return { recipe, buy, craft, craftProfit, opportunity };
  });
  const available = state.entries.filter(entry => !isLegacy(entry.recipe));
  $('total-count').textContent = state.catalog ? integer.format(available.length) : '—';
  $('priced-count').textContent = state.market ? integer.format(available.filter(hasProfitEstimate).length) : '—';
  $('profit-count').textContent = state.market ? integer.format(available.filter(isProfitable).length) : '—';
  updateSettingsLabel();
  renderRows();
  if (state.activeRecipe !== null) renderDetails(state.activeRecipe);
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
  if (!state.includeLegacy && isLegacy(recipe)) return false;
  if (state.category && categoryOf(recipe) !== state.category) return false;
  if (state.profitFilter === 'opportunity' && !(entry.opportunity.score > 0)) return false;
  if (state.profitFilter === 'profitable' && !isProfitable(entry)) return false;
  if (state.profitFilter === 'priced' && !hasProfitEstimate(entry)) return false;
  if (state.profitFilter === 'unpriced' && hasProfitEstimate(entry)) return false;
  if (!matchesRanges(entry, state.ranges)) return false;
  if (!state.query) return true;
  const names = [recipe.name, recipe.itemId, recipe.id, ...recipe.reagents.map(reagent => reagent.name)].join(' ').toLowerCase();
  return state.query.split(/\s+/).every(term => names.includes(term));
}

function strategyCell(cost, profit) {
  return `<td class="strategy-column"><strong class="strategy-profit ${priceColor(profit)}">${money(profit, true)}</strong><span class="strategy-cost">Cost ${money(cost)}</span></td>`;
}

function dailyVolume(value) {
  return Number.isFinite(value) ? decimal.format(value) : '—';
}

function formatOpportunity({ score, method }) {
  if (score === null) return '';
  const formatted = score > 0 && score < 0.01 ? `<${decimal.format(0.01)}` : decimal.format(score);
  return `${formatted}${method ? ` · ${OPPORTUNITY_METHOD_NAMES[method]}` : ''}`;
}

function renderRows() {
  if (!state.catalog) return;
  const rows = $('rows');
  const focusedRecipe = document.activeElement?.dataset.recipe;
  const entries = state.entries.filter(matches).sort(compareEntries);
  const pages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages);
  const start = (state.page - 1) * PAGE_SIZE;

  rows.innerHTML = entries.slice(start, start + PAGE_SIZE).map(({ recipe, buy, craft, craftProfit, opportunity }) => {
    const notes = [categoryOf(recipe)];
    if (recipe.quantity > 1) notes.push(`Makes ${integer.format(recipe.quantity)}`);
    if (isLegacy(recipe)) notes.push('Legacy');
    else if (buy.reason === 'bound') notes.push('Bound');
    const score = opportunity.score > 0 ? `<span class="item-opportunity">Score ${html(formatOpportunity(opportunity))}</span>` : '';
    return `<tr data-id="${html(recipe.id)}">
      <td><button class="recipe-button" type="button" data-recipe="${html(recipe.id)}">${itemIcon(recipe.itemId)}<span><span class="item-name">${html(recipe.name)}</span><span class="item-sub">${html(notes.join(' · '))}</span>${score}</span></button></td>
      <td class="skill-column">${recipe.skill == null ? '—' : integer.format(recipe.skill)}</td>
      <td class="sale-column">${money(buy.revenue)}</td><td class="volume-column">${dailyVolume(buy.soldPerDay)}</td>${strategyCell(buy.cost, buy.profit)}${strategyCell(craft.cost, craftProfit)}
      <td class="open-column" aria-hidden="true"><span class="chevron"></span></td></tr>`;
  }).join('') || '<tr><td class="table-empty" colspan="7">No recipes match the current filters.</td></tr>';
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
  const { buy, craft, craftProfit } = entry;
  const savings = buy.cost === null || craft.cost === null ? null : buy.cost - craft.cost;
  const craftRoi = craftProfit === null || !craft.cost ? null : craftProfit / craft.cost;
  let note = '';
  if (savings > 0) note = `Crafting saves ${money(savings)} per craft.`;
  else if (savings < 0) note = `Buying saves ${money(-savings)} per craft.`;
  else if (!craft.usedCrafting && craft.cost !== null) note = 'This recipe uses purchased materials in both estimates.';
  const cooldown = includesCooldown(craft.reagents) ? '<p class="comparison-note cooldown-note">The crafting estimate includes cooldowns.</p>' : '';
  return `<div class="comparison"><table>
    <caption class="sr-only">Buy versus craft comparison per finished craft</caption>
    <thead><tr><th scope="col">Per craft</th><th scope="col">Buy</th><th scope="col">Craft</th></tr></thead>
    <tbody>
      <tr><th scope="row">Materials</th><td>${money(buy.cost)}</td><td>${money(craft.cost)}</td></tr>
      <tr><th scope="row">Net profit</th><td class="${priceColor(buy.profit)}">${money(buy.profit, true)}</td><td class="${priceColor(craftProfit)}">${money(craftProfit, true)}</td></tr>
      <tr><th scope="row">Return on cost</th><td>${buy.roi === null ? '—' : percent.format(buy.roi)}</td><td>${craftRoi === null ? '—' : percent.format(craftRoi)}</td></tr>
    </tbody>
  </table></div>${note ? `<p class="comparison-note">${note}</p>` : ''}${cooldown}`;
}

function craftingTime(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.ceil((seconds % 3600) / 60);
  return [hours ? `${integer.format(hours)}h` : '', minutes ? `${integer.format(minutes)}m` : ''].filter(Boolean).join(' ');
}

function craftSteps(reagent, parent = '') {
  return reagent.crafts.map(step => craftStep(step, `${parent}${reagent.id}.${step.recipeId}`)).join('');
}

function reagentLabel(reagent) {
  return `${html(reagent.name || `Item ${reagent.id}`)} × ${integer.format(reagent.quantity)}`;
}

function craftStep(step, key) {
  const requirements = [];
  if (step.batches > 1 && step.cooldownSeconds) requirements.push(`${integer.format(step.batches)} crafts`);
  if (step.skill != null) requirements.push(`Skill ${integer.format(step.skill)}`);
  if (step.station) requirements.push(step.station);
  if (step.cooldownSeconds) requirements.push(`${craftingTime(step.cooldownSeconds)} cooldown per craft`);
  const inputs = step.reagents.map(reagent => `<li><div class="craft-input">${itemIcon(reagent.id)}<span>${reagentLabel(reagent)} · ${money(reagent.cost)}</span></div>${craftSteps(reagent, `${key}.`)}</li>`).join('');
  return `<div class="craft-step"><details data-step="${html(key)}"><summary>Make ${integer.format(step.quantity)} ${html(step.name)} · ${money(step.cost)}</summary>
    ${inputs ? `<ul>${inputs}</ul>` : ''}</details>
    ${requirements.length ? `<p>${html(requirements.join(' · '))}</p>` : ''}</div>`;
}

function materialPlan(plan) {
  return plan.reagents.map(reagent => {
    const desc = [];
    if (reagent.buyQuantity > 0 && reagent.source) desc.push(`Buy · ${SOURCE_NAMES[reagent.source]}`);
    if (reagent.craftQuantity > 0) desc.push(`Craft ${integer.format(reagent.craftQuantity)}`);
    if (reagent.surplus > 0) desc.push(`${integer.format(reagent.surplus)} left over`);
    const label = desc.join(' · ') || 'Price unavailable';
    return `<li class="material-row"><div class="material-info">${itemIcon(reagent.id)}<div>${reagentLabel(reagent)}
      <small>${html(label)}</small>${craftSteps(reagent)}</div></div><span>${money(reagent.cost)}</span></li>`;
  }).join('');
}

function renderDetails(id) {
  const entry = state.entries.find(candidate => String(candidate.recipe.id) === id);
  if (!entry) return false;
  const { recipe, buy, craft, opportunity } = entry;
  const { reason, revenue, fee, net, salePrice, saleSource, soldPerDay } = buy;
  const loading = $('status').dataset.state === 'loading';
  const notes = [categoryOf(recipe), `Makes ${integer.format(recipe.quantity)}`];
  if (recipe.skill != null) notes.unshift(`Skill ${recipe.skillApproximate ? '≈' : ''}${integer.format(recipe.skill)}`);
  const warnings = [];
  if (isLegacy(recipe)) warnings.push('This recipe is flagged as legacy in the game data. Its availability in WoW: Forever is unconfirmed.');
  else if (recipe.availability === 'client') warnings.push('The game client lists this recipe. Its in-game acquisition is unconfirmed.');
  if (reason === 'bound') warnings.push('The crafted item is bound and cannot be sold on the auction house.');
  else if (reason === 'unknown-binding') warnings.push('The crafted item’s tradeability is unverified.');
  else if (!loading && !state.market) warnings.push('Auction prices are unavailable for this view.');
  else if (!loading && reason === 'missing-output') warnings.push('Forever AH has no sale price for this item under the current pricing settings.');
  if (loading && (reason === 'missing-output' || craft.missingReagents.length)) warnings.push('Some auction prices are still loading.');
  else if (craft.blockedByCycle) warnings.push('An intermediate recipe depends on its own output, so its crafting cost is unavailable.');
  else if (state.market && craft.missingReagents.length) warnings.push('Some items in the crafting plan could not be priced.');
  const materials = materialPlan(craft);
  const saleBasis = saleSource ? ` <small class="muted">(${SOURCE_NAMES[saleSource]})</small>` : '';
  const demand = dailyVolume(soldPerDay);
  const score = formatOpportunity(opportunity);

  const detail = $('recipe-detail');
  const expanded = new Set([...detail.querySelectorAll('details[open]')].map(step => step.dataset.step));
  const focusedStep = document.activeElement?.closest('summary')?.parentElement.dataset.step;
  detail.innerHTML = `
    <div class="detail-title">${itemIcon(recipe.itemId)}<div><h2 id="recipe-title">${html(recipe.name)}</h2><p class="detail-meta">${html(notes.join(' · '))}</p></div></div>
    ${warnings.map(warning => `<p class="detail-reason">${warning}</p>`).join('')}
    ${comparison(entry)}
    <dl class="detail-list">
      ${detailLine(`Sale price per item${saleBasis}`, money(salePrice))}
      ${detailLine('Gross sale value', money(revenue))}
      ${detailLine(`Auction cut (${decimal.format(state.fee * 100)}%)`, money(fee))}
      ${detailLine('Net sale proceeds', money(net))}
    </dl>
    <p class="detail-meta">Estimated sales/day ${demand}${score ? ` · Opportunity ${html(score)}` : ''}</p>
    <h3 class="detail-heading">Craft materials</h3>
    ${materials ? `<ul class="material-list">${materials}</ul>` : '<p class="muted">No item reagents listed in the game data.</p>'}
    ${recipe.station ? `<p class="detail-meta">Crafting station · ${html(recipe.station)}</p>` : ''}
    <p class="detail-foot">Craft estimates assume you know the recipe and can use its station and cooldown. Available stacks can affect purchase costs. Estimated sales/day can include cancelled listings.</p>`;
  for (const step of detail.querySelectorAll('details[data-step]')) {
    step.open = expanded.has(step.dataset.step);
    if (step.dataset.step === focusedStep) step.querySelector('summary').focus({ preventScroll: true });
  }
  return true;
}

function marketDate(market) {
  const time = Date.parse(market.updatedAt);
  return Number.isFinite(time) ? timestamp.format(time) : '';
}

async function loadMarket(force = false) {
  let completed = 0;
  let total = 0;
  $('refresh').disabled = true;
  $('refresh').setAttribute('aria-busy', 'true');
  setStatus(state.market ? 'Updating auction prices…' : 'Loading auction prices…', 'loading');

  try {
    const market = await getMarket(state.catalog.recipes, {
      profession,
      force,
      onUpdate(snapshot, progress) {
        ({ completed, total } = progress);
        if (completed === total) return;
        state.market = snapshot;
        if (completed === 0) {
          const date = marketDate(snapshot);
          setStatus(`Showing saved prices${date ? ` from ${date}` : ''} · Updating…`, 'loading');
        } else {
          setStatus(`Updating auction prices · ${completed} of ${total} batches`, 'loading');
        }
        rebuildEntries();
      },
    });
    state.market = market;
    const date = marketDate(market);
    const aged = Date.now() - Date.parse(market.updatedAt) > 3 * 60 * 60_000;
    if (market.stale || aged) setStatus(`Older market snapshot${date ? ` · ${date}` : ''}`, 'stale');
    else setStatus(date ? `Market snapshot · ${date}` : 'Market prices loaded', 'ready');
    rebuildEntries();
  } catch (error) {
    if (completed > 0) setStatus(`Price update interrupted · ${completed} of ${total} batches updated`, 'error');
    else if (state.market) setStatus('Couldn’t refresh auction prices. Showing saved prices.', 'error');
    else setStatus('Couldn’t load auction prices. The recipe catalog is still available.', 'error');
    if (state.activeRecipe !== null) renderDetails(state.activeRecipe);
    console.warn(error);
  } finally {
    $('refresh').disabled = false;
    $('refresh').removeAttribute('aria-busy');
  }
}

async function loadCatalog() {
  const response = await fetch(`./${profession}.json`);
  if (!response.ok) throw new Error(`Catalog returned HTTP ${response.status}.`);
  state.catalog = await response.json();
  const categories = [...new Set(state.catalog.recipes.map(categoryOf))].sort(byName.compare);
  $('category').insertAdjacentHTML('beforeend', categories.map(category => `<option value="${html(category)}">${html(category)}</option>`).join(''));
  $('legacy-control').hidden = !state.catalog.recipes.some(isLegacy);
  const source = state.catalog.source;
  const link = state.catalog.sourceUrl;
  const build = state.catalog.build ? ` · ${html(state.catalog.build)}` : '';
  if (source && typeof source === 'string') {
    $('catalog-credit').innerHTML = `Recipes from ${link && /^https:\/\//.test(link) ? `<a href="${html(link)}" target="_blank" rel="noopener">${html(source)}</a>` : html(source)}${build}.`;
  }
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
$('include-legacy').addEventListener('change', event => { state.includeLegacy = event.target.checked; resetPage(); });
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

$('rows').addEventListener('click', event => {
  const row = event.target.closest('tr[data-id]');
  if (!row || !renderDetails(row.dataset.id)) return;
  state.activeRecipe = row.dataset.id;
  $('recipe-dialog').showModal();
});
$('recipe-dialog').addEventListener('close', () => { state.activeRecipe = null; });
$('recipe-dialog').addEventListener('click', event => { if (event.target === $('recipe-dialog')) $('recipe-dialog').close(); });
document.addEventListener('error', event => {
  if (event.target instanceof HTMLImageElement && event.target.parentElement?.classList.contains('item-icon')) {
    event.target.remove();
  }
}, true);

function updateBasisHelp() {
  $('basis-help').textContent = $('basis').value === 'lowest'
    ? 'Uses current lowest buyouts per unit. Quantities available at that price can vary.'
    : 'Uses Forever AH’s weighted historical estimate, with the current lowest buyout as a fallback.';
}

$('open-settings').addEventListener('click', () => {
  $('basis').value = state.basis;
  $('fee').value = (state.fee * 100).toFixed(2).replace(/\.?0+$/, '');
  updateBasisHelp();
  $('settings-dialog').showModal();
});
$('basis').addEventListener('change', updateBasisHelp);
$('cancel-settings').addEventListener('click', () => $('settings-dialog').close());
$('settings-form').addEventListener('submit', event => {
  event.preventDefault();
  state.basis = $('basis').value;
  state.fee = $('fee').valueAsNumber / 100;
  preferences.basis = state.basis;
  (preferences.fees ??= {})[AUCTION_HOUSE_KEY] = state.fee;
  savePreferences();
  state.page = 1;
  rebuildEntries();
  $('settings-dialog').close();
});

document.addEventListener('keydown', event => {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
  if (event.target.closest('input, textarea, select, [contenteditable]')) return;
  event.preventDefault();
  $('search').focus();
});

$('opportunity-formula').textContent = `Score = best positive net profit in gold × estimated sales/day ÷ (estimated sales/day + ${OPPORTUNITY_HALF_WEIGHT_VOLUME}).`;
$('opportunity-weight').textContent = `At ${OPPORTUNITY_HALF_WEIGHT_VOLUME} estimated sales per day, profit gets half weight. The label shows which sourcing method gives that profit.`;

const professionName = PROFESSIONS.get(profession);
document.title = `${professionName} · The Craft Ledger`;
document.querySelector('meta[name="description"]').content = `Browse WoW: Forever ${professionName} recipes and estimate auction house profit from Forever AH prices.`;
$('profession-title').textContent = professionName;
$('profession-title').closest('.profession').dataset.profession = profession;
$('skill-legend').textContent = `${professionName} skill`;
$('recipe-caption').textContent = `${professionName} opportunity scores, estimated sales per day, material costs, and net profit`;
for (const link of document.querySelectorAll('.site-nav [data-profession]')) {
  if (link.dataset.profession === profession) link.setAttribute('aria-current', 'page');
  else link.removeAttribute('aria-current');
}

try {
  await loadCatalog();
  await loadMarket();
} catch (error) {
  $('rows').innerHTML = '<tr><td class="table-empty" colspan="7">Couldn’t load the recipe catalog. Reload the page to retry.</td></tr>';
  $('result-count').textContent = 'Catalog unavailable';
  setStatus('Couldn’t load the recipe catalog.', 'error');
  console.warn(error);
}
