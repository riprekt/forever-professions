import { getEconomics, getHouses, getMarket } from './market.mjs';
import { createMaterialPlanner } from './materials.mjs';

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
const SOURCE_NAMES = { vendor: 'Vendor', market: 'Market value', lowest: 'Lowest buyout' };
const sortValue = {
  skill: entry => entry.recipe.skill,
  revenue: entry => entry.buy.revenue,
  buyProfit: entry => entry.buy.profit,
  buyCost: entry => entry.buy.cost,
  planProfit: entry => entry.planProfit,
  planCost: entry => entry.plan.cost,
};
const preferences = loadPreferences();

const state = {
  catalog: null,
  houses: [],
  house: null,
  market: null,
  controller: null,
  basis: preferences.basis === 'lowest' ? 'lowest' : 'market',
  fee: 0.05,
  query: '',
  category: '',
  profitFilter: '',
  includeLegacy: false,
  sort: 'planProfit',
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

function mark(recipe) {
  const category = categoryOf(recipe).toLowerCase();
  let kind = 'other';
  let symbol = '✧';
  if (/bag|container/.test(category)) { kind = 'bags'; symbol = '▣'; }
  else if (/material|thread|bolt|reagent/.test(category)) { kind = 'materials'; symbol = '▧'; }
  else if (/armor|gear|robe|vest|glove|pant|boot|head|shoulder|bracer|belt|cloak|set/.test(category)) { kind = 'armor'; symbol = '♜'; }
  return `<span class="item-mark" data-kind="${kind}" aria-hidden="true">${symbol}</span>`;
}

function getDefaultFee(house) {
  const saved = preferences.fees?.[house?.key];
  return Number.isFinite(saved) && saved >= 0 && saved <= 1 ? saved : house?.fee ?? 0.05;
}

function updateSettingsLabel() {
  $('settings-label').textContent = `${SOURCE_NAMES[state.basis]} · ${decimal.format(state.fee * 100)}% cut`;
}

function hasProfitEstimate({ buy, planProfit }) {
  return Number.isFinite(buy.profit) || Number.isFinite(planProfit);
}

function isProfitable({ buy, planProfit }) { return buy.profit > 0 || planProfit > 0; }

function rebuildEntries() {
  const recipes = state.catalog?.recipes ?? [];
  const quotes = state.market?.quotes;
  const planMaterials = createMaterialPlanner(recipes, quotes, { basis: state.basis });
  state.entries = recipes.map(recipe => {
    const buy = getEconomics(recipe, quotes, { fee: state.fee, basis: state.basis });
    const plan = planMaterials(recipe);
    const planProfit = plan.cost === null || buy.net === null ? null : buy.net - plan.cost;
    return { recipe, buy, plan, planProfit };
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
  if (state.profitFilter === 'profitable' && !isProfitable(entry)) return false;
  if (state.profitFilter === 'priced' && !hasProfitEstimate(entry)) return false;
  if (state.profitFilter === 'unpriced' && hasProfitEstimate(entry)) return false;
  if (!state.query) return true;
  const names = [recipe.name, recipe.itemId, recipe.id, ...recipe.reagents.map(reagent => reagent.name)].join(' ').toLowerCase();
  return state.query.split(/\s+/).every(term => names.includes(term));
}

function strategyCell(cost, profit) {
  return `<td class="strategy-column"><strong class="strategy-profit ${priceColor(profit)}">${money(profit, true)}</strong><span class="strategy-cost">Cost ${money(cost)}</span></td>`;
}

function renderRows() {
  if (!state.catalog) return;
  const entries = state.entries.filter(matches).sort(compareEntries);
  const pages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages);
  const start = (state.page - 1) * PAGE_SIZE;

  $('rows').innerHTML = entries.slice(start, start + PAGE_SIZE).map(({ recipe, buy, plan, planProfit }) => {
    const notes = [categoryOf(recipe)];
    if (recipe.quantity > 1) notes.push(`Makes ${integer.format(recipe.quantity)}`);
    if (isLegacy(recipe)) notes.push('Legacy');
    else if (buy.reason === 'bound') notes.push('Bound');
    return `<tr data-id="${html(recipe.id)}">
      <td><button class="recipe-button" type="button" data-recipe="${html(recipe.id)}">${mark(recipe)}<span><span class="item-name">${html(recipe.name)}</span><span class="item-sub">${html(notes.join(' · '))}</span></span></button></td>
      <td class="skill-column">${recipe.skill == null ? '—' : integer.format(recipe.skill)}</td>
      <td class="sale-column">${money(buy.revenue)}</td>${strategyCell(buy.cost, buy.profit)}${strategyCell(plan.cost, planProfit)}
      <td class="open-column" aria-hidden="true"><span class="chevron"></span></td></tr>`;
  }).join('') || '<tr><td class="table-empty" colspan="6">No recipes match the current filters.</td></tr>';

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
  const { buy, plan, planProfit } = entry;
  const savings = buy.cost === null || plan.cost === null ? null : buy.cost - plan.cost;
  const planRoi = planProfit === null || !plan.cost ? null : planProfit / plan.cost;
  let note = '';
  if (savings > 0) note = `Buy or craft saves ${money(savings)} per craft.`;
  else if (plan.usedCrafting && buy.cost === null) note = 'Crafting fills a gap in the available purchase prices.';
  else if (plan.cost !== null) note = 'Buying all materials is as cheap as any available crafting option.';
  const cooldown = includesCooldown(plan.reagents) ? '<p class="comparison-note cooldown-note">The crafting estimate includes cooldowns.</p>' : '';
  return `<div class="comparison"><table>
    <caption class="sr-only">Buy versus craft comparison per finished craft</caption>
    <thead><tr><th scope="col">Per craft</th><th scope="col">Buy all</th><th scope="col">Buy or craft</th></tr></thead>
    <tbody>
      <tr><th scope="row">Materials</th><td>${money(buy.cost)}</td><td>${money(plan.cost)}</td></tr>
      <tr><th scope="row">Net profit</th><td class="${priceColor(buy.profit)}">${money(buy.profit, true)}</td><td class="${priceColor(planProfit)}">${money(planProfit, true)}</td></tr>
      <tr><th scope="row">Return on cost</th><td>${buy.roi === null ? '—' : percent.format(buy.roi)}</td><td>${planRoi === null ? '—' : percent.format(planRoi)}</td></tr>
    </tbody>
  </table></div>${note ? `<p class="comparison-note">${note}</p>` : ''}${cooldown}`;
}

function craftingTime(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.ceil((seconds % 3600) / 60);
  return [hours ? `${integer.format(hours)}h` : '', minutes ? `${integer.format(minutes)}m` : ''].filter(Boolean).join(' ');
}

function craftStep(step) {
  const requirements = [];
  if (step.batches > 1 && step.cooldownSeconds) requirements.push(`${integer.format(step.batches)} crafts`);
  if (step.skill != null) requirements.push(`Skill ${integer.format(step.skill)}`);
  if (step.station) requirements.push(step.station);
  if (step.cooldownSeconds) requirements.push(`${craftingTime(step.cooldownSeconds)} cooldown per craft`);
  const inputs = step.reagents.map(reagent => `<li>${html(reagent.name || `Item ${reagent.id}`)} × ${integer.format(reagent.quantity)} · ${money(reagent.cost)}${reagent.crafts.map(craftStep).join('')}</li>`).join('');
  return `<div class="craft-step"><details><summary>Make ${integer.format(step.quantity)} ${html(step.name)} · ${money(step.cost)}</summary>
    ${inputs ? `<ul>${inputs}</ul>` : ''}</details>
    ${requirements.length ? `<p>${html(requirements.join(' · '))}</p>` : ''}</div>`;
}

function materialPlan(plan) {
  return plan.reagents.map(reagent => {
    const desc = [];
    if (reagent.buyQuantity > 0) desc.push(reagent.crafts.length ? `Buy ${integer.format(reagent.buyQuantity)}` : (SOURCE_NAMES[reagent.source] ?? 'Buy'));
    if (reagent.craftQuantity > 0) desc.push(`Craft ${integer.format(reagent.craftQuantity)}`);
    if (reagent.surplus > 0) desc.push(`${integer.format(reagent.surplus)} left over`);
    const label = desc.join(' · ') || 'Price unavailable';
    return `<li class="material-row"><div>${html(reagent.name || `Item ${reagent.id}`)} × ${integer.format(reagent.quantity)}
      <small>${html(label)}</small>${reagent.crafts.map(craftStep).join('')}</div><span>${money(reagent.cost)}</span></li>`;
  }).join('');
}

function renderDetails(id) {
  const entry = state.entries.find(candidate => String(candidate.recipe.id) === id);
  if (!entry) return false;
  const { recipe, buy, plan } = entry;
  const { reason, revenue, fee, net, salePrice, saleSource, soldPerDay } = buy;
  const notes = [categoryOf(recipe), `Makes ${integer.format(recipe.quantity)}`];
  if (recipe.skill != null) notes.unshift(`Skill ${recipe.skillApproximate ? '≈' : ''}${integer.format(recipe.skill)}`);
  const warnings = [];
  if (isLegacy(recipe)) warnings.push('This recipe is flagged as legacy in the game data. Its availability in WoW: Forever is unconfirmed.');
  else if (recipe.availability === 'client') warnings.push('The game client lists this recipe. Its in-game acquisition is unconfirmed.');
  if (reason === 'bound') warnings.push('The crafted item is bound and cannot be sold on the auction house.');
  else if (reason === 'unknown-binding') warnings.push('The crafted item’s tradeability is unverified.');
  else if (!state.market) warnings.push('Auction prices are unavailable for this view.');
  else if (reason === 'missing-output') warnings.push('Forever AH has no sale price for this item under the current pricing settings.');
  if (state.market && plan.missingReagents.length) warnings.push('The calculator couldn’t price every material, even with intermediate crafting.');
  const materials = materialPlan(plan);
  const saleBasis = saleSource ? ` <small class="muted">(${SOURCE_NAMES[saleSource]})</small>` : '';
  const demand = soldPerDay === null ? '—' : decimal.format(soldPerDay);

  $('recipe-detail').innerHTML = `
    <div class="detail-title">${mark(recipe)}<div><h2 id="recipe-title">${html(recipe.name)}</h2><p class="detail-meta">${html(notes.join(' · '))}</p></div></div>
    ${warnings.map(warning => `<p class="detail-reason">${warning}</p>`).join('')}
    ${comparison(entry)}
    <dl class="detail-list">
      ${detailLine(`Sale price per item${saleBasis}`, money(salePrice))}
      ${detailLine('Gross sale value', money(revenue))}
      ${detailLine(`Auction cut (${decimal.format(state.fee * 100)}%)`, money(fee))}
      ${detailLine('Net sale proceeds', money(net))}
    </dl>
    <p class="detail-meta">Estimated sales/day ${demand}</p>
    <h3 class="detail-heading">Material sourcing plan</h3>
    ${materials ? `<ul class="material-list">${materials}</ul>` : '<p class="muted">No item reagents listed in the game data.</p>'}
    ${recipe.station ? `<p class="detail-meta">Crafting station · ${html(recipe.station)}</p>` : ''}
    <p class="detail-foot">Craft estimates assume you know the recipe and can use its station and cooldown. Available stacks can affect purchase costs. Estimated sales/day can include cancelled listings.</p>`;
  return true;
}

function houseName(house) {
  const region = (house.region ?? '').toUpperCase();
  if (house.type === 'unified') return `${region} · All houses (pooled)`;
  return `${region} · ${house.ruleset ?? `#${house.houseId}`} · ${house.name}`;
}

function setHouses(houses) {
  state.houses = houses;
  const select = $('house');
  const defaultHouse = houses.find(house => house.region === 'eu' && house.houseId === 111)
    ?? houses.find(house => house.region === 'eu' && house.type !== 'unified' && /alliance/i.test(house.name))
    ?? houses.find(house => house.type !== 'unified') ?? houses[0];
  const defaultKey = houses.some(house => house.key === preferences.house) ? preferences.house : defaultHouse?.key;
  const groups = new Map();
  for (const house of houses) {
    const region = (house.region ?? 'Other').toUpperCase();
    if (!groups.has(region)) groups.set(region, []);
    groups.get(region).push(house);
  }
  select.innerHTML = [...groups].map(([region, entries]) => `<optgroup label="${html(region)}">${entries.map(house => `<option value="${html(house.key)}">${html(houseName(house))}</option>`).join('')}</optgroup>`).join('');
  select.value = defaultKey;
  select.disabled = !defaultKey;
}

async function loadMarket(key, force = false) {
  const house = state.houses.find(candidate => candidate.key === key);
  if (!house || !state.catalog) return;
  state.controller?.abort();
  const controller = new AbortController();
  state.controller = controller;
  if (state.house?.key !== house.key) state.market = null;
  state.house = house;
  state.fee = getDefaultFee(house);
  preferences.house = key;
  savePreferences();
  $('refresh').disabled = true;
  $('refresh').setAttribute('aria-busy', 'true');
  setStatus('Loading auction prices…', 'loading');
  rebuildEntries();

  try {
    const market = await getMarket(house, state.catalog.recipes, { force, signal: controller.signal });
    if (state.controller !== controller) return;
    state.market = market;
    const snapshot = new Date(market.updatedAt ?? NaN);
    const date = Number.isFinite(snapshot.valueOf()) ? timestamp.format(snapshot) : null;
    const aged = date && Date.now() - snapshot.valueOf() > 3 * 60 * 60_000;
    const pooled = house.type === 'unified' ? ' · Pooled prices' : '';
    if (market.stale || aged) setStatus(`Older market snapshot${date ? ` · ${date}` : ''}${pooled}`, 'stale');
    else setStatus(`${date ? `Market snapshot · ${date}` : 'Market prices loaded'}${pooled}`, 'ready');
  } catch (error) {
    if (state.controller !== controller || controller.signal.aborted) return;
    const cached = state.market ? ' Showing the previous snapshot.' : ' The recipe catalog is still available.';
    setStatus(`Couldn’t load auction prices.${cached}`, 'error');
    console.warn(error);
  } finally {
    if (state.controller === controller) {
      $('refresh').disabled = false;
      $('refresh').removeAttribute('aria-busy');
      rebuildEntries();
    }
  }
}

async function loadHouses(force = false) {
  $('refresh').disabled = true;
  try {
    setHouses(await getHouses({ force }));
  } catch (error) {
    $('house').innerHTML = '<option>Auction houses unavailable</option>';
    setStatus('Couldn’t connect to Forever AH. Use refresh to retry.', 'error');
    console.warn(error);
    return;
  } finally { $('refresh').disabled = false; }
  if (state.catalog) await loadMarket($('house').value, force);
}

async function loadCatalog() {
  const response = await fetch('./tailoring.json');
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

$('search').addEventListener('input', event => { state.query = event.target.value.trim().toLowerCase(); resetPage(); });
$('category').addEventListener('change', event => { state.category = event.target.value; resetPage(); });
$('profit-filter').addEventListener('change', event => { state.profitFilter = event.target.value; resetPage(); });
$('include-legacy').addEventListener('change', event => { state.includeLegacy = event.target.checked; resetPage(); });
$('house').addEventListener('change', event => { state.page = 1; loadMarket(event.target.value); });
$('refresh').addEventListener('click', () => state.house ? loadMarket(state.house.key, true) : loadHouses(true));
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
  if (state.house) (preferences.fees ??= {})[state.house.key] = state.fee;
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

try {
  await loadCatalog();
  await loadHouses();
} catch (error) {
  $('rows').innerHTML = '<tr><td class="table-empty" colspan="6">Couldn’t load the recipe catalog. Reload the page to retry.</td></tr>';
  $('result-count').textContent = 'Catalog unavailable';
  setStatus('Couldn’t load the recipe catalog.', 'error');
  console.warn(error);
}
