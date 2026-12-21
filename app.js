import { buildRoute, samplePoints, mergeStations, fuelLitres, shortlist, rank, haversineKm } from "./core.js";
import { makeApi } from "./api.js";

// ---------- small helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const h = (tag, attrs, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? "" : v); }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
};
const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k))); return e; };
const num = v => { const n = parseFloat(String(v).replace(",", ".")); return Number.isFinite(n) ? n : NaN; };
const nf = (d) => new Intl.NumberFormat("de-AT", { minimumFractionDigits: d, maximumFractionDigits: d });
const p3 = n => nf(3).format(n), p2 = n => nf(2).format(n), p1 = n => nf(1).format(n), p0 = n => nf(0).format(n);
const hm = min => { const m = Math.round(min); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min` : `${m} min`; };
const mapsLink = s => `https://maps.apple.com/?daddr=${s.lat},${s.lon}&dirflg=d`;

// ---------- saved state ----------
const KEY = "sprit.v1";
const DEFAULTS = {
  areas: [{ name: "Klosterneuburg", lat: 48.3053, lon: 16.3246 }, { name: "Tulln", lat: 48.3317, lon: 16.0558 }, { name: "Vienna", lat: 48.2082, lon: 16.3738 }],
  stations: [],
  settings: { fuel: "SUP", atFuel: "SUP", theme: "terracotta", ecBase: "https://api.e-control.at/sprit/1.0", maxOff: 8 },
  car: { tankL: 50, cons: 6.5, reserveL: 5, mode: "full", timeValue: 0, fuelKind: "percent", fuelValue: 40 },
  trip: { from: "Vienna", to: "Salzburg" },
};
const merge = (a, b) => { const o = Array.isArray(a) ? [...(b ?? a)] : { ...a }; if (!Array.isArray(a)) for (const k of Object.keys(b || {})) o[k] = a[k] && typeof a[k] === "object" && !Array.isArray(a[k]) ? merge(a[k], b[k]) : b[k]; return o; };
let S;
try { S = merge(DEFAULTS, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { S = merge(DEFAULTS, {}); }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* private mode: keep working without saving */ } };
const api = makeApi(() => S.settings);
const THEMES = { terracotta: ["Terracotta", "#f7f0e4", "#b4532f"], clay: ["Clay (dark)", "#1f1611", "#e08a62"], green: ["Green", "#eef7f0", "#0b6b34"], blue: ["Blue", "#eef3f8", "#1f5f99"], graphite: ["Graphite", "#f3f3f1", "#2b2b2b"], auto: ["Match my phone", "#f7f0e4", "#e08a62"] };
const applyTheme = () => { document.documentElement.dataset.theme = THEMES[S.settings.theme] ? S.settings.theme : "terracotta"; };
applyTheme();
const FUELS = { SUP: "Super 95", DIE: "Diesel" };

const status = (box, text, err) => { box.replaceChildren(text ? h("div", { class: "status" + (err ? " err" : "") }, text) : ""); };
const fail = (box, e) => status(box, e.message || String(e), true);
const starred = id => S.stations.some(s => s.id === id);
const toggleStar = (st, after) => { const i = S.stations.findIndex(s => s.id === st.id); if (i >= 0) S.stations.splice(i, 1); else S.stations.push({ id: st.id, name: st.name, address: st.address, city: st.city, lat: st.lat, lon: st.lon }); save(); after?.(); };
const starBtn = (st, after) => h("button", { class: "ghost star", "aria-label": starred(st.id) ? "Remove from favorites" : "Add to favorites", onclick: e => { toggleStar(st, after); e.target.textContent = starred(st.id) ? "★" : "☆"; } }, starred(st.id) ? "★" : "☆");
const stationLine = st => [st.address, st.city].filter(Boolean).join(", ");

// ---------- tabs ----------
for (const b of document.querySelectorAll("#tabs button")) b.addEventListener("click", () => {
  for (const x of document.querySelectorAll("#tabs button")) x.setAttribute("aria-selected", String(x === b));
  for (const s of document.querySelectorAll("main > section")) s.hidden = s.id !== "tab-" + b.dataset.tab;
  if (b.dataset.tab === "at" && atLoaded !== S.settings.atFuel) renderAt.load?.();
});

// ---------- favorites ----------
const favBox = $("#tab-fav");
async function renderFav() {
  const msg = h("div"), areasBox = h("div"), stBox = h("div"), addBox = h("div");
  favBox.replaceChildren(
    h("div", { class: "row" }, h("h2", { class: "grow" }, `Favorite areas · ${FUELS[S.settings.fuel]}`), h("button", { onclick: renderFav }, "Refresh")), msg, areasBox,
    h("h2", null, "Favorite stations"), stBox, addBox);
  renderAddPanels(addBox);
  const areaRes = await Promise.allSettled(S.areas.map(a => api.stationsAround(a.lat, a.lon)));
  const stRes = await Promise.allSettled(S.stations.map(s => api.stationsAround(s.lat, s.lon)));
  const cheapestOf = r => r.status === "fulfilled" && r.value.length ? [...r.value].sort((a, b) => a.price - b.price)[0] : null;
  const prices = [...areaRes.map(cheapestOf).filter(Boolean).map(x => x.price), ...stRes.map((r, i) => r.status === "fulfilled" ? r.value.find(x => x.id === S.stations[i].id) : null).filter(Boolean).map(x => x.price)];
  const lowest = prices.length ? Math.min(...prices) : null;
  const firstErr = [...areaRes, ...stRes].find(r => r.status === "rejected");
  if (firstErr) fail(msg, firstErr.reason);
  areasBox.replaceChildren(...(S.areas.length ? S.areas.map((a, i) => {
    const r = areaRes[i], list = r.status === "fulfilled" ? [...r.value].sort((x, y) => x.price - y.price) : [], best = list[0];
    return h("div", { class: "card" + (best && best.price === lowest ? " best" : "") },
      h("div", { class: "row top" }, h("div", { class: "grow" }, h("h3", null, a.name),
        best ? h("div", { class: "sub" }, best.name, " · ", stationLine(best)) : h("div", { class: "sub" }, r.status === "rejected" ? "No answer" : "No open station with a price")),
        best ? h("div", { class: "price" }, p3(best.price), h("small", null, " €/l")) : null,
        h("button", { class: "ghost", "aria-label": "Remove " + a.name, onclick: () => { S.areas.splice(i, 1); save(); renderFav(); } }, "✕")),
      best ? h("div", { class: "row", style: "margin-top:6px" }, best.price === lowest ? h("span", { class: "chip good" }, "Cheapest of your favorites") : null,
        h("span", { class: "sub grow" }, list.length > 1 ? `Next: ${list.slice(1, 3).map(x => p3(x.price) + " " + x.name).join(" · ")}` : ""), starBtn(best, renderFav), h("a", { class: "btn", href: mapsLink(best), target: "_blank", rel: "noopener" }, "Go")) : null);
  }) : [h("p", { class: "sub" }, "No areas yet. Add one below.")]));
  stBox.replaceChildren(...(S.stations.length ? S.stations.map((s, i) => {
    const r = stRes[i], cur = r.status === "fulfilled" ? r.value.find(x => x.id === s.id) : null;
    return h("div", { class: "card" + (cur && cur.price === lowest ? " best" : "") },
      h("div", { class: "row top" }, h("div", { class: "grow" }, h("h3", null, s.name), h("div", { class: "sub" }, stationLine(s))),
        cur ? h("div", { class: "price" }, p3(cur.price), h("small", null, " €/l")) : h("div", { class: "sub" }, r.status === "rejected" ? "No answer" : "No price now"),
        h("button", { class: "ghost", "aria-label": "Remove " + s.name, onclick: () => { S.stations.splice(i, 1); save(); renderFav(); } }, "✕")),
      h("div", { class: "row", style: "margin-top:6px" }, cur && lowest != null ? (cur.price === lowest ? h("span", { class: "chip good" }, "Cheapest of your favorites") : h("span", { class: "chip" }, "+" + p3(cur.price - lowest) + " vs cheapest")) : null,
        h("span", { class: "grow" }), h("a", { class: "btn", href: mapsLink(s), target: "_blank", rel: "noopener" }, "Go")));
  }) : [h("p", { class: "sub" }, "No stations yet. Star one in an area card, in Near me, or in a trip result, or search below.")]));
}

function renderAddPanels(box) {
  const out = h("div"), input = h("input", { placeholder: "Add an area, e.g. Korneuburg", "aria-label": "Area name", enterkeyhint: "search" });
  const add = async () => {
    const q = input.value.trim(); if (!q) return; status(out, "Searching…");
    try {
      const res = await api.geocode(q); if (!res.length) return status(out, "No place found for “" + q + "”.", true);
      out.replaceChildren(h("div", { class: "card" }, h("div", { class: "sub" }, "Pick the place:"), res.map(r => h("div", { class: "row" }, h("span", { class: "grow" }, r.label),
        h("button", { onclick: () => { S.areas.push({ name: r.name, lat: r.lat, lon: r.lon }); save(); renderFav(); } }, "Add")))));
    } catch (e) { fail(out, e); }
  };
  input.addEventListener("keydown", e => { if (e.key === "Enter") add(); });
  const centre = h("select", { "aria-label": "Search stations near" }, h("option", { value: "gps" }, "My location"), S.areas.map((a, i) => h("option", { value: i }, a.name)));
  const list = h("div");
  const find = async () => {
    status(list, "Loading stations…");
    try {
      const c = centre.value === "gps" ? await locate() : S.areas[+centre.value], st = [...await api.stationsAround(c.lat, c.lon)].sort((a, b) => a.price - b.price);
      list.replaceChildren(...st.slice(0, 12).map(s => h("div", { class: "card" }, h("div", { class: "row" }, h("div", { class: "grow" }, h("b", null, s.name), h("div", { class: "sub" }, stationLine(s))), h("div", { class: "price", style: "font-size:20px" }, p3(s.price)), starBtn(s)))));
    } catch (e) { fail(list, e); }
  };
  box.replaceChildren(h("h2", null, "Add"), h("div", { class: "row" }, input, h("button", { onclick: add }, "Add area")), out,
    h("div", { class: "row", style: "margin-top:12px" }, centre, h("button", { onclick: find }, "Find stations")), list);
}

// ---------- near me ----------
const locate = () => new Promise((ok, no) => {
  if (!navigator.geolocation) return no(new Error("This browser has no location."));
  navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lon: p.coords.longitude }), e => no(new Error("Could not get your location (" + (e.message || "denied") + "). Allow location for this site.")), { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
});
const nearBox = $("#tab-near");
function renderNear() {
  const out = h("div"), radius = h("select", { "aria-label": "Radius" }, [3, 5, 10, 20].map(r => h("option", { value: r, selected: r === 5 }, r + " km")));
  const where = h("input", { placeholder: "Place or postcode, e.g. 3400 or Tulln", "aria-label": "Place or postcode", autocomplete: "off", enterkeyhint: "search" });
  const go = async (typed) => {
    out.replaceChildren(); status(out, typed ? "Finding that place…" : "Finding you…");
    try {
      let me, label = "";
      if (typed) {
        const found = await api.geocode(typed);
        if (!found.length) return status(out, `Could not find "${typed}". Try a town name or a four-digit postcode.`, true);
        me = found[0]; label = found[0].label;
      } else me = await locate();
      status(out, "Loading prices…");
      const all = (await api.stationsAround(me.lat, me.lon)).map(s => ({ ...s, d: haversineKm(me.lat, me.lon, s.lat, s.lon) })), r = +radius.value;
      let inside = all.filter(s => s.d <= r); const widened = !inside.length; if (widened) inside = [...all].sort((a, b) => a.d - b.d).slice(0, 5);
      const byPrice = [...inside].sort((a, b) => a.price - b.price || a.d - b.d), nearest = [...inside].sort((a, b) => a.d - b.d)[0];
      status(out, widened ? `Nothing within ${r} km: showing the 5 nearest instead.` : "");
      if (typed) out.prepend(h("div", { class: "row between" }, h("div", { class: "sub grow" }, "Around " + label), h("button", { onclick: e => { if (!S.areas.some(a => a.name === me.name)) { S.areas.push({ name: me.name, lat: me.lat, lon: me.lon }); save(); renderFav(); } e.target.textContent = "Added"; e.target.disabled = true; } }, "Add to favorite areas")));
      out.append(...byPrice.slice(0, 10).map((s, i) => h("div", { class: "card" + (i === 0 ? " best" : "") }, h("div", { class: "row top" }, h("div", { class: "grow" }, h("h3", null, s.name), h("div", { class: "sub" }, stationLine(s))),
        h("div", { class: "price" }, p3(s.price), h("small", null, " €/l")), starBtn(s)),
        h("div", { class: "row", style: "margin-top:6px" }, i === 0 ? h("span", { class: "chip good" }, widened ? "Cheapest of the nearest" : "Cheapest nearby") : null, s === nearest ? h("span", { class: "chip" }, "Nearest") : null,
          h("span", { class: "sub grow" }, p1(s.d) + " km away" + (i > 0 ? ` · +${p3(s.price - byPrice[0].price)} vs cheapest` : "")), h("a", { class: "btn", href: mapsLink(s), target: "_blank", rel: "noopener" }, "Go")))));
    } catch (e) { fail(out, e); }
  };
  const search = () => { const t = where.value.trim(); if (t) go(t); else status(out, "Type a place or postcode first, or use Check current area.", true); };
  where.addEventListener("keydown", e => { if (e.key === "Enter") search(); });
  nearBox.replaceChildren(h("h2", null, `Cheapest ${FUELS[S.settings.fuel]} nearby`), h("div", { class: "row" }, where, h("button", { onclick: search }, "Search")),
    h("div", { class: "row", style: "margin-top:8px" }, radius, h("button", { class: "primary", onclick: () => go("") }, "Check current area")), out);
}

