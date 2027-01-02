# Matchday

Scores, lineups, standings, head to head and predictions for soccer, basketball, football, tennis, MMA and boxing, plus phone alerts and a play-money pick-the-winner game with parlays and friend groups (Jozzy Bucks: 50 a week that carry over, no cash value, nothing to buy or win). Live at [matchdaystat.org](https://matchdaystat.org).

- `site/` is the website's source: `app.js` (everything the page does), `head.html` (layout and styles), `sw.js` (offline copy and alerts), `leagues.json` (soccer leagues).
- `site/motion.js` is all movement (plates hanging and dropping, the sliding tab bar, the torn bet ticket), built on [GSAP](https://gsap.com). `site/coin.js` is the 3D Jozzy Buck on the profile, made with [three.js](https://threejs.org) and loaded only there. `site/scroll.js` is smooth wheel scrolling on computers with [Lenis](https://lenis.dev). Both load after the first scores, and the site works without them.
- `public/` is what gets served. `index.html`, `app.<hash>.js`, `motion.<hash>.js`, `scroll.<hash>.js`, `coin.<hash>.js`, `sw.js` and `_headers` are made by the build, so edit `site/` instead.
- `src/worker.js` runs once a minute: hour-before alerts, NFL and NBA quarter alerts, bet results.
- `src/scores.js` reads NFL and NBA scores from BALLDONTLIE and works out win chances.
- `src/more.js` reads boxing (Boxerbook, no key), soccer (football-data.org) and tennis and MMA (OddsPapi) for the betting game.
- `src/play.js` holds accounts, bets and groups.
- `src/plus.js` is Matchday Plus, the optional subscription. It does nothing until a Stripe key is added.
- `src/rules.js` decides what deserves an alert.
- `tools/tendencies.py` rebuilds `public/tend.json` and `public/roles.json` from nflverse. GitHub runs it on a schedule.

## The look
The site is a hand-hung stadium scoreboard: a painted green board, games slotted in as plates, scores on number plates, yellow for anything live, and bets as paper tickets. Colors are at the top of the styles in `site/head.html`. A theme only changes the paint: add one with a `[data-theme=name]` line there and its name in `THEMES` in `site/app.js`. Team themes are worked out from that team's two colors (`teamPaint`). The choice is saved on the phone and, when signed in, on the account. Headlines use [Big Shoulders](https://github.com/xotypeco/big_shoulders), drawn for Chicago (SIL Open Font License, `site/board-font-LICENSE.txt`); text uses Geist. The split-flap and tear-off ideas were studied in [React Bits](https://github.com/DavidHDev/react-bits); the code here is our own.

## Change the website
1. `npm install` once.
2. Edit the files in `site/`.
3. `npm run build`, then `npm test`.
4. Commit `site/` and `public/` together and push to `main`. Cloudflare publishes it in about a minute.

## Put it online (Cloudflare, free plan)
Workers & Pages > Create > Import a repository > choose this one > Deploy. Keep the name `matchday`. Storage and the once-a-minute timer are set up from `wrangler.jsonc`.

Betting and quarter alerts need a free key from [balldontlie.io](https://www.balldontlie.io): Settings > Variables and Secrets > add a **Secret** named `BDL_KEY`. Soccer betting needs a free [football-data.org](https://www.football-data.org) key in `FD_KEY`, and tennis and MMA a free [OddsPapi](https://oddspapi.io) key in `OP_KEY`. Never put keys in this repository.

On iPhone, open the site in Safari, Share > Add to Home Screen, open it from the icon, then the bell > Turn on alerts.

## Matchday Plus (off until you turn it on)
Before charging anyone, read **Data** below: most free feeds do not allow a paid site.

1. Make a [Stripe](https://stripe.com) account. Under 18, a parent or guardian has to be its owner.
2. Copy the **test** secret key (`sk_test_...`). In Cloudflare: matchday > Settings > Variables and Secrets > add a **Secret** named `STRIPE_KEY`.
3. Wait a minute. The product, both prices, the billing page and the webhook are made for you. Open `/#plus` and pay with card `4242 4242 4242 4242`. Visitors see no change in test mode.
4. To go live, add `SUPPORT_EMAIL`, then replace `STRIPE_KEY` with the live key (`sk_live_...`). From that minute, Plus features lock for everyone who has not subscribed.
5. To turn it off, delete `STRIPE_KEY`. Everything is free again. Deleting the key does not cancel existing subscriptions: cancel those in Stripe first.

Prices are `PLUS_MONTH` and `PLUS_YEAR` in `wrangler.jsonc`. `PLUS_FREE` gives Plus to accounts for free (names, separated by commas). `/api/status` shows whether it is running. The lock is in the page, so it is a courtesy lock: `tend.json` and `roles.json` are public files.

## Data
ESPN public web feeds, read by the visitor's browser (unofficial), [nflverse](https://github.com/nflverse), [BALLDONTLIE](https://www.balldontlie.io), [football-data.org](https://www.football-data.org), [OddsPapi](https://oddspapi.io), [Boxerbook](https://boxerbook.com), [National Weather Service](https://www.weather.gov), [Open-Meteo](https://open-meteo.com) (games abroad, only while nothing is for sale), [TheSportsDB](https://www.thesportsdb.com). Not affiliated with any of them. Their free plans and public feeds are for personal use: check every provider's terms, or switch to a licensed one, before taking money.
