# The Craft Ledger

Run `node serve.mjs` and open [the local preview](http://127.0.0.1:4177/). The deployable static site is in `dist`. It requires no build, dependencies, or API key.

The recipe catalog comes from the WoW: Forever game client. Use **Include legacy recipes** to see Season of Discovery entries still present in the client. The build identifier is shown below the ledger.

The calculator multiplies the quoted sale price by the recipe yield, then deducts the house cut and materials cost. Market value uses Forever AH’s historical estimate with lowest buyout as a fallback. Verified vendor costs are used when they are cheaper or provide the only quote. Each result estimates one craft sold as a single auction and excludes listing deposits.

Each ledger row shows material cost and estimated net profit for both sourcing methods. **Buy all** prices each material as a purchase. **Buy or craft** checks observed Tailoring recipes for intermediate materials and compares the cost of making whole batches with the cost of buying. Open a recipe to see the plan’s reagents, stations, and cooldowns. The estimates assume the required recipes and cooldowns are available. Surplus items carry no resale credit.

The app fetches EU Normal Horde prices in batches and stores recent snapshots locally. Recipes with missing prices or bound output remain browsable. Current prices are provided by [Forever AH](https://forever-ah.com/api/) and Blizzard’s Battle.net API. The default 5% auction cut is based on [observed faction auction sales](https://wowfah.com/reports/wow-forever-auction-house-fees-measured).
