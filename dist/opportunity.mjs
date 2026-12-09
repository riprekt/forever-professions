export const OPPORTUNITY_HALF_WEIGHT_VOLUME = 10;

export function getOpportunity(buyProfit, craftProfit, soldPerDay) {
  if (!Number.isFinite(soldPerDay) || soldPerDay < 0) return { score: null, method: null };

  const buy = Number.isFinite(buyProfit) ? buyProfit : -Infinity;
  const craft = Number.isFinite(craftProfit) ? craftProfit : -Infinity;
  const best = Math.max(buy, craft);

  if (!Number.isFinite(best)) return { score: null, method: null };
  if (best <= 0 || soldPerDay === 0) return { score: 0, method: null };

  const volumeWeight = soldPerDay / (soldPerDay + OPPORTUNITY_HALF_WEIGHT_VOLUME);
  const method = buy === craft ? 'either' : best === buy ? 'buy' : 'craft';
  return { score: best / 10_000 * volumeWeight, method };
}
