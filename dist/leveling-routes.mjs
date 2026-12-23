function auctionRecipe(id, name, slug) {
  return {
    source: 'Auction house',
    link: `https://wowfah.com/eu/normal/horde/item/${slug}`,
    items: [{ id, name, quantity: 1 }],
  };
}

const thoriumWidget = {
  source: 'Vendor · Sovik or Gearcutter Cogspinner',
  link: 'https://www.wowhead.com/forever/item=16042/schematic-thorium-widget',
  items: [{ id: 16042, name: 'Schematic: Thorium Widget', quantity: 1, vendorBuy: 12_000 }],
};
const thoriumTube = {
  source: 'Vendor · Xizzer Fizzbolt',
  link: 'https://www.wowhead.com/forever/item=16047/schematic-thorium-tube',
  items: [{ id: 16047, name: 'Schematic: Thorium Tube', quantity: 1, vendorBuy: 16_000, vendorOnly: true }],
};
const thoriumShells = auctionRecipe(16051, 'Schematic: Thorium Shells', 'schematic-thorium-shells');

const natureProtection = {
  source: 'Vendor · Alchemist Pestlezugg',
  link: 'https://www.wowhead.com/forever/item=6057/recipe-nature-protection-potion',
  items: [{ id: 6057, name: 'Recipe: Nature Protection Potion', quantity: 1, vendorBuy: 2_000, vendorOnly: true }],
};
const greaterDefense = {
  source: "Vendor · Kor'geld or Soolie Berryfizz",
  link: 'https://www.wowhead.com/forever/item=13478/recipe-elixir-of-superior-defense',
  items: [{ id: 13478, name: 'Recipe: Elixir of Superior Defense', quantity: 1, vendorBuy: 13_000 }],
};
const ragePotion = {
  source: 'Vendor · Hagrus, Ranik, or Xandar Goodbeard',
  link: 'https://www.wowhead.com/forever/item=5640/recipe-rage-potion',
  items: [{ id: 5640, name: 'Recipe: Rage Potion', quantity: 1, vendorBuy: 100 }],
};
const greaterArcaneProtection = auctionRecipe(13497, 'Recipe: Greater Arcane Protection Potion', 'recipe-greater-arcane-protection-potion');

function vendorRecipe(id, name, vendor, vendorBuy, vendorOnly = false) {
  return {
    source: `Vendor · ${vendor}`,
    link: `https://www.wowhead.com/forever/item=${id}`,
    items: [{ id, name, quantity: 1, vendorBuy, vendorOnly }],
  };
}

function vendorFormula(id, name, vendor, vendorBuy, vendorOnly) {
  return vendorRecipe(id, `Formula: ${name}`, vendor, vendorBuy, vendorOnly);
}

const lesserIntellect = vendorFormula(6349, 'Enchant 2H Weapon - Lesser Intellect', 'Kithas or Tilli Thistlefuzz', 500);
const minorManaOil = vendorFormula(20752, 'Minor Mana Oil', 'Enchanting Supplies', 3_000);
const lesserWizardOil = vendorFormula(20753, 'Lesser Wizard Oil', 'Enchanting Supplies', 4_000);
const lesserManaOil = vendorFormula(20754, 'Lesser Mana Oil', 'Kania', 10_000);
const wizardOil = vendorFormula(20755, 'Wizard Oil', 'Kania', 20_000);
const greaterStamina = vendorFormula(16217, 'Enchant Shield - Greater Stamina', "Daniel Bartlett or Mythrin'dir", 12_000, true);
const majorStamina = vendorFormula(16221, 'Enchant Chest - Major Stamina', 'Qia', 16_000);

const wickedLeatherGauntlets = {
  source: 'Vendor · Werg Thickblade or Leonard Porter',
  link: 'https://www.wowhead.com/forever/item=15725/pattern-wicked-leather-gauntlets',
  items: [{ id: 15725, name: 'Pattern: Wicked Leather Gauntlets', quantity: 1, vendorBuy: 12_000, vendorOnly: true }],
};
const runicLeatherHeadband = {
  source: 'Vendor · Jase Farlane',
  link: 'https://www.wowhead.com/forever/item=15756/pattern-runic-leather-headband',
  items: [{ id: 15756, name: 'Pattern: Runic Leather Headband', quantity: 1, vendorBuy: 22_000, vendorOnly: true }],
};
const tooledLeatherBoots = auctionRecipe(252865, 'Pattern: Tooled Leather Boots', 'pattern-tooled-leather-boots');
const blueSuedeBracers = auctionRecipe(252888, 'Pattern: Blue Suede Bracers', 'pattern-blue-suede-bracers');

