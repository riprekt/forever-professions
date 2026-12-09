import { getEconomics } from './market.mjs';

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
  if (candidate.cost !== current.cost) return candidate.cost < current.cost;
  if (candidate.batches !== current.batches) return candidate.batches < current.batches;
  return candidate.produced < current.produced;
}

function recipeOption(recipe, batches, materials) {
  return {
    recipeId: recipe.id,
    name: recipe.name,
    batches,
    quantity: recipe.quantity * batches,
    cost: materials.cost,
    reagents: materials.reagents,
    skill: recipe.skill,
    station: recipe.station,
    cooldownSeconds: recipe.cooldownSeconds,
  };
}

export function createMaterialPlanner(recipes, quotes, { basis = 'market' } = {}) {
  const craftable = new Map();
  const purchasableQuotes = new Map(quotes);
  const directReagents = new WeakMap();

  for (const recipe of recipes) {
    if (isBound(recipe)) purchasableQuotes.delete(recipe.itemId);
    if (!canCraft(recipe)) continue;
    const candidates = craftable.get(recipe.itemId) ?? [];
    candidates.push(recipe);
    craftable.set(recipe.itemId, candidates);
  }

  function getDirectReagents(recipe) {
    if (!directReagents.has(recipe)) {
      const byId = new Map();
      for (const reagent of getEconomics(recipe, purchasableQuotes, { basis }).reagents) {
        const previous = byId.get(reagent.id);
        byId.set(reagent.id, previous ? { ...previous, quantity: previous.quantity + reagent.quantity } : reagent);
      }
      directReagents.set(recipe, [...byId.values()]);
    }
    return directReagents.get(recipe);
  }

  function getCraftPlans(id, quantity, path) {
    const candidates = path.has(id) ? [] : craftable.get(id) ?? [];
    let plans = new Map([[0, { cost: 0, batches: 0, produced: 0, crafts: [] }]]);
    if (!candidates.length) return plans;

    const nextPath = new Set(path);
    nextPath.add(id);

    for (const candidate of candidates) {
      const withCandidate = new Map(plans);
      const maxBatches = Math.ceil(quantity / candidate.quantity);

      for (let batches = 1; batches <= maxBatches; batches++) {
        const materials = planMaterials(candidate, batches, nextPath);
        if (materials.cost === null) continue;
        const option = recipeOption(candidate, batches, materials);

        for (const previous of plans.values()) {
          if (previous.produced >= quantity) continue;
          const combined = {
            cost: previous.cost + option.cost,
            batches: previous.batches + batches,
            produced: previous.produced + option.quantity,
            crafts: [...previous.crafts, option],
          };
          const filled = Math.min(quantity, combined.produced);
          if (betterPlan(combined, withCandidate.get(filled))) withCandidate.set(filled, combined);
        }
      }
      plans = withCandidate;
    }

    return plans;
  }

  function planReagent(reagent, quantity, path) {
    const { id, name, unitCost: buyUnitCost, source: buySource } = reagent;
    let best = null;

    for (const plan of getCraftPlans(id, quantity, path).values()) {
      const buyQuantity = quantity - Math.min(quantity, plan.produced);
      if (buyQuantity > 0 && buyUnitCost === null) continue;
      const candidate = { ...plan, buyQuantity, cost: plan.cost + buyQuantity * (buyUnitCost ?? 0) };
      if (betterPlan(candidate, best)) best = candidate;
    }

    const buyQuantity = best?.buyQuantity ?? 0;
    const craftQuantity = Math.min(quantity, best?.produced ?? 0);
    const surplus = Math.max(0, (best?.produced ?? 0) - quantity);
    let source = best ? buySource : null;
    if (craftQuantity > 0) source = buyQuantity > 0 ? 'mixed' : 'craft';

    return {
      id,
      name,
      quantity,
      cost: best?.cost ?? null,
      source,
      unitCost: best ? best.cost / quantity : null,
      buyQuantity,
      buyUnitCost,
      buySource,
      craftQuantity,
      surplus,
      crafts: best?.crafts ?? [],
    };
  }

  function planMaterials(recipe, multiplier, path) {
    const reagents = getDirectReagents(recipe).map(reagent =>
      planReagent(reagent, reagent.quantity * multiplier, path));
    const missingReagents = reagents.filter(reagent => reagent.cost === null);
    return {
      cost: missingReagents.length ? null : reagents.reduce((total, reagent) => total + reagent.cost, 0),
      reagents,
      usedCrafting: reagents.some(reagent => reagent.craftQuantity > 0),
      missingReagents,
    };
  }

  // Each line plans its own batch needs. Surplus is not carried into sibling lines.
  return recipe => planMaterials(recipe, 1, new Set([recipe.itemId]));
}
