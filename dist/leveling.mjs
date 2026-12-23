import { priceReagent } from './market.mjs';
import { VENDOR_SELL_PRICES } from './vendor-prices.mjs';

export const FULL_LEVELING_RANGE = { current: 1, target: 300 };
const DEFAULT_RANKS = [
  { cap: 1, fee: 10 }, { cap: 75, fee: 500 }, { cap: 150, fee: 5_000 }, { cap: 225, fee: 50_000 },
];

export function isLevelingRange(range) {
  const { current, target } = range ?? {};
  return Number.isInteger(current) && Number.isInteger(target) && current >= 1 && current <= target && target <= 300;
}

function estimatedCrafts(from, to, yellow, gray) {
  let crafts = 0;
  for (let skill = from; skill < to; skill++) {
    crafts += skill <= yellow ? 1 : (gray - yellow) / (gray - skill);
  }
  return Math.ceil(crafts);
}

function addMaterial(list, item, quantity) {
  const previous = list.get(item.id);
  list.set(item.id, {
    ...item,
    vendorBuy: item.vendorBuy ?? previous?.vendorBuy,
    quantity: (previous?.quantity ?? 0) + quantity,
  });
}

export function buildLevelingPlan(path, recipes, range = FULL_LEVELING_RANGE, craftIntermediates, inventory, limits) {
  if (!isLevelingRange(range)) throw new Error('Invalid leveling skill range.');
  const { current, target } = range;
  const recipesById = new Map(recipes.map(recipe => [recipe.id, recipe]));
  const shopping = new Map();
  const stock = new Map();
  const prepRecipes = new Map();
  const remainingBatches = new Map(limits);
  const preparing = new Set();
  const equipped = new Set();
  const learned = new Set();
  const usedRecipes = new Set();
  const steps = [];
  const tools = path.tools ?? [];
  let routeSkill = 1;
  let rankFees = 0;
  let recipeFees = 0;

  function prepareTools(recipe, preparations, skill) {
    for (const tool of tools) {
      if (equipped.has(tool.id) ||
          (tool.requiredStation && recipe.station !== tool.requiredStation) ||
          (tool.requiredTool && !recipe.tools?.includes(tool.name))) continue;

      take(tool, tool.quantity, preparations, skill);
      equipped.add(tool.id);
    }
  }

  function take(item, quantity, preparations, skill) {
    const available = stock.get(item.id) ?? 0;
    stock.set(item.id, Math.max(0, available - quantity));
    const missing = quantity - available;
    if (missing <= 0) return;

    const option = prepRecipes.get(item.id);
    // A rod must exist before converting dust for it. Buy the initial mote instead.
    const needsUnfinishedTool = option && tools.some(tool => preparing.has(tool.id) &&
      tool.requiredTool && option.recipe.tools?.includes(tool.name));
    if (!option || option.recipe.skill > skill || preparing.has(item.id) || needsUnfinishedTool) {
      addMaterial(shopping, item, missing);
      return;
    }

    const { recipe: prep, fee } = option;
    // Earlier shopping lines already claim that much of Have, even before a prep recipe is learned.
    const have = inventory?.[item.id];
    const committed = shopping.get(item.id)?.quantity ?? 0;
    const owned = Number.isSafeInteger(have) ? Math.max(0, have - committed) : 0;
    const limit = remainingBatches.get(prep.id) ?? Infinity;
    const crafts = Math.min(limit, Math.ceil(Math.max(0, missing - owned) / prep.quantity));
    if (Number.isFinite(limit)) remainingBatches.set(prep.id, limit - crafts);
    const produced = prep.quantity * crafts;
    // Keep Have editable. Use whole-batch output first so spare inventory never becomes vendor stock.
    if (owned || produced < missing) addMaterial(shopping, item, Math.max(0, missing - produced));
    if (!crafts) return;

    const training = fee && !learned.has(prep.id) ? { skill: prep.skill, fee } : null;
    if (training) recipeFees += fee;
    learned.add(prep.id);
    usedRecipes.add(prep.id);

    preparing.add(item.id);
    prepareTools(prep, preparations, skill);
    for (const reagent of prep.reagents) take(reagent, reagent.quantity * crafts, preparations, skill);
    preparing.delete(item.id);
    stock.set(item.id, Math.max(0, produced - missing));
    const previous = preparations.get(item.id);
    preparations.set(item.id, {
      id: item.id,
      name: prep.outputName ?? prep.name,
      crafts: crafts + (previous?.crafts ?? 0),
      quantity: produced + (previous?.quantity ?? 0),
      training: previous?.training ?? training,
    });
  }

  for (const { id, recipeId } of tools) {
    if (!recipeId) continue;
    const step = path.steps.find(step => step.id === recipeId);
    const recipe = recipesById.get(recipeId);
    if (!step || !recipe || recipe.itemId !== id) throw new Error(`Invalid leveling tool recipe ${recipeId}.`);
    prepRecipes.set(id, { recipe, fee: step.fee });
  }

  for (const { id, fee } of path.optionalPrep ?? []) {
    if (!craftIntermediates?.has(id)) continue;
    const recipe = recipesById.get(id);
    if (!recipe || recipe.legacy || recipe.seasonOfDiscovery || recipe.availability !== 'observed') {
      throw new Error(`Invalid leveling preparation recipe ${id}.`);
    }
    prepRecipes.set(recipe.itemId, { recipe, fee });
  }

  for (const step of path.steps) {
    const { id, yellow, gray, prep } = step;
    const start = routeSkill;
    routeSkill = step.to;
    const recipe = recipesById.get(id);
    if (!recipe || recipe.legacy || recipe.seasonOfDiscovery || recipe.skill > start ||
        !(step.to > start && step.to <= gray && yellow <= gray)) {
      throw new Error(`Invalid leveling step for recipe ${id} from skill ${start} to ${step.to}.`);
    }

    const from = Math.max(start, current);
    const to = Math.min(step.to, target);
    if (from < to) {
      // Include rank purchases and quest supplies only when advancing beyond the cap.
      const ranks = (path.ranks ?? DEFAULT_RANKS).filter(rank => from <= rank.cap && rank.cap < to);
      for (const rank of ranks) {
        rankFees += rank.fee ?? 0;
        for (const item of rank.items ?? []) addMaterial(shopping, item, item.quantity);
      }
      const rankNote = ranks.map(rank => rank.note).filter(Boolean).join(' ');
      const crafts = estimatedCrafts(from, to, yellow, gray);
      const ingredients = new Map();
      for (const item of recipe.reagents) addMaterial(ingredients, item, item.quantity * crafts);
      const materials = [...ingredients.values()];
      const preparations = new Map();
      const alreadyLearned = learned.has(id);
      const unlock = alreadyLearned ? null : step.unlock;
      const fee = alreadyLearned ? 0 : (step.fee ?? 0);
      for (const item of unlock?.items ?? []) addMaterial(shopping, item, item.quantity);
      for (const item of materials) take(item, item.quantity, preparations, from);
      prepareTools(recipe, preparations, from);
      if (recipe.itemId > 0) {
        stock.set(recipe.itemId, (stock.get(recipe.itemId) ?? 0) + recipe.quantity * crafts);
      }
      recipeFees += fee;
      learned.add(id);
      usedRecipes.add(id);
      steps.push({ ...step, from, to, recipe, crafts, materials, rankNote, unlock, fee, alreadyLearned, preparations: [...preparations.values()] });
    }
    if (prep && (craftIntermediates ? craftIntermediates.has(id) : !path.buyIntermediates)) {
      prepRecipes.set(recipe.itemId, { recipe, fee: step.fee ?? 0 });
    }
  }

  if (routeSkill !== 300) throw new Error('The leveling path must reach skill 300.');

  // Keep a crafted tool even when the selected range ends before its first use.
  for (const { id, quantity } of tools) {
    if (!equipped.has(id) && stock.has(id)) stock.set(id, stock.get(id) - quantity);
  }

  return {
    steps,
    materials: [...shopping.values()],
    vendorStock: new Map([...stock].filter(([, quantity]) => quantity > 0)),
    recipeCount: usedRecipes.size,
    craftCount: steps.reduce((total, step) => total + step.crafts +
      step.preparations.reduce((subtotal, prep) => subtotal + prep.crafts, 0), 0),
    rankFees,
    recipeFees,
  };
}