// ---------- all of Austria ----------
const atBox = $("#tab-at");
let atLoaded = null;
function renderAt() {
  const out = h("div"), list = h("div"), seg = h("div", { class: "seg" });
  const drawSeg = () => seg.replaceChildren(...Object.entries(FUELS).map(([k, v]) => h("button", { "aria-pressed": String(S.settings.atFuel === k), onclick: () => { S.settings.atFuel = k; save(); drawSeg(); load(); } }, v)));
  const load = async () => {
    const fuel = S.settings.atFuel; atLoaded = fuel; list.replaceChildren(); status(out, "Checking all of Austria…");
    try {
      const rows = await api.cheapestAustria(fuel);
      if (S.settings.atFuel !== fuel) return;   // the toggle moved on while this was loading
      status(out, rows.length ? "" : "No open station with a price found.");
      list.replaceChildren(...rows.map((s, i) => h("div", { class: "card" + (i === 0 ? " best" : "") }, h("div", { class: "row top" }, h("div", { class: "rank" }, i + 1), h("div", { class: "grow" }, h("h3", null, s.name), h("div", { class: "sub" }, stationLine(s))),
        h("div", { class: "price" }, p3(s.price), h("small", null, " €/l")), starBtn(s)),
        h("div", { class: "row", style: "margin-top:6px" }, i === 0 ? h("span", { class: "chip good" }, "Cheapest in Austria") : null, h("span", { class: "sub grow" }, i > 0 ? `+${p3(s.price - rows[0].price)} vs cheapest` : ""), h("a", { class: "btn", href: mapsLink(s), target: "_blank", rel: "noopener" }, "Go")))));
    } catch (e) { fail(out, e); }
  };
  drawSeg();
  atBox.replaceChildren(h("div", { class: "row between" }, h("h2", null, "Cheapest in Austria · top 20"), h("button", { onclick: load }, "Refresh")), seg, out, list);
  renderAt.load = load;
}

