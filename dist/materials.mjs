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

  function getCraftPlan(id, quantity, path, candidates) {
    if (path.has(id)) return null;
    const nextPath = new Set(path);
    nextPath.add(id);
    let plans = new Map([[0, { cost: 0, batches: 0, produced: 0, crafts: [] }]]);

    for (const candidate of candidates) {
      const withCandidate = new Map(plans);
      const maxBatches = Math.ceil(quantity / candidate.quantity);
      const minBatches = candidates.length === 1 ? maxBatches : 1;

      for (let batches = minBatches; batches <= maxBatches; batches++) {
        const materials = planMaterials(candidate, batches, nextPath);
        if (materials.blockedByCycle) continue;
        const option = recipeOption(candidate, batches, materials);

        for (const previous of plans.values()) {
          if (previous.produced >= quantity) continue;
          const combined = {
            cost: previous.cost === null || option.cost === null ? null : previous.cost + option.cost,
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

    return plans.get(quantity) ?? null;
  }

  function planReagent(reagent, quantity, path) {
    const { id, name, unitCost: buyUnitCost, source: buySource } = reagent;
    const candidates = craftable.get(id);
    if (!candidates) {
      return {
        id,
        name,
        quantity,
        cost: buyUnitCost === null ? null : buyUnitCost * quantity,
        source: buySource,
        unitCost: buyUnitCost,
        buyQuantity: buyUnitCost === null ? 0 : quantity,
        buyUnitCost,
        buySource,
        craftQuantity: 0,
        surplus: 0,
        crafts: [],
      };
    }

    const plan = getCraftPlan(id, quantity, path, candidates);
    const cost = plan?.cost ?? null;
    return {
      id,
      name,
      quantity,
      cost,
      source: 'craft',
      unitCost: cost === null ? null : cost / quantity,
      buyQuantity: 0,
      buyUnitCost: null,
      buySource: null,
      craftQuantity: quantity,
      surplus: plan ? plan.produced - quantity : 0,
      crafts: plan?.crafts ?? [],
      blockedByCycle: plan === null,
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
      blockedByCycle: reagents.some(reagent => reagent.blockedByCycle),
    };
  }

  // Each line plans its own batch needs. Surplus is not carried into sibling lines.
  return (recipe, batches = 1) => planMaterials(recipe, batches, new Set([recipe.itemId]));
}
