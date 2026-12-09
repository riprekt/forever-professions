# The Craft Ledger

Run `node serve.mjs` and open [the local ledger](http://127.0.0.1:4177/). The application files are in `dist`. It requires no build, dependencies, or API key.

The GitHub Pages workflow publishes `dist` on every push to `main`. Set **Settings → Pages → Source** to **GitHub Actions** once. To redeploy manually, run **Deploy The Craft Ledger** from the **Actions** tab.

Choose **Tailoring** or **Blacksmithing** in the top navigation. Both catalogs come from the WoW: Forever game client. Use **Include legacy recipes** to see Season of Discovery entries still present in the client. The build identifier is shown below the ledger.

Recipe and material icons use the matching client build’s [Item](https://wago.tools/db2/Item?build=1.60.1.71346), [ItemModifiedAppearance](https://wago.tools/db2/ItemModifiedAppearance?build=1.60.1.71346), and [ItemAppearance](https://wago.tools/db2/ItemAppearance?build=1.60.1.71346) tables. Icy Veins hosts the in-game artwork.

The calculator multiplies the quoted sale price by the recipe yield, then deducts the house cut and materials cost. Market value uses Forever AH’s historical estimate with lowest buyout as a fallback. Verified vendor costs are used when they are cheaper or provide the only quote. Each result estimates one craft sold as a single auction and excludes listing deposits.

Each ledger row shows material cost and estimated net profit for **Buy** and **Craft**. Buy prices each direct material as a purchase. Craft makes every intermediate with a known recipe from the selected profession in whole batches and purchases the remaining materials. Open a recipe to see the reagents, stations, and cooldowns. The estimates assume the required recipes and cooldowns are available. Surplus items carry no resale credit. **Est. sold/day** shows Forever AH’s estimated daily sales, which can include cancelled listings.

The ledger sorts by **Opportunity** by default. The score multiplies the better positive net profit in gold by `volume / (volume + 10)`, where volume is estimated sales per day. Ten estimated sales per day give half weight, with diminishing returns as volume rises. Choose **Positive opportunity** to show only scored recipes with profit and observed volume.

**Advanced filters** supports profession skill and material cost ranges plus minimum net profit per craft and estimated sales per day. Cost and profit are entered in gold. **Either method** matches a recipe when Buy or Craft meets all active cost and profit bounds for that method.

The app shows saved EU Normal Horde prices while it refreshes, then updates the ledger as each batch arrives. It reuses complete browser snapshots for 15 minutes. **Refresh** starts a new fetch immediately. Recipes with missing prices or bound output remain browsable. Current prices are provided by [Forever AH](https://forever-ah.com/api/) and Blizzard’s Battle.net API. The default 5% auction cut is based on [observed faction auction sales](https://wowfah.com/reports/wow-forever-auction-house-fees-measured).
