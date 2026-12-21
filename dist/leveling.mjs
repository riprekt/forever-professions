import { priceReagent } from './market.mjs';
import { VENDOR_SELL_PRICES } from './vendor-prices.mjs';

export const FULL_LEVELING_RANGE = { current: 1, target: 300 };
const RANK_FEES = [[1, 10], [75, 500], [150, 5_000], [225, 50_000]];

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

export function buildLevelingPlan(path, recipes, range = FULL_LEVELING_RANGE, craftIntermediates) {
  if (!isLevelingRange(range)) throw new Error('Invalid leveling skill range.');
  const { current, target } = range;
  const recipesById = new Map(recipes.map(recipe => [recipe.id, recipe]));
  const shopping = new Map();
  const stock = new Map();
  const prepRecipes = new Map();
  const preparing = new Set();
  const equipped = new Set();
  const learned = new Set();
  const usedRecipes = new Set();
  const steps = [];
  const tools = path.tools ?? [];
  let routeSkill = 1;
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
    if (!option || option.recipe.skill > skill || preparing.has(item.id)) {
      addMaterial(shopping, item, missing);
      return;
    }

    const { recipe: prep, fee } = option;
    const training = fee && !learned.has(prep.id) ? { skill: prep.skill, fee } : null;
    if (training) recipeFees += fee;
    learned.add(prep.id);
    usedRecipes.add(prep.id);

    const crafts = Math.ceil(missing / prep.quantity);
    preparing.add(item.id);
    prepareTools(prep, preparations, skill);
    for (const reagent of prep.reagents) take(reagent, reagent.quantity * crafts, preparations, skill);
    preparing.delete(item.id);
    const produced = prep.quantity * crafts;
    stock.set(item.id, produced - missing);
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
      steps.push({ ...step, from, to, recipe, crafts, materials, unlock, fee, alreadyLearned, preparations: [...preparations.values()] });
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
    rankFees: RANK_FEES.reduce((sum, [cap, fee]) => current <= cap && cap < target ? sum + fee : sum, 0),
    recipeFees,
  };
}

export function buildLevelingPlans(path, recipes, range) {
  if (path.key !== 'budget') return [buildLevelingPlan(path, recipes, range)];

  const learnedPreps = path.steps.filter(step => step.prep).map(({ id }) => id);
  const prepIds = new Set([...learnedPreps, ...(path.optionalPrep ?? []).map(({ id }) => id)]);
  // Compare whole-route choices so each option shares its stock and one-time fees across steps.
  const choices = [new Set(learnedPreps)];
  for (const id of prepIds) {
    choices.push(...choices.map(choice => {
      const alternate = new Set(choice);
      if (alternate.has(id)) alternate.delete(id);
      else alternate.add(id);
      return alternate;
    }));
  }
  return choices.map(choice => buildLevelingPlan(path, recipes, range, choice));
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

function totalCraftCost(lines) {
  return lines.some(line => line.cost === null) ? null : lines.reduce((total, line) => total + line.cost, 0);
}

export function priceLevelingCraft(step, materials, inventory, planner) {
  const remaining = new Map(materials.map(({ id, quantity }) => [id, quantity]));
  const plan = planner(step.recipe, step.crafts, remaining);
  const stock = { ...inventory };

  // The direct list already used some stock. Share what remains across all preparation recipes.
  for (const { id, quantity } of step.materials) {
    const used = quantity - remaining.get(id);
    if (used > 0) stock[id] -= used;
  }

  function priceReagentLine(reagent, direct = false) {
    if (reagent.crafts.length) {
      const crafts = reagent.crafts.map(craft => {
        const reagents = craft.reagents.map(input => priceReagentLine(input));
        return { ...craft, reagents, cost: totalCraftCost(reagents) };
      });
      const cost = totalCraftCost(crafts);
      return { ...reagent, crafts, cost, unitCost: cost === null ? null : cost / reagent.quantity };
    }
    if (direct || reagent.blockedByCycle) return reagent;

    const have = stock[reagent.id];
    const used = Number.isSafeInteger(have) && have > 0 ? Math.min(have, reagent.quantity) : 0;
    if (used) stock[reagent.id] -= used;
    const need = reagent.quantity - used;
    const cost = need === 0 ? 0 : reagent.buyUnitCost === null ? null : need * reagent.buyUnitCost;
    return { ...reagent, need, cost, buyQuantity: cost === null ? 0 : need };
  }

  const reagents = plan.reagents.map(reagent => priceReagentLine(reagent, true));
  return { ...plan, reagents, cost: totalCraftCost(reagents), missingReagents: reagents.filter(line => line.cost === null) };
}

export function chooseLevelingPlan(plans, quotes, basis, inventory) {
  let best;
  for (const plan of plans) {
    const price = priceLevelingPlan(plan, quotes, basis, inventory);
    // Unknown prices cancel out only when both plans need exactly the same unpriced supplies.
    const unpriced = price.materials.filter(item => item.cost === null)
      .map(({ id, quantity }) => `${id}×${quantity}`).sort().join(',');
    const comparable = best && unpriced === best.unpriced;
    const cheaper = comparable && (price.knownCost < best.price.knownCost ||
      (price.knownCost === best.price.knownCost && plan.craftCount < best.plan.craftCount));
    if (!best || price.missing < best.price.missing || cheaper) best = { plan, price, unpriced };
  }
  return best;
}