const brilliantSmallfish = vendorRecipe(6325, 'Recipe: Brilliant Smallfish', 'Sewa Mistrunner or Catherine Leland', 40);
const slitherskinMackerel = vendorRecipe(6326, 'Recipe: Slitherskin Mackerel', 'Zansoa or Tansy Puddlefizz', 40);
const longjawMudSnapper = vendorRecipe(6328, 'Recipe: Longjaw Mud Snapper', 'Naal Mistrunner or Tansy Puddlefizz', 400);
const rainbowFinAlbacore = vendorRecipe(6368, 'Recipe: Rainbow Fin Albacore', 'Shankys or Catherine Leland', 400);
const bristleWhiskerCatfish = vendorRecipe(6330, 'Recipe: Bristle Whisker Catfish', 'Naal Mistrunner or Catherine Leland', 1_200);
const mithrilHeadTrout = vendorRecipe(17062, 'Recipe: Mithril Head Trout', 'Shankys or Tansy Puddlefizz', 2_200);
const roastRaptor = vendorRecipe(12228, 'Recipe: Roast Raptor', 'Keena or Hammon Karwn', 5_000, true);
const filetOfRedgill = vendorRecipe(13941, 'Recipe: Filet of Redgill', 'Kelsey Yance', 16_000);
const spottedYellowtail = vendorRecipe(13939, 'Recipe: Spotted Yellowtail', 'Gikkix', 16_000);
const nightfinSoup = vendorRecipe(13945, 'Recipe: Nightfin Soup', 'Gikkix', 20_000);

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
  engineering: {
    trainers: 'https://www.wow-professions.com/forever/engineering-trainers',
    note: 'Keep the tools and parts you make. Buy the bind-on-pickup Thorium Tube schematic on your engineer. Training estimates use base prices.',
    tools: [
      { id: 5956, name: 'Blacksmith Hammer', quantity: 1, vendorBuy: 18, requiredTool: true },
      { id: 6219, name: 'Arclight Spanner', quantity: 1, recipeId: 7430, requiredTool: true },
    ],
    steps: [
      { id: 3918, to: 30, yellow: 20, gray: 40, prep: true },
      { id: 3922, to: 50, yellow: 45, gray: 60, fee: 115, prep: true },
      { id: 7430, to: 51, yellow: 70, gray: 90, fee: 150 },
      { id: 3923, to: 75, yellow: 60, gray: 90, fee: 130 },
      { id: 3929, to: 90, yellow: 85, gray: 95, fee: 250, prep: true },
      { id: 3973, to: 105, yellow: 110, gray: 140, fee: 300 },
      { id: 3938, to: 125, yellow: 105, gray: 155, fee: 450 },
      { id: 3942, to: 145, yellow: 125, gray: 175, fee: 500 },
      { id: 3953, to: 175, yellow: 145, gray: 195, fee: 600 },
      { id: 12590, to: 176, yellow: 175, gray: 215, fee: 1_000 },
      { id: 12585, to: 195, yellow: 175, gray: 195, fee: 1_000, prep: true },
      { id: 12589, to: 200, yellow: 195, gray: 235, fee: 1_300 },
      { id: 12591, to: 215, yellow: 200, gray: 240, fee: 1_500, prep: true },
      { id: 12599, to: 238, yellow: 215, gray: 255, fee: 1_800, prep: true },
      { id: 12619, to: 250, yellow: 235, gray: 275, fee: 2_400 },
      { id: 19788, to: 260, yellow: 250, gray: 260, fee: 4_000, prep: true },
      { id: 19791, to: 285, yellow: 280, gray: 300, unlock: thoriumWidget },
      { id: 19795, to: 300, yellow: 295, gray: 315, unlock: thoriumTube },
    ],
  },
  alchemy: {
    trainers: 'https://www.wow-professions.com/forever/alchemy-trainers',
    note: 'Keep the Fire Oil you make. Buy Stonescale Oil for the final elixirs and pick up the bind-on-pickup Nature Protection Potion recipe on your alchemist.',
    steps: [
      { id: 7183, to: 70, yellow: 55, gray: 95 },
      { id: 2334, to: 90, yellow: 80, gray: 120, fee: 250 },
      { id: 3171, to: 130, yellow: 120, gray: 160, fee: 500 },
      { id: 7837, to: 150, yellow: 150, gray: 170, fee: 1_000, prep: true },
      { id: 7845, to: 166, yellow: 165, gray: 205, fee: 3_000 },
      { id: 3452, to: 195, yellow: 180, gray: 220, fee: 5_000 },
      { id: 7259, to: 235, yellow: 210, gray: 250, unlock: natureProtection },
      { id: 11465, to: 265, yellow: 250, gray: 290, fee: 12_000 },
      { id: 17554, to: 300, yellow: 280, gray: 320, unlock: greaterDefense },
    ],
  },
  enchanting: {
    trainers: 'https://www.wow-professions.com/forever/enchanting-trainers',
    note: 'Keep your runed rods. You can enchant the same piece of gear repeatedly. Buy the bind-on-pickup Greater Stamina shield formula on your enchanter.',
    tools: [
      { id: 6218, name: 'Runed Copper Rod', quantity: 1, recipeId: 7421, requiredTool: true },
      { id: 6339, name: 'Runed Silver Rod', quantity: 1, recipeId: 7795, requiredTool: true },
      { id: 11130, name: 'Runed Golden Rod', quantity: 1, recipeId: 13628, requiredTool: true },
      { id: 11145, name: 'Runed Truesilver Rod', quantity: 1, recipeId: 13702, requiredTool: true },
    ],
    steps: [
      { id: 7421, to: 2, yellow: 5, gray: 10 },
      { id: 7418, to: 20, yellow: 20, gray: 25 },
      { id: 7420, to: 70, yellow: 70, gray: 110, fee: 50 },
      { id: 14807, to: 125, yellow: 110, gray: 150, fee: 200 },
      { id: 7795, to: 126, yellow: 130, gray: 170, fee: 1_000 },
      { id: 7863, to: 160, yellow: 150, gray: 190, fee: 1_400 },
      { id: 13628, to: 161, yellow: 175, gray: 215, fee: 2_500 },
      { id: 13637, to: 200, yellow: 180, gray: 220, fee: 2_800 },
      { id: 13661, to: 210, yellow: 200, gray: 240, fee: 3_600 },
      { id: 13702, to: 211, yellow: 220, gray: 260, fee: 4_000 },
      { id: 13815, to: 250, yellow: 230, gray: 270, fee: 4_400 },
      { id: 25127, to: 265, yellow: 260, gray: 280, unlock: lesserManaOil },
      { id: 20017, to: 300, yellow: 285, gray: 325, unlock: greaterStamina },
    ],
  },
  leatherworking: {
    trainers: 'https://www.wow-professions.com/forever/leatherworking-trainers',
    note: 'Buy the Wicked Leather Gauntlets and Runic Leather Headband patterns on your leatherworker. Both bind on pickup.',
    steps: [
      { id: 2152, to: 40, yellow: 30, gray: 60 },
      { id: 3756, to: 90, yellow: 70, gray: 100, fee: 150 },
      { id: 7135, to: 120, yellow: 115, gray: 140, fee: 400 },
      { id: 3764, to: 150, yellow: 145, gray: 170, fee: 500 },
      { id: 7151, to: 180, yellow: 170, gray: 190, fee: 1_200 },
      { id: 10507, to: 205, yellow: 200, gray: 220, fee: 3_000 },
      { id: 10548, to: 235, yellow: 225, gray: 245, fee: 4_000 },
      { id: 19049, to: 265, yellow: 255, gray: 275, unlock: wickedLeatherGauntlets },
      { id: 19082, to: 300, yellow: 285, gray: 305, unlock: runicLeatherHeadband },
    ],
  },
  cooking: {
    trainers: 'https://www.wow-professions.com/forever/cooking-trainers',
    note: 'Use a cooking fire. This route keeps making Filet of Redgill to 300, so expect more attempts near the end.',
    ranks: [
      { cap: 1, fee: 100 },
      { cap: 75, fee: 500, note: 'Learn Journeyman Cooking at skill 50 or higher to advance past 75.' },
      {
        cap: 150,
        note: 'Read the Expert Cookbook at skill 125 or higher to advance past 150. Wulan in Desolace and Shandrina in Ashenvale sell it.',
        items: [{ id: 16072, name: 'Expert Cookbook', quantity: 1, vendorBuy: 10_000 }],
      },
      {
        cap: 225,
        note: 'At level 35 and Cooking 225, bring 12 Giant Eggs, 10 Zesty Clam Meat and 20 Alterac Swiss to Dirge Quikcleave in Gadgetzan for Clamlette Surprise.',
        items: [
          { id: 12207, name: 'Giant Egg', quantity: 12 },
          { id: 7974, name: 'Zesty Clam Meat', quantity: 10 },
          { id: 8932, name: 'Alterac Swiss', quantity: 20, vendorBuy: 800 },
        ],
      },
    ],
    steps: [
      { id: 7751, to: 50, yellow: 45, gray: 85, unlock: brilliantSmallfish },
      { id: 7753, to: 100, yellow: 90, gray: 130, unlock: longjawMudSnapper },
      { id: 7755, to: 150, yellow: 140, gray: 180, unlock: bristleWhiskerCatfish },
      { id: 6500, to: 175, yellow: 165, gray: 205, fee: 300 },
      { id: 20916, to: 225, yellow: 215, gray: 255, unlock: mithrilHeadTrout },
      { id: 18241, to: 300, yellow: 265, gray: 305, unlock: filetOfRedgill },
    ],
  },
};

