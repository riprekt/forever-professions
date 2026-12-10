# The Craft Ledger

Run `node serve.mjs` and open [the local ledger](http://127.0.0.1:4177/). The application files are in `dist`. It requires no build, dependencies, or API key.

The GitHub Pages workflow publishes `dist` on every push to `main`. Set **Settings → Pages → Source** to **GitHub Actions** once. To redeploy manually, run **Deploy The Craft Ledger** from the **Actions** tab.

To announce successful deployments in Discord, create a webhook in the destination text channel and copy its URL. Save the URL as the `DISCORD_DEPLOY_WEBHOOK_URL` repository secret. Each successful deployment posts links to the live site and its GitHub Actions run. [Discord webhook setup](https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks) · [Repository Actions secrets](https://github.com/riprekt/forever-professions/settings/secrets/actions)

Choose **Tailoring**, **Blacksmithing**, **Engineering**, or **Alchemy** in the top navigation. The catalogs come from the WoW: Forever game client. Use **Include legacy recipes** to see Season of Discovery entries still present in the client. The build identifier is shown below the ledger.

Open **Leveling path** to compare three routes. **Fewer recipes** keeps the recipe list short, **Budget** compares buying and crafting intermediates after using items made along the route, and **Fastest** prioritizes fewer crafts, including preparation. The Budget shopping list and total reflect those sourcing choices and any extra trainer fee. The cards compare totals for the applied skill range using the selected pricing settings and highlight the lowest fully priced route when at least two routes have complete quotes.

Enter **Current skill** and **Target skill**, then choose **Update range** to recalculate the steps, shopping list, and cost for that range. The ledger saves the range per profession in this browser. The estimate starts with an empty inventory and includes recipes used in the selected range, plus rank fees for skill caps you’ll cross. Choose **Reset to 1–300** for the full route.

Select an individual step to see its ingredients and costs. For craftable intermediates, compare buying them with making them in whole batches and expand the recipe for its ingredients. The shopping list’s **Show** button returns to the applied range. The Tailoring route credits bolts made within that range. **Fastest** buys the remaining bolts to cut preparation time. Craft counts on yellow and green recipes are estimates. Stop each step when you reach its target skill.

Recipe and material icons use the matching client build’s [Item](https://wago.tools/db2/Item?build=1.60.1.71346), [ItemModifiedAppearance](https://wago.tools/db2/ItemModifiedAppearance?build=1.60.1.71346), and [ItemAppearance](https://wago.tools/db2/ItemAppearance?build=1.60.1.71346) tables. Icy Veins hosts the in-game artwork.

The calculator multiplies the quoted sale price by the recipe yield, then deducts the house cut and materials cost. **5-day market value** averages the available daily market prices for today and the previous four days in UTC. The current lowest buyout is used when historical data is unavailable. Verified vendor costs are used when they are cheaper or provide the only quote. Each result estimates one craft sold as a single auction and excludes listing deposits. [Data by Umbral Market](https://umbralmarket.com/forever).

Each ledger row shows material cost and estimated net profit for **Buy** and **Craft**. Buy prices each direct material as a purchase. Craft makes every intermediate with a known recipe from the selected profession in whole batches and purchases the remaining materials. Open a recipe to see its reagents and any required station, tools, or cooldown. The estimates assume the required recipes and cooldowns are available. Surplus items carry no resale credit. **Est. sold/day** shows Forever AH’s estimated daily sales, which can include cancelled listings.

The ledger sorts by **Opportunity** by default. The score multiplies the better positive net profit in gold by `volume / (volume + 10)`, where volume is estimated sales per day. Ten estimated sales per day give half weight, with diminishing returns as volume rises. Choose **Positive opportunity** to show only scored recipes with profit and observed volume.

**Advanced filters** supports profession skill and material cost ranges plus minimum net profit per craft and estimated sales per day. Cost and profit are entered in gold. **Either method** matches a recipe when Buy or Craft meets all active cost and profit bounds for that method.

The app loads one set of EU Normal Horde prices for all professions, including their recipe ledgers and leveling paths. It shows saved prices while it refreshes and updates the current view as each batch arrives. Switching professions keeps the prices and any refresh in progress. A visible tab checks for updates about every 15 minutes and tries again sooner after a failed check. **Refresh** starts a new check immediately. [Forever AH](https://forever-ah.com/api/) publishes a new Blizzard auction snapshot roughly once an hour. Recipes with missing prices or bound output remain browsable. The default 5% auction cut is based on [observed faction auction sales](https://wowfah.com/reports/wow-forever-auction-house-fees-measured).
