export const OPPORTUNITY_HALF_WEIGHT_VOLUME = 10;

export function getOpportunity(buyProfit, craftProfit, soldPerDay, cheapestProfit) {
  if (!Number.isFinite(soldPerDay) || soldPerDay < 0) return { score: null, method: null };

  const buy = Number.isFinite(buyProfit) ? buyProfit : -Infinity;
  const craft = Number.isFinite(craftProfit) ? craftProfit : -Infinity;
  const cheapest = Number.isFinite(cheapestProfit) ? cheapestProfit : -Infinity;
  const best = Math.max(buy, craft, cheapest);

  if (!Number.isFinite(best)) return { score: null, method: null };
  if (best <= 0 || soldPerDay === 0) return { score: 0, method: null };

  const volumeWeight = soldPerDay / (soldPerDay + OPPORTUNITY_HALF_WEIGHT_VOLUME);
  // Keep large margins on rarely sold items from crowding out regular sellers.
  const slowSalesWeight = Math.min(1, soldPerDay) ** 2;
  let method = buy === craft ? 'either' : buy > craft ? 'buy' : 'craft';
  if (cheapest > buy && cheapest > craft) method = 'cheapest';
  return { score: best / 10_000 * volumeWeight * slowSalesWeight, method };
}
