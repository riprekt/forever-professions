function inRange(value, min, max) {
  const hasMin = Number.isFinite(min);
  const hasMax = Number.isFinite(max);
  if (!hasMin && !hasMax) return true;

  return Number.isFinite(value) && (!hasMin || value >= min) && (!hasMax || value <= max);
}

export function matchesRanges({ recipe, buy, craft, craftProfit, cheapest, cheapestProfit }, {
  minSkill, maxSkill, minCost, maxCost, minProfit, minVolume, estimateMethod = 'either',
} = {}) {
  if (!inRange(recipe?.skill, minSkill, maxSkill)) return false;
  const volume = buy?.soldPerDay;
  if (!inRange(volume < 0 ? null : volume, minVolume)) return false;

  const buyMatches = inRange(buy?.cost, minCost, maxCost) && inRange(buy?.profit, minProfit);
  const craftMatches = inRange(craft?.cost, minCost, maxCost) && inRange(craftProfit, minProfit);
  const cheapestMatches = inRange(cheapest?.cost, minCost, maxCost) && inRange(cheapestProfit, minProfit);

  if (estimateMethod === 'buy') return buyMatches;
  if (estimateMethod === 'craft') return craftMatches;
  if (estimateMethod === 'cheapest') return cheapestMatches;
  return buyMatches || craftMatches || cheapestMatches;
}
