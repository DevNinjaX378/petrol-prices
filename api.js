// Network layer: E-Control prices, Open-Meteo geocoding, OSRM routing. Pass a fetch to test it offline.
import { parseStations, mergeStations } from "./core.js";

export function makeApi(getSettings, doFetch = (...a) => fetch(...a)) {
  const cache = new Map(), TTL = 5 * 60 * 1000;
  const get = async (url, what) => {
    let r;
    try { r = await doFetch(url); } catch (e) { throw new Error(what + ": could not connect (offline, or the browser blocked it). If this keeps happening for prices, set a proxy under More."); }
    if (!r.ok) throw new Error(what + " answered " + r.status);
    return r.json();
  };
  const enc = encodeURIComponent;
  return {
    async stationsAround(lat, lon) {
      const { ecBase, fuel } = getSettings(), key = fuel + lat.toFixed(3) + lon.toFixed(3), hit = cache.get(key);
      if (hit && Date.now() - hit.at < TTL) return hit.list;
      const json = await get(`${ecBase}/search/gas-stations/by-address?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&fuelType=${fuel}&includeClosed=false`, "Price service");
      const list = parseStations(json, fuel); cache.set(key, { at: Date.now(), list }); return list;
    },
    // Cheapest stations in all of Austria. E-Control answers each region query with only its 10 cheapest,
    // so ask every Bundesland, then dig into the districts of any state that fills more than its share of the top list.
    async cheapestAustria(fuel, top = 20) {
      const { ecBase } = getSettings(), key = "AT" + fuel + top, hit = cache.get(key);
      if (hit && Date.now() - hit.at < TTL) return hit.list;
      const region = async (code, type) => parseStations(await get(`${ecBase}/search/gas-stations/by-region?code=${code}&type=${type}&fuelType=${fuel}&includeClosed=false`, "Price service"), fuel);
      const states = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9].map(c => region(c, "BL").then(l => ({ c, l }))));
      let all = mergeStations(states.map(s => s.l));
      const cut = () => [...all].sort((a, b) => a.price - b.price)[top - 1]?.price ?? Infinity;
      const full = states.filter(s => s.l.length >= 10 && Math.max(...s.l.map(x => x.price)) <= cut());
      if (full.length) {
        const regions = await get(`${ecBase}/regions`, "Price service");
        const subs = full.flatMap(s => (regions.find(r => r.code === s.c)?.subRegions || []).map(r => r.code));
        for (let i = 0; i < subs.length; i += 6) all = mergeStations([all, ...(await Promise.all(subs.slice(i, i + 6).map(c => region(c, "PB"))))]);
      }
      const list = all.sort((a, b) => a.price - b.price || a.name.localeCompare(b.name)).slice(0, top);
      cache.set(key, { at: Date.now(), list }); return list;
    },
    async geocode(name) {
      const base = `https://geocoding-api.open-meteo.com/v1/search?name=${enc(name)}&count=6&language=en&format=json`;
      let j = await get(base + "&countryCode=AT", "Place search");
      if (!j.results?.length) j = await get(base, "Place search");
      return (j.results || []).map(r => ({ name: r.name, label: [r.name, r.admin1, r.country_code && r.country_code !== "AT" ? r.country : ""].filter(Boolean).join(", "), lat: r.latitude, lon: r.longitude }));
    },
    async route(from, to) {
      const j = await get(`https://router.project-osrm.org/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson`, "Routing");
      const r = j.routes?.[0]; if (!r) throw new Error("No driving route found between those places.");
      return { coords: r.geometry.coordinates, km: r.distance / 1000, min: r.duration / 60 };
    },
    // The same trip with a stop at the station: exact distance to it and from it to the destination.
    async via(from, st, to, direct) {
      const j = await get(`https://router.project-osrm.org/route/v1/driving/${from.lon},${from.lat};${st.lon},${st.lat};${to.lon},${to.lat}?overview=false`, "Routing");
      const r = j.routes?.[0]; if (!r || r.legs?.length < 2) throw new Error("no via route");
      const toKm = r.legs[0].distance / 1000, afterKm = r.legs[1].distance / 1000;
      return { toKm, afterKm, extraKm: Math.max(0, toKm + afterKm - direct.km), extraMin: Math.max(0, r.duration / 60 - direct.min) };
    },
  };
}