// ---------- trip planner ----------
const tripBox = $("#tab-trip");
function field(label, input) { return h("div", { class: "field" }, h("label", null, label), input); }
function renderTrip() {
  const c = S.car, t = S.trip, out = h("div"), result = h("div");
  const bind = (obj, key, o = {}) => { const i = h("input", { value: obj[key], inputmode: o.text ? "text" : "decimal", "aria-label": o.label }); i.addEventListener("input", () => { obj[key] = o.text ? i.value : (Number.isFinite(num(i.value)) ? num(i.value) : obj[key]); save(); }); return i; };
  const seg = (obj, key, opts) => { const box = h("div", { class: "seg" }); const draw = () => box.replaceChildren(...opts.map(([v, l]) => h("button", { "aria-pressed": String(obj[key] === v), onclick: () => { obj[key] = v; save(); draw(); } }, l))); draw(); return box; };
  const fuelUnit = h("div", { class: "seg" });
  const form = h("div", { class: "card" },
    h("div", { class: "grid" }, field("From", bind(t, "from", { text: true, label: "From" })), field("To", bind(t, "to", { text: true, label: "To" }))),
    h("h3", { style: "margin:14px 0 8px" }, "Your car and fuel"),
    h("div", { class: "grid" }, field("Tank size (litres)", bind(c, "tankL", { label: "Tank size" })), field("Consumption (l/100 km)", bind(c, "cons", { label: "Consumption" })), field("Keep in reserve (litres)", bind(c, "reserveL", { label: "Reserve" }))),
    h("div", { style: "margin-top:10px" }, h("label", null, "Fuel in the tank now"), h("div", { class: "row" }, bind(c, "fuelValue", { label: "Fuel now" }), seg(c, "fuelKind", [["percent", "%"], ["litres", "litres"], ["range", "km range"]]))),
    h("div", { style: "margin-top:10px" }, h("label", null, "At the stop"), seg(c, "mode", [["full", "Fill the tank"], ["enough", "Just enough to arrive"]])),
    h("div", { class: "grid", style: "margin-top:10px" }, field("Max distance off the motorway (km)", bind(S.settings, "maxOff", { label: "Max distance" })), field("Value of your time (€ per hour)", bind(c, "timeValue", { label: "Time value" }))),
    h("div", { class: "actions" }, h("button", { class: "primary", onclick: () => planTrip(out, result) }, "Find the best stop"), h("button", { onclick: () => { [t.from, t.to] = [t.to, t.from]; save(); renderTrip(); } }, "Swap")));
  tripBox.replaceChildren(h("h2", null, "Where to fill up on a long trip"), form, out, result);
}

