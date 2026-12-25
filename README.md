# Matchday

Scores, lineups, standings, head to head and predictions for soccer, basketball, NFL, tennis, MMA and boxing, plus phone alerts when a quarter, half, set or fight ends.

- `public/` is the website. No build step.
- `src/worker.js` is the alert service. Once a minute it checks only the leagues someone asked for, and it sleeps when nothing is on.
- `src/rules.js` decides what deserves an alert. `npm test` checks it.

## Put it online (Cloudflare, free plan)
Workers & Pages > Create > Import a repository > choose this one > Deploy. Keep the name `matchday`. Storage and the once-a-minute timer are set up from `wrangler.jsonc`.

On iPhone, open the site in Safari, Share > Add to Home Screen, open it from the icon, then Alerts > Turn on alerts.

## Data
ESPN public web feeds (unofficial; they sometimes refuse cloud servers, and then the Alerts page says "Paused"), [Boxerbook](https://boxerbook.com), [Open-Meteo](https://open-meteo.com), [TheSportsDB](https://www.thesportsdb.com). Not affiliated with any of them. Check each provider's terms before any commercial use.
