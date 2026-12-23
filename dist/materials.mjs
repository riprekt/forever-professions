import { combinedReagents, priceReagent } from './market.mjs';
import { canUseRecipe } from './professions.mjs';

function isBound(recipe) {
  return recipe.bindOnPickup === true || (recipe.bindingKnown !== false &&
    (recipe.tradeable === false || recipe.tradable === false));
}

function canCraft(recipe) {
  return recipe.availability === 'observed' && !recipe.legacy && !recipe.seasonOfDiscovery &&
    recipe.bindingKnown !== false && Number.isSafeInteger(recipe.itemId) &&
    recipe.itemId > 0 && Number.isSafeInteger(recipe.quantity) && recipe.quantity > 0 &&
    recipe.reagents.length > 0;
}

function betterPlan(candidate, current) {
  if (!current) return true;
  if (candidate.cost === null && current.cost !== null) return false;
  if (candidate.cost !== null && current.cost === null) return true;
  if (candidate.cost !== current.cost) return candidate.cost < current.cost;
  if (candidate.batches !== current.batches) return candidate.batches < current.batches;
  return candidate.produced < current.produced;
}

function recipeOption(recipe, batches, materials) {
  return {
    recipeId: recipe.id,
    name: recipe.name,
    profession: recipe.profession,
    batches,
    quantity: recipe.quantity * batches,
    cost: materials.cost,
    reagents: materials.reagents,
    skill: recipe.skill,
    skillApproximate: recipe.skillApproximate,
    station: recipe.station,
    tools: recipe.tools,
    cooldownSeconds: recipe.cooldownSeconds,
  };
}