async function planTrip(out, result) {
  result.replaceChildren(); const c = S.car, t = S.trip;
  try {
    for (const [k, v] of [["tank size", c.tankL], ["consumption", c.cons], ["fuel now", c.fuelValue]]) if (!(v > 0)) throw new Error("Please enter a number for " + k + ".");
    status(out, "Finding your start and destination…");
    const pick = async name => { const r = await api.geocode(name); if (!r.length) throw new Error("No place found for “" + name + "”."); return r[0]; };
    const [from, to] = [await pick(t.from), await pick(t.to)];
    status(out, "Routing…"); const rt = await api.route(from, to), route = buildRoute(rt.coords), total = route.totalKm;
    const pts = samplePoints(route, 12), lists = []; let done = 0, failed = 0, firstErr = null;
    const queue = [...pts];
    await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) { const q = queue.shift(); try { lists.push(await api.stationsAround(q.lat, q.lon)); } catch (e) { failed++; firstErr ||= e; } status(out, `Prices along the route: ${++done} of ${pts.length}…`); } }));
    if (failed === pts.length) throw firstErr;
    const stations = mergeStations(lists);
    const tank = c.tankL, p = { tankL: tank, consPer100: c.cons, fuelNowL: fuelLitres(c.fuelKind, c.fuelValue, { tankL: tank, consPer100: c.cons }), reserveL: c.reserveL, mode: c.mode, timeValueEurH: c.timeValue, maxOffKm: S.settings.maxOff };
    const short = shortlist(stations, route, p, 10), exact = {}, direct = { km: rt.km, min: rt.min }; let i = 0;
    await Promise.all(Array.from({ length: 2 }, async () => { while (i < short.length) { const s = short[i++]; status(out, `Checking exits: ${i} of ${short.length}…`); try { exact[s.id] = await api.via(from, s, to, direct); } catch { /* keep the estimate */ } } }));
    status(out, failed ? `Some price lookups failed (${failed} of ${pts.length}); results may miss stations.` : "");
    renderResult(result, rank(stations, route, p, exact), { from, to, rt, p, route });
  } catch (e) { fail(out, e); }
}

