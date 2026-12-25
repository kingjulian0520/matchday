# Matchday

Scores, lineups, standings, head to head and predictions for soccer, basketball, NFL, tennis, MMA and boxing, plus phone alerts and a play-money pick-the-winner game with parlays and friend groups (Julian Bucks: 50 a week that carry over, no cash value, nothing to buy or win).

- `public/` is the website. No build step.
- `src/worker.js` runs once a minute: hour-before alerts, NFL and NBA quarter alerts, pick results.
- `src/scores.js` reads NFL and NBA scores from BALLDONTLIE and works out win chances.
- `src/play.js` holds accounts, picks and groups.
- `src/rules.js` decides what deserves an alert. `npm test` checks the rules.

## Put it online (Cloudflare, free plan)
Workers & Pages > Create > Import a repository > choose this one > Deploy. Keep the name `matchday`. Storage and the once-a-minute timer are set up from `wrangler.jsonc`.

Picks and quarter alerts need a free key from [balldontlie.io](https://www.balldontlie.io): Settings > Variables and Secrets > add a **Secret** named `BDL_KEY`. Never put the key in this repository.

On iPhone, open the site in Safari, Share > Add to Home Screen, open it from the icon, then Alerts > Turn on alerts.

## Data
ESPN public web feeds, read by the visitor's browser (unofficial), [BALLDONTLIE](https://www.balldontlie.io) on the server, [Boxerbook](https://boxerbook.com), [Open-Meteo](https://open-meteo.com), [TheSportsDB](https://www.thesportsdb.com). Not affiliated with any of them. Check each provider's terms before any commercial use.
