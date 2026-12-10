const dateLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const axisNumber = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 4 });
const feeLabel = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 });
const methods = [['buy', 'Buy'], ['craft', 'Craft'], ['cheapest', 'Cheapest']];

function dayLabels(day) {
  const date = new Date(day * 1000);
  return { label: dateLabel.format(date), iso: date.toISOString().slice(0, 10) };
}

function scale(values) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const targetStep = Math.max(1, (max - min) / 3, max / 20);
  const magnitude = 10 ** Math.floor(Math.log10(targetStep));
  const step = [1, 2, 5, 10].find(factor => factor * magnitude >= targetStep) * magnitude;
  const middle = Math.round((min + max) / (2 * step)) * step;
  const bottom = Math.max(0, middle - 2 * step);
  const ticks = Array.from({ length: 5 }, (_, index) => bottom + (4 - index) * step);
  const [unit, symbol] = ticks[0] >= 10_000 ? [10_000, 'g'] : ticks[0] >= 100 ? [100, 's'] : [1, 'c'];
  return {
    labels: ticks.map(value => `${axisNumber.format(value / unit)}${symbol}`),
    y: value => (ticks[0] - value) / (4 * step) * 100,
  };
}

function plotSeries(days, key, y) {
  const points = days.map((day, index) => Number.isFinite(day[key]) ? [10 + 20 * index, y(day[key])] : null);
  const path = points.map((point, index) => {
    if (!point) return '';
    return `${points[index - 1] ? 'L' : 'M'}${point.join(' ')}`;
  }).join(' ');
  return {
    line: `<path class="margin-${key}" d="${path}" vector-effect="non-scaling-stroke"/>`,
    markers: points.filter(Boolean).map(([x, y]) => `<i class="margin-point margin-${key}" style="left:${x}%;top:${y}%"></i>`).join(''),
  };
}

function pricePlot(days, values) {
  const { labels, y } = scale(values);
  const sale = plotSeries(days, 'saleValue', y);
  const reagents = plotSeries(days, 'reagentCost', y);
  return `<div class="margin-plot-grid" aria-hidden="true">
    <div class="margin-axis-y">${labels.map(label => `<span>${label}</span>`).join('')}</div>
    <div class="margin-plot">
      <div class="margin-gridlines"></div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">${reagents.line}${sale.line}</svg>
      ${reagents.markers}${sale.markers}
    </div>
    <div class="margin-axis-x">${days.map(({ day }, index) => `<span>${index === days.length - 1 ? 'Today' : dayLabels(day).label}</span>`).join('')}</div>
  </div>
  <ul class="margin-legend" aria-hidden="true"><li class="margin-saleValue">Sale value</li><li class="margin-reagentCost">Reagent cost</li></ul>`;
}

function dailyValues(days, money) {
  return `<details class="margin-values" data-step="margin-values"><summary>Daily values</summary>
    <table>
      <caption class="sr-only">Daily sale value, reagent cost and after-cut profit per craft in UTC</caption>
      <thead><tr><th scope="col">Day</th><th scope="col">Sale value</th><th scope="col">Reagents</th><th scope="col">Net profit</th></tr></thead>
      <tbody>${days.map(({ day, saleValue, reagentCost, profit }) => {
        const { label, iso } = dayLabels(day);
        const profitClass = profit > 0 ? 'gain' : profit < 0 ? 'loss' : '';
        return `<tr><th scope="row"><time datetime="${iso}">${label}</time></th><td>${money(saleValue)}</td><td>${money(reagentCost)}</td><td class="${profitClass}">${money(profit, true)}</td></tr>`;
      }).join('')}</tbody>
    </table>
  </details>`;
}

export function renderMarginChart(history, { fee, strategy, loading, money }) {
  if (!history) return '';
  const { days, breakEven } = history;
  const values = days.flatMap(({ saleValue, reagentCost }) => [saleValue, reagentCost]).filter(Number.isFinite);
  const priced = days.filter(({ profit }) => Number.isFinite(profit));
  const profitable = priced.filter(({ profit }) => profit > 0).length;
  const todayHasCost = Number.isFinite(days.at(-1)?.reagentCost);
  const status = loading ? 'Loading daily market prices…' : 'Daily market prices are unavailable.';
  const breakEvenNote = breakEven === null && todayHasCost ? 'The auction cut takes all sale proceeds.' :
    breakEven === null && !loading ? 'Today’s reagent cost is unavailable.' : '';
  return `<section class="margin-chart" aria-labelledby="margin-title">
    <div class="margin-header">
      <div><h3 id="margin-title">Five-day margin</h3><p>Per craft · Daily market prices (UTC)</p></div>
      <label>Reagent sourcing<select id="margin-strategy">${methods.map(([id, label]) =>
        `<option value="${id}"${id === strategy ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
    </div>
    ${values.length ? pricePlot(days, values) : `<p class="margin-empty">${status}</p>`}
    <div class="margin-break-even">
      <div><strong>Today’s break-even</strong><p>Per item · ${feeLabel.format(fee)} auction cut</p></div>
      <div class="margin-break-even-price">${money(breakEven)}</div>
      ${breakEvenNote ? `<p class="margin-break-even-note">${breakEvenNote}</p>` : ''}
    </div>
    ${values.length ? `<div class="margin-summary">
      <p>${priced.length ? `<strong>${profitable} of ${priced.length}</strong> priced ${priced.length === 1 ? 'day' : 'days'} profitable after cut` : 'No days with a complete margin'}</p>
      ${dailyValues(days, money)}
    </div>` : ''}
  </section>`;
}