export function buildLevelingPlans(path, recipes, range, inventory, comparePreps = path.key === 'budget') {
  if (!comparePreps) return [buildLevelingPlan(path, recipes, range, undefined, inventory)];

  const learnedPreps = path.steps.filter(step => step.prep).map(({ id }) => id);
  const prepIds = new Set([...learnedPreps, ...(path.optionalPrep ?? []).map(({ id }) => id)]);
  // Skip combinations that change nothing for this range and stock. Making
  // every extra part exposes all reachable preparation recipes, including
  // nested ones. Buying a part can only remove those requirements.
  const all = buildLevelingPlan(path, recipes, range, prepIds, inventory);
  const used = new Set(all.steps.flatMap(step => step.preparations.map(item => item.id)));
  const outputs = new Map(recipes.map(recipe => [recipe.id, recipe.itemId]));
  // Compare whole-route choices so each option shares its stock and one-time fees across steps.
  const choices = [new Set(path.buyIntermediates ? [] : learnedPreps)];
  for (const id of prepIds) {
    if (!used.has(outputs.get(id))) continue;
    choices.push(...choices.map(choice => {
      const alternate = new Set(choice);
      if (alternate.has(id)) alternate.delete(id);
      else alternate.add(id);
      return alternate;
    }));
  }
  return choices.map(choice => choice.size === prepIds.size ? all : buildLevelingPlan(path, recipes, range, choice, inventory));
}