function renderResult(box, res, ctx) {
  const { rt, p, from, to } = ctx, K = rt.km / res.totalKm, minAt = km => rt.min * km / res.totalKm, best = res.ranked[0];
  const head = h("div", { class: "card" }, h("div", { class: "sub" }, `${from.name} → ${to.name}: ${p0(rt.km)} km, ${hm(rt.min)}`),
    h("div", null, `Fuel now ${p1(p.fuelNowL)} l, about ${p0(p.fuelNowL / p.consPer100 * 100)} km of range. With ${p1(p.reserveL)} l reserve you can drive ${p0(res.lastReachableKm)} km before you must have filled up.`),
    res.noStopNeeded ? h("div", { class: "chip good", style: "margin-top:8px" }, "You can make it without stopping. A top-up is optional.") : null);
  const parts = [head];
  if (!best) parts.push(h("div", { class: "status err" }, res.noStopNeeded ? "No station within your distance limit." : `No reachable station within ${S.settings.maxOff} km of the route. Raise the distance limit or fill up before you leave.`));
  else {
    const links = [h("a", { class: "btn primary", href: `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(from.name)}&destination=${encodeURIComponent(to.name)}&waypoints=${best.lat},${best.lon}&travelmode=driving`, target: "_blank", rel: "noopener" }, "Route via this stop"), h("a", { class: "btn", href: mapsLink(best), target: "_blank", rel: "noopener" }, "Apple Maps")];
    parts.push(h("div", { class: "card best" }, h("div", { class: "row top" }, h("div", { class: "grow" }, h("span", { class: "chip good" }, "Best stop"), h("h3", { style: "margin-top:6px" }, best.name), h("div", { class: "sub" }, stationLine(best))), h("div", { class: "price" }, p3(best.price), h("small", null, " €/l")), starBtn(best)),
      h("p", { style: "margin:8px 0" }, `Leave the motorway about km ${p0(best.alongKm * K)} of ${p0(rt.km)} (around ${hm(minAt(best.alongKm))} into the trip). `, best.exact ? "" : h("span", { class: "warn" }, "Detour is an estimate. "),
        `Detour ${p1(best.extraKm)} km, ${p0(best.extraMin)} min. You arrive with ${p1(Math.max(0, best.arrivalL))} l and buy ${p1(best.buyL)} l.`),
      h("div", null, h("span", { class: "chip" }, `True price ${p3(best.effPerL)} €/l`), h("span", { class: "chip" }, `Total ${p2(best.totalEur)} €`), best.savingEur > 0.05 ? h("span", { class: "chip" }, `Saves about ${p2(best.savingEur)} € vs a typical stop`) : null),
      !best.finishes ? h("p", { class: "warn" }, "This trip is longer than one tank: you will need another stop after this one.") : null, h("div", { class: "actions" }, links)));
    parts.push(h("h2", null, "Price along the route"), h("div", { class: "card" }, chart(res, ctx)),
      h("p", { class: "sub" }, "Each dot is a station. Height is the true price per litre (pump price plus the cost of the detour spread over the litres you buy). Shaded area: you can still get there on your fuel."));
    const trs = res.ranked.slice(0, 8).map(r => h("tr", null, h("td", null, h("b", null, r.name), h("div", { class: "sub" }, r.city)), h("td", null, p3(r.price)), h("td", null, p3(r.effPerL)), h("td", null, p0(r.alongKm * K)),
      h("td", null, (r.exact ? "" : "~") + p1(r.extraKm) + " km"), h("td", null, p1(r.buyL)), h("td", null, starBtn(r))));
    const heads = ["Station", "Pump €/l", "True €/l", "Km", "Detour", "Buy l", ""].map(x => h("th", null, x));
    parts.push(h("h2", null, "Top stops"), h("div", { class: "card scroll" }, h("table", null, h("thead", null, h("tr", null, heads)), h("tbody", null, trs))));
  }
  if (res.unreachable.length) parts.push(h("p", { class: "sub" }, `${res.unreachable.length} station${res.unreachable.length > 1 ? "s" : ""} along the route ${res.unreachable.length > 1 ? "lie" : "lies"} beyond your reserve and ${res.unreachable.length > 1 ? "are" : "is"} shown in grey on the chart.`));
  box.replaceChildren(...parts);
}

