// Network layer: E-Control prices, Open-Meteo geocoding, OSRM routing. Pass a fetch to test it offline.
import { parseStations, mergeStations } from "./core.js?v=2.4";

export const STATES = { 1: "Burgenland", 2: "Kärnten", 3: "Niederösterreich", 4: "Oberösterreich", 5: "Salzburg", 6: "Steiermark", 7: "Tirol", 8: "Vorarlberg", 9: "Wien" };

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
    clear() { cache.clear(); },
    async stationsAround(lat, lon, closed = false) {
      const { ecBase, fuel } = getSettings(), key = (closed ? "c" : "") + fuel + lat.toFixed(3) + lon.toFixed(3), hit = cache.get(key);
      if (hit && Date.now() - hit.at < TTL) return hit.list;
      const json = await get(`${ecBase}/search/gas-stations/by-address?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&fuelType=${fuel}&includeClosed=${closed}`, "Price service");
      const list = parseStations(json, fuel, closed); cache.set(key, { at: Date.now(), list }); return list;
    },
    // Stations within r km. One E-Control query only returns the stations nearest its point, so wide searches ask around a ring of points and merge.
    async stationsWithin(lat, lon, r, closed = false) {
      const pts = [[lat, lon]], kx = 111.32 * Math.cos(lat * Math.PI / 180);
      const ring = (d, n) => { for (let i = 0; i < n; i++) { const t = 2 * Math.PI * i / n; pts.push([lat + d * Math.cos(t) / 110.574, lon + d * Math.sin(t) / kx]); } };
      if (r > 6) ring(r * 0.55, 6);
      if (r > 20) ring(r * 0.95, 10);
      const res = await Promise.allSettled(pts.map(p => this.stationsAround(p[0], p[1], closed)));
      const ok = res.filter(x => x.status === "fulfilled").map(x => x.value);
      if (!ok.length) throw res[0].reason;
      return mergeStations(ok);
    },
    // Cheapest stations in all of Austria, and the cheapest of each Bundesland. E-Control answers each region query
    // with only its 10 cheapest, so ask every Bundesland, then dig into the districts of any state that fills more than its share of the top list.
    async austriaBoard(fuel, top = 20) {
      const { ecBase } = getSettings(), key = "ATB" + fuel + top, hit = cache.get(key);
      if (hit && Date.now() - hit.at < TTL) return hit.v;
      const region = async (code, type) => parseStations(await get(`${ecBase}/search/gas-stations/by-region?code=${code}&type=${type}&fuelType=${fuel}&includeClosed=false`, "Price service"), fuel);
      const states = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9].map(c => region(c, "BL").then(l => ({ code: c, name: STATES[c], list: l.sort((a, b) => a.price - b.price) }))));
      let all = mergeStations(states.map(s => s.list));
      const cut = () => [...all].sort((a, b) => a.price - b.price)[top - 1]?.price ?? Infinity;
      const full = states.filter(s => s.list.length >= 10 && Math.max(...s.list.map(x => x.price)) <= cut());
      if (full.length) {
        const regions = await get(`${ecBase}/regions`, "Price service");
        const subs = full.flatMap(s => (regions.find(r => r.code === s.code)?.subRegions || []).map(r => r.code));
        for (let i = 0; i < subs.length; i += 6) all = mergeStations([all, ...(await Promise.all(subs.slice(i, i + 6).map(c => region(c, "PB"))))]);
      }
      const v = { top: all.sort((a, b) => a.price - b.price || a.name.localeCompare(b.name)).slice(0, top), states: states.filter(s => s.list.length), at: Date.now() };
      cache.set(key, { at: Date.now(), v }); return v;
    },
    async cheapestAustria(fuel, top = 20) { return (await this.austriaBoard(fuel, top)).top; },
    // country: "AT", "DE" ... limits the search to that country; "" searches everywhere; undefined means Austria.
    // Postcodes go to Zippopotam (Open-Meteo does not know them); everything else to Open-Meteo.
    async geocode(name, country) {
      const cc = country === undefined ? "AT" : country, q = name.trim();
      if (cc && /^\d{3,6}$/.test(q)) {
        let z = null;
        try { const r = await doFetch(`https://api.zippopotam.us/${cc.toLowerCase()}/${q}`); if (r.ok) z = await r.json(); } catch { /* fall through to place search */ }
        const pl = (z?.places || []).filter(p => p.latitude && p.longitude);
        if (pl.length) {
          const lat = pl.reduce((s, p) => s + +p.latitude, 0) / pl.length, lon = pl.reduce((s, p) => s + +p.longitude, 0) / pl.length;
          return [{ name: q, cc, label: `${q} ${pl.slice(0, 3).map(p => p["place name"]).join(", ")}`, lat, lon }];
        }
      }
      const j = await get(`https://geocoding-api.open-meteo.com/v1/search?name=${enc(q)}&count=6&language=en&format=json${cc ? "&countryCode=" + cc : ""}`, "Place search");
      const hits = (j.results || []).map(r => ({ name: r.name, cc: r.country_code, label: [r.name, r.admin1, r.country_code && r.country_code !== "AT" ? r.country : ""].filter(Boolean).join(", "), lat: r.latitude, lon: r.longitude }));
      if (hits.length || /^\d+$/.test(q)) return hits;
      // Nothing found: try a search that forgives typos and partial names, closest spelling first.
      try {
        const bbox = cc === "AT" ? "&bbox=9.5,46.3,17.2,49.1" : "";
        const p = await get(`https://photon.komoot.io/api/?q=${enc(q)}&limit=10&lang=de${bbox}`, "Place search");
        const norm = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        const lev = (a, b) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };
        const seen = new Set();
        return (p.features || []).filter(f => ["place", "boundary"].includes(f.properties?.osm_key) && f.properties.name && (!cc || f.properties.countrycode === cc))
          .map(f => { const x = f.properties; return { name: x.name, cc: x.countrycode, label: `${x.name}${x.postcode ? " " + x.postcode : ""}, ${x.state || x.country || ""}`.replace(/, $/, ""), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], fuzzy: true, dist: lev(norm(q), norm(x.name)) }; })
          .filter(r => !seen.has(r.label) && seen.add(r.label)).sort((x, y) => x.dist - y.dist).slice(0, 5);
      } catch { return []; }
    },
    // Places that match what has been typed so far, for suggestions while typing. Names that start with the text come first.
    async suggest(text, country) {
      const cc = country === undefined ? "AT" : country, q = text.trim();
      const loc = cc === "AT" ? "&bbox=9.5,46.3,17.2,49.1&lat=48.2&lon=16.4" : "";
      const p = await get(`https://photon.komoot.io/api/?q=${enc(q)}&limit=10&lang=de${loc}`, "Place search");
      const norm = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""), nq = norm(q), seen = new Set();
      return (p.features || []).filter(f => ["place", "boundary"].includes(f.properties?.osm_key) && f.properties.name && (!cc || f.properties.countrycode === cc))
        .map(f => { const x = f.properties; return { name: x.name, cc: x.countrycode, label: `${x.name}${x.postcode ? " " + x.postcode : ""}, ${x.state || x.country || ""}`.replace(/, $/, ""), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], starts: norm(x.name).startsWith(nq) }; })
        .filter(r => !seen.has(r.label) && seen.add(r.label)).sort((x, y) => y.starts - x.starts).slice(0, 6);
    },
    async route(from, to) {
      const j = await get(`https://router.project-osrm.org/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson`, "Routing");
      const r = j.routes?.[0]; if (!r) throw new Error("No driving route found between those places.");
      return { coords: r.geometry.coordinates, km: r.distance / 1000, min: r.duration / 60 };
    },
    // Up to three ways to drive there, fastest first, each with the main roads it uses.
    async routes(from, to) {
      const j = await get(`https://router.project-osrm.org/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson&alternatives=true&steps=true`, "Routing");
      const rs = j.routes || []; if (!rs.length) throw new Error("No driving route found between those places.");
      const fast = rs[0], out = [];
      for (const r of rs) {
        if (r.distance > fast.distance * 1.6 || r.duration > fast.duration * 1.6) continue;
        const roads = new Map();
        for (const l of r.legs || []) for (const s of l.steps || []) { const k = (s.ref || s.name || "").split(";")[0].trim(); if (k) roads.set(k, (roads.get(k) || 0) + s.distance); }
        const ranked = [...roads.entries()].sort((a, b) => b[1] - a[1]), refs = ranked.filter(([k]) => /^[A-Z]{1,2}\s?\d/.test(k));
        const via = (refs.length ? refs : ranked).slice(0, 2).map(e => e[0]).join(", ");
        if (out.some(o => Math.abs(o.km - r.distance / 1000) < 0.5 && Math.abs(o.min - r.duration / 60) < 1)) continue;
        out.push({ coords: r.geometry.coordinates, km: r.distance / 1000, min: r.duration / 60, via });
      }
      return out.slice(0, 3);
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
