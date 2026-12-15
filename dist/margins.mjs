import { getAuctionRestriction, getEconomics, getMarketDays } from './market.mjs';
import { createMaterialPlanner } from './materials.mjs';
import { canUseRecipe } from './professions.mjs';

function breakEvenPrice(cost, quantity, fee) {
  if (cost === null || !Number.isSafeInteger(quantity) || quantity <= 0) return null;
  if (cost === 0) return 0;
  const keptBasisPoints = 10_000 - Math.round(fee * 10_000);
  if (keptBasisPoints <= 0) return null;
  // The floored fee makes net proceeds the ceiling of the retained share.
  return Math.floor((Math.ceil(cost) - 1) * 10_000 / (quantity * keptBasisPoints)) + 1;
}

export function getMarginHistory(recipe, recipes, history, { fee = 0.05, strategy = 'cheapest', profile } = {}) {
  if (getAuctionRestriction(recipe) !== null || !canUseRecipe(recipe, profile)) return null;

  const sources = strategy === 'buy' ? [recipe] : [recipe, ...recipes];
  const ids = new Set(sources.flatMap(source => source.reagents.map(reagent => reagent.id)));
  ids.add(recipe.itemId);

  const days = getMarketDays().map(day => {
    const quotes = new Map();
    const index = history?.days.indexOf(day) ?? -1;
    if (index >= 0) {
      for (const id of ids) {
        const market = history.items[id]?.[index];
        if (market != null) quotes.set(id, { market });
      }
    }

    const { cost, revenue: saleValue, net } = getEconomics(recipe, quotes, { fee });
    const reagentCost = strategy === 'buy' ? cost : createMaterialPlanner(recipes, quotes, { strategy, profile })(recipe).cost;
    const profit = net === null || reagentCost === null ? null : net - reagentCost;
    return { day, saleValue, reagentCost, profit };
  });

  return { days, breakEven: breakEvenPrice(days.at(-1).reagentCost, recipe.quantity, fee) };
}
