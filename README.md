# Sprit

Austrian fuel prices (E-Control Spritpreisrechner) as a small static web app. No build step.

- **Favorites**: favorite areas (cheapest station near each) and favorite stations, with the cheapest of all highlighted.
- **Locations**: search a place or postcode (pick the country), or "Check current area", to list the cheapest open stations around you, and marks the nearest.
- **Trip**: enter from, to, your tank, consumption and how much fuel you have. It routes the trip, looks up stations along it, measures the real detour to each (route via the station), and ranks them by true price per litre: pump price plus the cost of the detour (extra fuel and, if you set it, your time) spread over the litres you buy. Stations you could not reach before your reserve are left out of the ranking and shown in grey.
- **More**: fuel type (Super 95 or Diesel), price service address, backup and restore of favorites.

Favorites and settings are stored in your browser (localStorage). Use Backup in More to move them.

## Run locally

    python3 -m http.server 8000

Open http://localhost:8000 (it uses ES modules, so opening index.html straight from disk does not work).

## Put it on GitHub Pages

1. Create a repository (for example `sprit`) and add these files: index.html, style.css, app.js, api.js, core.js.
2. Settings > Pages > Deploy from branch > main, folder / (root).
3. Open https://YOURNAME.github.io/sprit/ on your phone and use Add to Home Screen.

## If prices do not load

Open More > Test connection. If the browser blocks the E-Control address (a CORS error shows as "could not connect"), deploy `worker.js` as a Cloudflare Worker and paste its address into "Price service address".

## Tests

    node test/core.test.mjs

## How the stop is chosen

For each station: arrival fuel = fuel now minus the distance to the station times consumption. Reachable means arrival fuel is at least your reserve. Litres bought = tank (or just enough to arrive with the reserve) minus arrival fuel. True price = pump price + (detour km x consumption x price + detour minutes x time value) / litres bought. The lowest true price wins. Detours are measured with a route through the station; if that lookup fails the app falls back to a straight-line estimate and marks it with ~.

## Version 2 (redesign)

- Austria tab is the home screen: a price pylon with the cheapest station in the country, cheapest by Bundesland, top 20, "open 24 h" filter, and the noon price-rise rule.
- Station rows open to show hours (with Austrian public holidays), payment, phone, website, directions (Apple Maps, Google Maps or Waze) and share.
- Saved places keep a daily price history with a trend and a target price.
- Trip has a second mode: "Worth the detour?"
- One Super 95 / Diesel switch in the header applies everywhere.