export function buildRouteOptions(paths, recipes, range, inventory) {
  // Budget is a price comparison over all recipe lists, including each card's
  // original plan. Keep the actual plan so costs, instructions and sales agree.
  const candidates = [];
  const splits = [];
  const routes = paths.map(path => {
    const options = buildLevelingPlans(path, recipes, range, inventory, true);
    for (const plan of options) plan.path = path;
    candidates.push(...options);
    const plan = options[0];
    const split = preparationSplits(path, recipes, range, inventory);
    if (split) splits.push(split);
    return { key: path.key, name: path.name, note: path.note, plan, plans: [plan] };
  });
  const budget = routes.find(route => route.key === 'budget');
  budget.plans = [budget.plan, ...candidates.filter(plan => plan !== budget.plan)];
  budget.splits = splits;
  return routes;
}

// Price the material lines affected by each extra batch. A handful of cheap
// bolts may be worth buying even when making the entire order is cheaper
// than buying the entire order. Test whole batches, then rebuild the winning
// combination to reconcile shared ingredients, tools, stock and fees.
function preparationSplits(path, recipes, range, inventory) {
  const ids = new Set([...path.steps.filter(step => step.prep), ...(path.optionalPrep ?? [])].map(step => step.id));
  if (!ids.size) return null;
  const build = limits => buildLevelingPlan(path, recipes, range, ids, inventory, limits);
  const craft = build();
  const preps = craft.steps.flatMap(step => step.preparations);
  const options = recipes.filter(recipe => ids.has(recipe.id)).map(recipe => {
    const uses = preps.filter(prep => prep.id === recipe.itemId);
    const batches = uses.reduce((n, prep) => n + prep.crafts, 0);
    const fee = uses.find(prep => prep.training)?.training.fee ?? 0;
    return { recipe, batches, fee };
  }).filter(option => option.batches);
  if (!options.length) return null;
  const buy = buildLevelingPlan(path, recipes, range, new Set(), inventory);
  const quantities = new Map(buy.materials.map(item => [item.id, item.quantity]));
  return (quotes, basis) => {
    const limits = new Map();
    const needs = new Map(quantities);
    let mixed = false;
    for (const { recipe, batches, fee } of options) {
      const { id, itemId, reagents, quantity } = recipe;
      const output = buy.materials.find(item => item.id === itemId);
      if (!output) continue;
      const amount = (item, delta) => (needs.get(item.id) ?? 0) + delta;
      function cost(item, delta) {
        const quantity = amount(item, delta) - (inventory?.[item.id] ?? 0);
        if (quantity <= 0) return 0;
        return priceReagent({ ...item, quantity }, quotes, basis).cost ?? Infinity;
      }
      let best = Infinity;
      let count = 0;
      for (let n = 0; n <= batches; n++) {
        let total = cost(output, -quantity * n) + (n ? fee : 0);
        for (const item of reagents) total += cost(item, n * item.quantity);
        if (total < best) {
          best = total;
          count = n;
        }
      }
      if (count > 0 && count < batches) mixed = true;
      limits.set(id, count);
      for (const item of reagents) needs.set(item.id, amount(item, count * item.quantity));
    }
    return mixed ? { ...build(limits), path } : null;
  };
}

