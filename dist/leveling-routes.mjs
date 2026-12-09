function auctionRecipe(id, name, slug) {
  return {
    source: 'Auction house',
    link: `https://wowfah.com/eu/normal/horde/item/${slug}`,
    items: [{ id, name, quantity: 1 }],
  };
}

export const LEVELING_PATHS = {
  tailoring: {
    trainers: 'https://www.wow-professions.com/forever/tailoring-trainers',
    note: 'Keep the bolts you make. The shopping list starts from raw cloth and includes extra bolts for later steps.',
    steps: [
      { id: 2963, to: 30, yellow: 25, gray: 50, prep: true },
      { id: 8776, to: 75, yellow: 50, gray: 85, fee: 50 },
      { id: 12046, to: 100, yellow: 75, gray: 110, fee: 300 },
      { id: 3839, to: 120, yellow: 110, gray: 120, fee: 500, prep: true },
      { id: 8760, to: 135, yellow: 130, gray: 140, fee: 600 },
      { id: 3871, to: 140, yellow: 145, gray: 155, fee: 500 },
      { id: 3865, to: 150, yellow: 145, gray: 150, fee: 1_000, prep: true },
      { id: 8791, to: 170, yellow: 170, gray: 190, fee: 2_500 },
      { id: 8799, to: 190, yellow: 180, gray: 200, fee: 3_000 },
      { id: 12053, to: 205, yellow: 195, gray: 225, fee: 5_000 },
      { id: 18401, to: 215, yellow: 210, gray: 215, fee: 10_000, prep: true },
      { id: 18402, to: 240, yellow: 225, gray: 255, fee: 10_000 },
      {
        id: 18420, to: 260, yellow: 245, gray: 275,
        unlock: auctionRecipe(14484, 'Pattern: Brightcloth Cloak', 'pattern-brightcloth-cloak'),
      },
      {
        id: 18449, to: 300, yellow: 275, gray: 305,
        unlock: auctionRecipe(14504, 'Pattern: Runecloth Shoulders', 'pattern-runecloth-shoulders'),
      },
    ],
  },
  blacksmithing: {
    trainers: 'https://www.wow-professions.com/forever/blacksmithing-trainers',
    note: 'Use a Blacksmith Hammer and a town anvil for equipment crafts.',
    tools: [{ id: 5956, name: 'Blacksmith Hammer', quantity: 1, vendorBuy: 18, requiredStation: 'Anvil' }],
    steps: [
      { id: 2660, to: 30, yellow: 15, gray: 55 },
      { id: 3320, to: 80, yellow: 45, gray: 85, fee: 100 },
      { id: 2668, to: 140, yellow: 120, gray: 150, fee: 300 },
      { id: 3501, to: 180, yellow: 165, gray: 190, fee: 1_000 },
      { id: 9928, to: 210, yellow: 200, gray: 220, fee: 5_000 },
      {
        id: 9964, to: 240, yellow: 230, gray: 250,
        unlock: auctionRecipe(7989, 'Plans: Mithril Spurs', 'plans-mithril-spurs'),
      },
      {
        id: 16644, to: 260, yellow: 250, gray: 270,
        unlock: auctionRecipe(12684, 'Plans: Thorium Bracers', 'plans-thorium-bracers'),
      },
      {
        id: 16652, to: 275, yellow: 275, gray: 295,
        unlock: auctionRecipe(12693, 'Plans: Thorium Boots', 'plans-thorium-boots'),
      },
      {
        id: 16662, to: 300, yellow: 295, gray: 315,
        unlock: auctionRecipe(12704, 'Plans: Thorium Leggings', 'plans-thorium-leggings'),
      },
    ],
  },
};

const runeclothHeadband = auctionRecipe(14498, 'Pattern: Runecloth Headband', 'pattern-runecloth-headband');
const alternatives = {
  tailoring: {
    budget: {
      note: 'The list compares buying bolts with making them from raw cloth. It credits the bolts you make while leveling.',
      changes: {
        18402: [{ to: 235 }],
        18420: [
          { to: 255 },
          { id: 18444, to: 280, yellow: 265, gray: 295, unlock: runeclothHeadband },
        ],
      },
    },
    fastest: {
      buyIntermediates: true,
      note: 'Keep any bolts you make while leveling. Buy the remaining bolts to save crafting time.',
      changes: {
        3839: [
          { to: 110 },
          { id: 6690, to: 120, yellow: 130, gray: 160, fee: 1_000 },
        ],
        3865: [{ id: 8489, to: 150, yellow: 150, gray: 160, fee: 750 }],
        18401: [{ to: 210 }],
        18402: [{ to: 230 }],
        18420: [
          { to: 250 },
          { id: 18444, to: 265, yellow: 265, gray: 295, unlock: runeclothHeadband },
        ],
      },
    },
  },
  blacksmithing: {
    budget: {
      optionalPrep: [{ id: 9920, fee: 2_500 }],
      note: 'The list compares buying Solid Grinding Stone with crafting it, including training. Bring a Blacksmith Hammer and use a town anvil for equipment crafts.',
      changes: {
        2668: [
          { to: 100 },
          { id: 2674, to: 112, yellow: 100, gray: 115, fee: 1_000 },
          { to: 140 },
        ],
        3501: [
          { to: 175 },
          { id: 9918, to: 185, yellow: 175, gray: 185, fee: 2_500 },
        ],
        9964: [
          { to: 225 },
          { id: 16641, to: 235, yellow: 230, gray: 235, fee: 10_000 },
          { to: 240 },
        ],
      },
    },
    fastest: {
      changes: {
        2660: [{ to: 15 }],
        3320: [
          { id: 2662, to: 45, yellow: 50, gray: 90, fee: 50 },
          { id: 2666, to: 80, yellow: 85, gray: 125, fee: 200 },
        ],
        2668: [
          { to: 120 },
          { id: 3333, to: 140, yellow: 140, gray: 170, fee: 1_000 },
        ],
        3501: [
          { to: 165 },
          { id: 7223, to: 180, yellow: 185, gray: 210, fee: 1_000 },
        ],
        9928: [
          { to: 200 },
          { id: 9935, to: 210, yellow: 210, gray: 230, fee: 5_000 },
        ],
        9964: [{ to: 230 }],
        16644: [{ to: 255 }],
        16652: [{ to: 280 }],
        16662: [
          {
            id: 16725, to: 300, yellow: 300, gray: 320,
            unlock: auctionRecipe(12713, 'Plans: Radiant Leggings', 'plans-radiant-leggings'),
          },
        ],
      },
    },
  },
};

export function getLevelingRoutes(profession) {
  const { steps, note, tools } = LEVELING_PATHS[profession];
  return [
    { key: 'simple', name: 'Fewer recipes', steps, note, tools },
    ...Object.entries(alternatives[profession]).map(([key, { changes, buyIntermediates, optionalPrep, note: routeNote }]) => ({
      key,
      name: key === 'budget' ? 'Budget' : 'Fastest',
      note: routeNote ?? note,
      tools,
      buyIntermediates,
      optionalPrep,
      steps: steps.flatMap(step => changes[step.id]?.map(change => change.id ? change : { ...step, ...change }) ?? step),
    })),
  ];
}
