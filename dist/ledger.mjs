import { getEconomics } from './market.mjs';
import { createMaterialPlanner } from './materials.mjs';
import { getOpportunity } from './opportunity.mjs';
import { profileRestriction } from './professions.mjs';

export function buildLedger({ recipes, materialRecipes }, quotes, { fee, basis, profile } = {}) {
  const planMaterials = createMaterialPlanner(materialRecipes, quotes, { basis, profile });
  const planCheapest = createMaterialPlanner(materialRecipes, quotes, { basis, profile, strategy: 'cheapest' });
  const entries = recipes.map(recipe => {
    const restriction = profileRestriction(recipe, profile);
    const buy = getEconomics(recipe, quotes, { fee, basis });
    const craft = planMaterials(recipe);
    const cheapest = planCheapest(recipe);
    // Keep quotes and material plans browsable even if the final craft is out of reach.
    if (restriction) {
      buy.profit = null;
      buy.roi = null;
    }
    const net = restriction ? null : buy.net;
    const craftProfit = craft.cost === null || net === null ? null : net - craft.cost;
    const cheapestProfit = cheapest.cost === null || net === null ? null : net - cheapest.cost;
    const opportunity = getOpportunity(buy.profit, craftProfit, buy.soldPerDay, cheapestProfit);
    return { recipe, buy, craft, craftProfit, cheapest, cheapestProfit, opportunity, restriction };
  });
  return { entries, planMaterials };
}