function chart(res, { p, rt }) {
  const K = rt.km / res.totalKm;
  const W = 640, H = 240, L = 52, R = 12, T = 12, B = 30, total = res.totalKm, rows = [...res.ranked, ...res.unreachable.map(r => ({ ...r, grey: true }))];
  const ys = rows.map(r => Number.isFinite(r.effPerL) ? r.effPerL : r.price), lo = Math.min(...ys) - 0.03, hi = Math.max(...ys) + 0.03;
  const x = km => L + (W - L - R) * km / total, y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1));
  const el = svg("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Stations along the route by true price per litre" });
  el.append(svg("rect", { x: L, y: T, width: x(Math.min(res.lastReachableKm, total)) - L, height: H - T - B, fill: "var(--chip)" }));
  for (let i = 0; i <= 4; i++) { const v = lo + (hi - lo) * i / 4; el.append(svg("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: "var(--line)" }), svg("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end" }, p2(v))); }
  for (let km = 0; km <= total; km += total > 150 ? 50 : 25) el.append(svg("text", { x: x(km), y: H - 10, "text-anchor": km + (total > 150 ? 50 : 25) > total ? "end" : "middle" }, p0(km * K) + " km"));
  for (const r of rows) {
    const best = r === res.ranked[0], v = Number.isFinite(r.effPerL) ? r.effPerL : r.price;
    el.append(svg("circle", { cx: x(r.alongKm), cy: y(v), r: best ? 8 : 5, fill: r.grey ? "none" : best ? "var(--acc)" : "var(--sub)", stroke: r.grey ? "var(--sub)" : "var(--acc)", "stroke-width": best ? 3 : 1.5, opacity: r.grey ? 0.6 : 1 }, svg("title", null, `${r.name}: pump ${p3(r.price)}, true ${p3(v)} €/l, km ${p0(r.alongKm * K)}, detour ${p1(r.extraKm)} km`)));
  }
  return el;
}

// ---------- more: settings and backup ----------
const moreBox = $("#tab-more");
function renderMore() {
  const s = S.settings, out = h("div"), box = h("textarea", { rows: 6, "aria-label": "Backup text", spellcheck: "false" });
  const fuel = h("select", { "aria-label": "Fuel", onchange: e => { s.fuel = e.target.value; save(); renderFav(); renderNear(); } }, Object.entries(FUELS).map(([k, v]) => h("option", { value: k, selected: k === s.fuel }, v)));
  const base = h("input", { value: s.ecBase, "aria-label": "Price service address", autocapitalize: "off", spellcheck: "false" });
  base.addEventListener("change", () => { s.ecBase = base.value.trim().replace(/\/$/, "") || DEFAULTS.settings.ecBase; save(); });
  const themes = h("div", { class: "themes" }), drawThemes = () => themes.replaceChildren(...Object.entries(THEMES).map(([k, [name, bg, acc]]) => h("button", { class: "swatch", "aria-pressed": String(s.theme === k), onclick: () => { s.theme = k; save(); applyTheme(); drawThemes(); } }, h("span", { class: "dots" }, h("i", { style: `background:${bg}` }), h("i", { style: `background:${acc}` })), name)));
  drawThemes();
  moreBox.replaceChildren(h("h2", null, "Colours"), h("div", { class: "card" }, themes), h("h2", null, "Settings"), h("div", { class: "card" }, field("Fuel", fuel), h("div", { style: "height:10px" }), field("Price service address (change only if you use a proxy)", base),
    h("div", { class: "actions" }, h("button", { onclick: async () => { status(out, "Testing…"); try { const l = await api.stationsAround(48.2082, 16.3738); status(out, `Works: ${l.length} stations with a price near Vienna.`); } catch (e) { fail(out, e); } } }, "Test connection")), out),
    h("h2", null, "Backup"), h("div", { class: "card" }, h("p", { class: "sub" }, "Favorites and settings live in this browser. Copy the text to keep or move them."), box,
      h("div", { class: "actions" }, h("button", { onclick: () => { box.value = JSON.stringify(S, null, 1); } }, "Show backup"),
        h("button", { onclick: () => { try { S = merge(DEFAULTS, JSON.parse(box.value)); save(); renderAll(); } catch { status(out, "That text is not a valid backup.", true); } } }, "Restore from text"))));
}

function renderAll() { renderFav(); renderNear(); renderAt(); renderTrip(); renderMore(); }
renderAll();