export function chooseRoutePlan(route, quotes, basis, inventory) {
  const extra = route.splits?.map(split => split(quotes, basis)).filter(Boolean) ?? [];
  return chooseLevelingPlan([...route.plans, ...extra], quotes, basis, inventory);
}

export function estimateLevelingVendorSales({ vendorStock }, vendorPrices = VENDOR_SELL_PRICES) {
  let knownTotal = 0;
  let missing = 0;
  for (const [id, quantity] of vendorStock) {
    const price = vendorPrices[id];
    if (Number.isSafeInteger(price) && price >= 0) knownTotal += price * quantity;
    else missing++;
  }
  return { total: missing ? null : knownTotal, knownTotal, missing };
}

export function priceLevelingPlan({ materials: list, rankFees = 0, recipeFees = 0 }, quotes, basis, inventory) {
  const materials = list.map(item => {
    const have = inventory?.[item.id];
    const quantity = Number.isSafeInteger(have) && have > 0 ? Math.max(0, item.quantity - have) : item.quantity;
    return quantity > 0
      ? priceReagent({ ...item, quantity }, quotes, basis)
      : { id: item.id, name: item.name, quantity, unitCost: null, cost: 0, source: null };
  });
  const missing = materials.filter(item => item.cost === null).length;
  const materialCost = materials.reduce((total, item) => total + (item.cost ?? 0), 0);
  const knownCost = materialCost + rankFees + recipeFees;
  return { materials, missing, knownCost, total: missing ? null : knownCost };
}

export function priceLevelingCraft(step, materials, inventory, planner) {
  const remaining = new Map(materials.map(({ id, quantity }) => [id, quantity]));
  const stock = { ...inventory };

  // The direct list already used some stock. Share what remains across all preparation recipes.
  for (const { id, quantity } of step.materials) {
    const used = quantity - remaining.get(id);
    if (used > 0) stock[id] -= used;
  }

  return planner(step.recipe, step.crafts, remaining, stock);
}

export function chooseLevelingPlan(plans, quotes, basis, inventory) {
  let best;
  for (const plan of plans) {
    const price = priceLevelingPlan(plan, quotes, basis, inventory);
    // Unknown prices cancel out only when both plans need exactly the same unpriced supplies.
    const unpriced = price.materials.filter(item => item.cost === null)
      .map(({ id, quantity }) => `${id}×${quantity}`).sort().join(',');
    const comparable = best && unpriced === best.unpriced;
    let cheaper = comparable && price.knownCost < best.price.knownCost;
    if (comparable && price.knownCost === best.price.knownCost) {
      const sales = estimateLevelingVendorSales(plan).total ?? -Infinity;
      const previous = estimateLevelingVendorSales(best.plan).total ?? -Infinity;
      cheaper = sales > previous || (sales === previous && plan.craftCount < best.plan.craftCount);
    }
    if (!best || price.missing < best.price.missing || cheaper) best = { plan, price, unpriced };
  }
  return best;
}