export function createMaterialPlanner(recipes, quotes, { basis = 'market', strategy = 'craft', profile } = {}) {
  const craftable = new Map();
  const purchasableQuotes = new Map(quotes);
  const directReagents = new WeakMap();

  for (const recipe of recipes) {
    if (isBound(recipe)) purchasableQuotes.delete(recipe.itemId);
    if (!canCraft(recipe) || !canUseRecipe(recipe, profile)) continue;
    // Essence exchanges form a closed loop. Cheapest can buy a starting
    // essence, but forcing every exchange in Craft would have no raw input.
    if (strategy === 'craft' && recipe.essenceExchange) continue;
    const candidates = craftable.get(recipe.itemId) ?? [];
    candidates.push(recipe);
    craftable.set(recipe.itemId, candidates);
  }

  function getDirectReagents(recipe) {
    if (!directReagents.has(recipe)) {
      // Price unavoidable purchases before optional crafts can spend their inexpensive
      // listings. Keep the original ingredient order for the details panel.
      const inputs = combinedReagents(recipe).map((item, index) => ({ item, index }));
      inputs.sort((a, b) => Number(craftable.has(a.item.id)) - Number(craftable.has(b.item.id)));
      directReagents.set(recipe, inputs);
    }
    return directReagents.get(recipe);
  }

  // Purchases advance an item's auction offset. Negative balances are owned units left
  // after filling the direct shopping list. Alternatives must start from the same balances.
  function reserve(state, id, quantity) {
    if (!quantity) return state;
    const balances = new Map(state.balances);
    balances.set(id, (balances.get(id) ?? 0) + quantity);
    return { balances, editing: state.editing, cache: new Map() };
  }

  function purchase(item, quantity, state) {
    const offset = Math.max(0, state.balances.get(item.id) ?? 0);
    return priceReagent({ ...item, quantity }, purchasableQuotes, basis, offset);
  }

  function hasBatchYield(id, visited = new Set()) {
    const candidates = craftable.get(id);
    if (!candidates || visited.has(id)) return false;
    visited.add(id);
    return candidates.some(recipe => recipe.quantity > 1 ||
      recipe.reagents.some(reagent => hasBatchYield(reagent.id, visited)));
  }

  const tiered = [...purchasableQuotes.values()].some(quote =>
    (quote?.book !== undefined || quote?.getBook) && (basis !== 'market' || !quote.market));

  function getCraftPlan(item, quantity, path, candidates, buy, state) {
    const { id } = item;
    if (path.has(id)) return null;
    const nextPath = new Set(path).add(id);
    const empty = { cost: 0, batches: 0, produced: 0, crafts: [], state };

    function append(previous, candidate, batches) {
      if (!batches) return previous;
      const materials = planMaterials(candidate, batches, nextPath, previous.state);
      if (materials.blockedByCycle) return null;
      const option = recipeOption(candidate, batches, materials);
      return {
        cost: previous.cost === null || option.cost === null ? null : previous.cost + option.cost,
        batches: previous.batches + batches,
        produced: previous.produced + option.quantity,
        crafts: [...previous.crafts, option],
        state: materials.state,
      };
    }

    function complete(plan) {
      if (!plan || plan.produced >= quantity) return plan;
      if (!buy || plan.cost === null) return null;
      const fill = plan.produced ? purchase(item, quantity - plan.produced, plan.state) : buy;
      if (fill.cost === null) return null;
      return { ...plan, buy: fill, cost: plan.cost + fill.cost, state: reserve(plan.state, id, fill.quantity) };
    }

    const canBuy = buy && (buy.cost !== null || buy.fills?.length);
    if (candidates.length === 1 && !canBuy) {
      return append(empty, candidates[0], Math.ceil(quantity / candidates[0].quantity));
    }

    const batched = hasBatchYield(id);
    // Single-output chains such as leather conversion have increasing marginal costs.
    // Find the best split without enumerating every possible quantity at every depth.
    if (tiered && !batched && candidates.length === 1 && quantity > 1) {
      const evaluate = n => complete(append(empty, candidates[0], n));
      let low = buy.shortfall ?? 0;
      let high = quantity;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if ((evaluate(mid)?.cost ?? Infinity) <= (evaluate(mid + 1)?.cost ?? Infinity)) high = mid;
        else low = mid + 1;
      }
      const best = evaluate(low);
      return best?.cost != null ? best : evaluate(quantity);
    }

    let plans = new Map([[0, empty]]);
    for (const candidate of candidates) {
      const withCandidate = new Map(plans);
      const maxBatches = Math.ceil(quantity / candidate.quantity);
      for (const previous of plans.values()) {
        if (previous.produced >= quantity) continue;
        const max = Math.ceil((quantity - previous.produced) / candidate.quantity);
        for (let batches = tiered || batched ? 1 : maxBatches; batches <= max; batches++) {
          const combined = append(previous, candidate, batches);
          if (!combined) continue;
          const filled = Math.min(quantity, combined.produced);
          if (betterPlan(combined, withCandidate.get(filled))) withCandidate.set(filled, combined);
        }
      }
      plans = withCandidate;
    }
    let best = null;
    for (const plan of plans.values()) {
      const combined = complete(plan);
      if (combined && betterPlan(combined, best)) best = combined;
    }
    return best;
  }

  function planReagent(item, quantity, path, state) {
    const { id, name } = item;
    const candidates = craftable.get(id);
    const buy = !candidates || strategy === 'cheapest' ? purchase(item, quantity, state) : null;
    const plan = candidates ? getCraftPlan(item, quantity, path, candidates, buy, state) : null;
    if (!candidates || (buy?.cost != null && !plan?.batches)) {
      return {
        state: reserve(state, id, quantity),
        line: {
          ...buy,
          buyQuantity: buy.cost === null ? 0 : quantity,
          buyUnitCost: buy.unitCost,
          buySource: buy.source,
          craftQuantity: 0,
          surplus: 0,
          crafts: [],
        },
      };
    }

    const cost = plan?.cost ?? null;
    const buyQuantity = plan?.buy?.quantity ?? 0;
    return {
      state: plan?.state ?? state,
      line: {
        id,
        name,
        quantity,
        cost,
        source: buyQuantity ? 'mixed' : 'craft',
        unitCost: cost === null ? null : cost / quantity,
        buyQuantity,
        buyUnitCost: plan?.buy?.unitCost ?? null,
        buySource: plan?.buy?.source ?? null,
        craftQuantity: quantity - buyQuantity,
        surplus: plan ? Math.max(0, plan.produced - quantity) : 0,
        crafts: plan?.crafts ?? [],
        blockedByCycle: plan === null,
      },
    };
  }

  function planMaterials(recipe, multiplier, path, state, remaining) {
    // Split searches revisit the same nested demand. Cache only within a single set
    // of balances, and keep paths distinct so a blocked cycle stays blocked.
    const cache = state.cache;
    const key = `${[...path].join('.')}/${recipe.id}/${multiplier}`;
    if (cache.has(key)) return cache.get(key);
    const lines = [];
    for (const { item, index } of getDirectReagents(recipe)) {
      const quantity = remaining?.get(item.id) ?? item.quantity * multiplier;
      if (quantity <= 0) continue;
      const owned = Math.min(quantity, Math.max(0, -(state.balances.get(item.id) ?? 0)));
      const need = quantity - owned;
      state = reserve(state, item.id, owned);
      if (!need) {
        lines[index] = {
          id: item.id, name: item.name, quantity, need, cost: 0, unitCost: null, source: null,
          buyQuantity: 0, buyUnitCost: null, buySource: null, craftQuantity: 0, surplus: 0, crafts: [],
        };
        continue;
      }
      const result = planReagent(item, need, path, state);
      state = result.state;
      const { line } = result;
      const editable = state.editing && path.size > 1 && !line.blockedByCycle && !line.crafts.length;
      lines[index] = editable ? { ...line, quantity, need } : line;
    }
    const reagents = lines.filter(Boolean);
    const missingReagents = reagents.filter(reagent => reagent.cost === null);
    const plan = {
      cost: missingReagents.length ? null : reagents.reduce((total, reagent) => total + reagent.cost, 0),
      reagents,
      usedCrafting: reagents.some(reagent => reagent.craftQuantity > 0),
      missingReagents,
      blockedByCycle: reagents.some(reagent => reagent.blockedByCycle),
      state,
    };
    cache.set(key, plan);
    return plan;
  }

  // Each line plans its own batches. Siblings share auction depth and saved inventory.
  return (recipe, batches = 1, remaining, inventory) => {
    const balances = new Map();
    for (const [id, have] of Object.entries(inventory ?? {})) {
      if (Number.isSafeInteger(have) && have > 0) balances.set(Number(id), -have);
    }
    const initial = { balances, editing: inventory != null, cache: new Map() };
    const { state, ...plan } = planMaterials(recipe, batches, new Set([recipe.itemId]), initial, remaining);
    return plan;
  };
}