const runeclothHeadband = auctionRecipe(14498, 'Pattern: Runecloth Headband', 'pattern-runecloth-headband');
const curedLightHide = { id: 3816, to: 40, yellow: 50, gray: 70, fee: 50, prep: true };
const darkLeatherBelt = { id: 3766, to: 125, yellow: 125, gray: 150, fee: 400 };
const finishWithBracers = [
  { to: 275 },
  { id: 1255019, to: 300, yellow: 295, gray: 315, unlock: blueSuedeBracers },
];
const nightfinSoupStep = { id: 18243, to: 300, yellow: 290, gray: 330, unlock: nightfinSoup };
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
  engineering: {
    budget: {
      note: 'The shopping list compares buying and crafting parts. This route uses the Thorium Shells schematic from the auction house. Training estimates use base prices.',
      changes: {
        3929: [
          { to: 93 },
          { id: 3931, to: 97, yellow: 90, gray: 105, fee: 250 },
        ],
        3942: [
          { id: 3945, to: 135, yellow: 125, gray: 145, fee: 500, prep: true },
          { to: 145 },
        ],
        3953: [
          { to: 160 },
          { id: 3955, to: 175, yellow: 175, gray: 200, fee: 750 },
        ],
        19795: [{ id: 19800, to: 300, yellow: 305, gray: 325, unlock: thoriumShells }],
      },
    },
    fastest: {
      buyIntermediates: true,
      note: 'Buy any extra parts to cut preparation time. Buy the bind-on-pickup Thorium Tube schematic on your engineer. Training estimates use base prices.',
      changes: {
        3929: [
          { to: 85 },
          { id: 3931, to: 90, yellow: 90, gray: 105, fee: 250 },
        ],
        3938: [
          { to: 110 },
          { id: 3978, to: 135, yellow: 135, gray: 160, fee: 475 },
        ],
        3953: [
          { to: 155 },
          { id: 3955, to: 175, yellow: 175, gray: 200, fee: 750 },
        ],
        12585: [{ id: 3962, to: 195, yellow: 175, gray: 215, fee: 1_000 }],
        12591: [
          { to: 205 },
          { id: 12595, to: 225, yellow: 225, gray: 245, fee: 1_600 },
        ],
        19788: [{ id: 12621, to: 260, yellow: 245, gray: 285, fee: 2_800 }],
        19791: [{ to: 280 }],
        19795: [
          { to: 285 },
          { id: 19800, to: 300, yellow: 305, gray: 325, unlock: thoriumShells },
        ],
      },
    },
  },
  alchemy: {
    budget: {
      note: 'Save the Fire Oil and Stonescale Oil you make while leveling. The shopping list compares buying any extra oil with crafting it from fish and vials.',
      changes: {
        7183: [
          { id: 1245246, to: 10, yellow: 10, gray: 15 },
          { to: 55 },
          { id: 2331, to: 70, yellow: 65, gray: 105, fee: 100 },
        ],
        3171: [
          { to: 120 },
          { id: 3173, to: 130, yellow: 145, gray: 185, fee: 1_500 },
        ],
        11465: [
          { to: 250 },
          { id: 17551, to: 257, yellow: 250, gray: 260, fee: 15_000, prep: true },
          { id: 11467, to: 265, yellow: 255, gray: 295, fee: 12_000 },
        ],
      },
    },
    fastest: {
      buyIntermediates: true,
      note: 'Switch recipes earlier for more reliable skill-ups. Buy Stonescale Oil and pick up the Greater Arcane Protection Potion recipe before the final step.',
      changes: {
        7183: [{ to: 55 }],
        2334: [
          { to: 60 },
          { id: 6617, to: 90, yellow: 90, gray: 130, unlock: ragePotion },
        ],
        3171: [
          { to: 120 },
          { id: 3173, to: 145, yellow: 145, gray: 185, fee: 1_500 },
        ],
        7837: [{ id: 3177, to: 160, yellow: 155, gray: 195, fee: 2_000 }],
        7845: [{ id: 3452, to: 185, yellow: 180, gray: 220, fee: 5_000 }],
        3452: [{ id: 11449, to: 205, yellow: 205, gray: 245, fee: 6_500 }],
        7259: [
          { to: 210 },
          { id: 11448, to: 235, yellow: 220, gray: 260, fee: 9_000 },
        ],
        11465: [
          { to: 250 },
          { id: 11467, to: 265, yellow: 255, gray: 295, fee: 12_000 },
        ],
        17554: [
          { to: 290 },
          { id: 17577, to: 300, yellow: 305, gray: 345, unlock: greaterArcaneProtection },
        ],
      },
    },
  },
  enchanting: {
    budget: {
      note: 'Keep your rods. The list compares buying extra Motes of Magic with making them from Strange Dust. Buy both oil formulas from Kania and the Greater Stamina shield formula on your enchanter.',
      changes: {
        7418: [
          { id: 1245320, to: 3, yellow: 10, gray: 15, prep: true },
          { to: 21 },
        ],
        7420: [{ to: 85 }],
        14807: [
          { id: 7457, to: 100, yellow: 100, gray: 140, fee: 250 },
          { id: 7771, to: 110, yellow: 110, gray: 150, fee: 200 },
          { to: 129 },
        ],
        7795: [{ to: 130 }],
        7863: [{ id: 13501, to: 160, yellow: 155, gray: 195, fee: 1_500 }],
        13637: [{ to: 185 }],
        13661: [{ to: 205 }],
        13702: [{ to: 206 }],
        13815: [
          { id: 13746, to: 225, yellow: 225, gray: 265, fee: 4_200 },
          { to: 250 },
        ],
        25127: [{ to: 270 }],
        20017: [
          { to: 275 },
          { id: 25128, to: 295, yellow: 285, gray: 305, unlock: wizardOil },
          { to: 300 },
        ],
      },
    },
    fastest: {
      buyIntermediates: true,
      note: 'Keep your rods and switch enchants early for reliable skill gains. Buy the Greater Stamina shield formula on your enchanter and the Major Stamina chest formula from Qia.',
      changes: {
        14807: [
          { to: 110 },
          { id: 7793, to: 125, yellow: 130, gray: 170, unlock: lesserIntellect },
        ],
        7863: [
          { to: 150 },
          { id: 25125, to: 160, yellow: 160, gray: 180, unlock: minorManaOil },
        ],
        13637: [{ to: 180 }],
        13661: [
          { to: 200 },
          { id: 25126, to: 210, yellow: 210, gray: 230, unlock: lesserWizardOil },
        ],
        13815: [
          { to: 230 },
          { id: 13917, to: 250, yellow: 250, gray: 290, fee: 5_400 },
        ],
        25127: [{ id: 13948, to: 265, yellow: 270, gray: 310, fee: 6_500 }],
        20017: [
          { to: 285 },
          { id: 20026, to: 300, yellow: 295, gray: 335, unlock: majorStamina },
        ],
      },
    },
  },
  leatherworking: {
    budget: {
      note: 'Keep the leather, cured hides and Fine Leather Belts you make. The list compares buying and crafting any extras. Buy the gauntlet and headband patterns on your leatherworker.',
      changes: {
        2152: [
          { id: 2881, to: 30, yellow: 20, gray: 40, prep: true },
          curedLightHide,
        ],
        3756: [
          { to: 70 },
          { id: 3759, to: 80, yellow: 80, gray: 110, fee: 200 },
        ],
        7135: [
          { id: 3817, to: 95, yellow: 90, gray: 105, fee: 200, prep: true },
          { id: 3763, to: 105, yellow: 85, gray: 115, fee: 300, prep: true },
          darkLeatherBelt,
        ],
        3764: [
          { id: 20649, to: 130, yellow: 125, gray: 135, fee: 1_000, prep: true },
          { id: 3818, to: 143, yellow: 135, gray: 145, fee: 500, prep: true },
          { to: 150 },
        ],
        7151: [
          { to: 165 },
          { id: 7156, to: 175, yellow: 185, gray: 205, fee: 2_400 },
          { id: 10487, to: 195, yellow: 195, gray: 215, fee: 2_000 },
        ],
        19082: finishWithBracers,
      },
    },
    fastest: {
      buyIntermediates: true,
      note: 'Save the cured hides and Fine Leather Belts you make. Buy extra hides and the Tooled Leather Boots and Blue Suede Bracers patterns. The gauntlet and headband patterns bind on pickup.',
      changes: {
        2152: [{ to: 30 }, curedLightHide],
        3756: [
          { to: 60 },
          { id: 3759, to: 70, yellow: 80, gray: 110, fee: 200 },
          { id: 3763, to: 80, yellow: 85, gray: 115, fee: 300, prep: true },
          { id: 3817, to: 90, yellow: 90, gray: 105, fee: 200, prep: true },
        ],
        7135: [{ to: 115 }, darkLeatherBelt],
        3764: [
          { id: 3818, to: 135, yellow: 135, gray: 145, fee: 500, prep: true },
          { id: 7147, to: 150, yellow: 155, gray: 175, fee: 1_000 },
        ],
        7151: [
          { to: 165 },
          { id: 7156, to: 185, yellow: 185, gray: 205, fee: 2_400 },
        ],
        10507: [{ id: 10518, to: 205, yellow: 205, gray: 225, fee: 3_500 }],
        10548: [
          { to: 225 },
          { id: 10558, to: 235, yellow: 230, gray: 250, fee: 4_500 },
        ],
        19049: [
          { to: 240 },
          { id: 1255042, to: 265, yellow: 260, gray: 280, unlock: tooledLeatherBoots },
        ],
        19082: finishWithBracers,
      },
    },
  },
  cooking: {
    budget: {
      note: 'Use a cooking fire. Buy the bound Roast Raptor recipe on your cook. Gikkix in Tanaris sells the final two recipes.',
      changes: {
        7751: [{ id: 7752, to: 50, yellow: 45, gray: 85, unlock: slitherskinMackerel }],
        7753: [{ id: 7827, to: 100, yellow: 90, gray: 130, unlock: rainbowFinAlbacore }],
        20916: [{ id: 15855, to: 225, yellow: 215, gray: 255, unlock: roastRaptor }],
        18241: [
          { id: 18238, to: 285, yellow: 265, gray: 305, unlock: spottedYellowtail },
          nightfinSoupStep,
        ],
      },
    },
    fastest: {
      note: 'Use a cooking fire. Switch recipes earlier for reliable skill gains. Buy both Spotted Yellowtail and Nightfin Soup from Gikkix in Tanaris.',
      changes: {
        7751: [
          { id: 2538, to: 45, yellow: 45, gray: 85 },
          { id: 2539, to: 50, yellow: 50, gray: 90, fee: 50 },
        ],
        7753: [
          { id: 6499, to: 90, yellow: 90, gray: 130, fee: 100 },
          { id: 2546, to: 100, yellow: 120, gray: 160, fee: 150 },
        ],
        7755: [{ to: 140 }],
        20916: [
          { to: 215 },
          { id: 21175, to: 225, yellow: 240, gray: 280, fee: 4_000 },
        ],
        18241: [
          { id: 18238, to: 265, yellow: 265, gray: 305, unlock: spottedYellowtail },
          nightfinSoupStep,
        ],
      },
    },
  },
};

export function getLevelingRoutes(profession) {
  const { steps, note, tools, ranks } = LEVELING_PATHS[profession];
  return [
    { key: 'simple', name: 'Fewer recipes', steps, note, tools, ranks },
    ...Object.entries(alternatives[profession]).map(([key, { changes, buyIntermediates, optionalPrep, note: routeNote }]) => ({
      key,
      name: key === 'budget' ? 'Budget' : 'Fastest',
      note: routeNote ?? note,
      tools,
      ranks,
      buyIntermediates,
      optionalPrep,
      steps: steps.flatMap(step => changes[step.id]?.map(change => change.id ? change : { ...step, ...change }) ?? step),
    })),
  ];
}
