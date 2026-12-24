import { buildRoute, samplePoints, mergeStations, fuelLitres, shortlist, rank, haversineKm } from "./core.js?v=2.5";
import { makeApi } from "./api.js?v=2.5";
import { startI18n } from "./i18n.js?v=2.5";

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

// A pump price as on an Austrian pylon: 1,55 with the third decimal raised.
const pr = (v, big) => { const [i, f] = v.toFixed(3).split("."); return h("span", { class: "pr" + (big ? " big" : "") }, i + "," + f.slice(0, 2), h("sup", null, f[2]), h("small", null, "€/l")); };

// ---------- Austrian time: opening hours know about public holidays ----------
const TZ = "Europe/Vienna", DAYK = { Mon: "MO", Tue: "DI", Wed: "MI", Thu: "DO", Fri: "FR", Sat: "SA", Sun: "SO" };
const viennaNow = (d = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" }).formatToParts(d).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, hh: +p.hour, mm: +p.minute, wd: p.weekday, iso: `${p.year}-${p.month}-${p.day}` };
};
const easter = y => { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), k = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), j = c % 4, l = (32 + 2 * e + 2 * i - k - j) % 7, m = Math.floor((a + 11 * k + 22 * l) / 451), t = k + l - 7 * m + 114; return Date.UTC(y, Math.floor(t / 31) - 1, (t % 31) + 1); };
const isHoliday = (y, m, d) => { const t = Date.UTC(y, m - 1, d); return [[1, 1], [1, 6], [5, 1], [8, 15], [10, 26], [11, 1], [12, 8], [12, 25], [12, 26]].some(([mm, dd]) => mm === m && dd === d) || [1, 39, 50, 60].some(o => easter(y) + o * 864e5 === t); };
const toMin = t => { const [a, b] = t.split(":").map(Number); return a * 60 + b; };
const open24 = s => !!s.hours?.length && s.hours.every(x => x.from === "00:00" && x.to === "24:00");
function todayHours(s, now = viennaNow()) {
  const key = isHoliday(now.y, now.m, now.d) ? "FE" : DAYK[now.wd], row = (s.hours || []).find(x => x.day === key);
  if (!s.hours?.length) return { text: "" };
  if (!row) return { text: "Closed today", row };
  const f = toMin(row.from), t = toMin(row.to), cur = now.hh * 60 + now.mm;
  if (f === 0 && t === 1440) return { text: "Open 24 hours", row };
  if (cur >= f && cur < t) return { text: "Open until " + (row.to === "24:00" ? "midnight" : row.to), row, left: t - cur };
  return { text: `Hours today ${row.from} to ${row.to}`, row };
}
const DAYNAMES = { MO: "Mon", DI: "Tue", MI: "Wed", DO: "Thu", FR: "Fri", SA: "Sat", SO: "Sun", FE: "Holiday" };
const noonNote = () => { const n = viennaNow(); return n.hh < 12 ? `Stations may raise prices only at 12:00, and can lower them any time. Next possible rise: today in ${hm((11 - n.hh) * 60 + 60 - n.mm)}.` : "Stations may raise prices only at 12:00, and can lower them any time. Next possible rise: tomorrow at noon."; };

// ---------- saved state ----------
const KEY = "sprit.v1";
const VERSION = "2.5";
const DEFAULTS = {
  areas: [{ name: "Klosterneuburg", lat: 48.3053, lon: 16.3246 }, { name: "Tulln", lat: 48.3317, lon: 16.0558 }, { name: "Vienna", lat: 48.2082, lon: 16.3738 }],
  stations: [], hist: {},
  settings: { lang: "en", fuel: "SUP", theme: "terracotta", country: "AT", maps: "apple", ecBase: "https://api.e-control.at/sprit/1.0", maxOff: 8 },
  car: { tankL: 50, cons: 6.5, reserveL: 5, mode: "full", timeValue: 0, fuelKind: "percent", fuelValue: 40 },
  calc: { litres: 40, here: 1.65, there: 1.6, km: 6 },
  trip: { from: "Vienna", to: "Salzburg" },
};
const merge = (a, b) => { const o = Array.isArray(a) ? [...(b ?? a)] : { ...a }; if (!Array.isArray(a)) for (const k of Object.keys(b || {})) o[k] = a[k] && typeof a[k] === "object" && !Array.isArray(a[k]) ? merge(a[k], b[k]) : b[k]; return o; };
let S;
try { S = merge(DEFAULTS, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { S = merge(DEFAULTS, {}); }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* private mode: keep working without saving */ } };
const api = makeApi(() => S.settings);
const THEMES = { terracotta: ["Terracotta", "#f4ead9", "#b4532f"], clay: ["Clay (dark)", "#1d1510", "#e08a62"], green: ["Green", "#eaf4ec", "#0b6b34"], blue: ["Blue", "#eaf0f6", "#1f5f99"], graphite: ["Graphite", "#f1f1ee", "#2b2b2b"], auto: ["Match my phone", "#f4ead9", "#e08a62"] };
const applyTheme = () => { document.documentElement.dataset.theme = THEMES[S.settings.theme] ? S.settings.theme : "terracotta"; };
applyTheme();
const FUELS = { SUP: "Super 95", DIE: "Diesel" };

// Price history, one value per day, kept for 45 days. It builds up as the app is opened.
const rec = (key, price) => { const hs = (S.hist[key] ||= {}); hs[viennaNow().iso] = price; const ks = Object.keys(hs).sort(); while (ks.length > 45) delete hs[ks.shift()]; save(); };
const trend = (key, price) => {
  const hs = S.hist[key] || {}, today = viennaNow().iso, ks = Object.keys(hs).filter(k => k < today).sort(); if (!ks.length) return "";
  const d = (price - hs[ks.at(-1)]) * 100, day = ks.at(-1).slice(8) + "." + ks.at(-1).slice(5, 7) + ".";
  return Math.abs(d) < 0.05 ? `Same as ${day}` : `${d > 0 ? "Up" : "Down"} ${p1(Math.abs(d))} ct since ${day}`;
};
const spark = key => {
  const hs = S.hist[key] || {}, ks = Object.keys(hs).sort().slice(-21); if (ks.length < 2) return null;
  const v = ks.map(k => hs[k]), lo = Math.min(...v), hi = Math.max(...v), W = 88, H = 26;
  return svg("svg", { class: "spark", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Price over ${ks.length} days` }, svg("polyline", { points: v.map((x, i) => `${(i / (v.length - 1) * W).toFixed(1)},${(H - 2 - (x - lo) / (hi - lo || 1) * (H - 4)).toFixed(1)}`).join(" "), fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
};

// Viability scale: net saving in € -> 0 (not worth it) .. 4 (great deal). Austrian prices can only rise at 12:00, so before noon a good deal is urgent.
const SCALE = ["Not worth it", "Hardly worth it", "Borderline", "Worth it", "Definitely worth it"];
const viaLevel = net => net <= 0.05 ? 0 : net < 1 ? 1 : net < 2 ? 2 : net < 4 ? 3 : 4;
const beforeNoon = () => { try { return Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Europe/Vienna" }).format(new Date())) % 24 < 12; } catch { return false; } };
function scaleBox(net, detail) {
  const lv = viaLevel(net), urgent = lv >= 3 && beforeNoon();
  return h("div", { class: "verdict lv" + lv },
    h("div", { class: "vtop" }, h("span", { class: "vt" }, urgent ? "Do it now" : SCALE[lv]), h("span", { class: "meter", role: "img", "aria-label": SCALE[lv] }, [1, 2, 3, 4].map(i => h("i", { class: i <= lv ? "on" : "" })))),
    detail ? h("div", { class: "vd" }, detail) : null, urgent ? h("div", { class: "vd" }, "Prices can go up at 12:00. Fill up before then.") : null);
}
const status = (box, text, err) => { box.replaceChildren(text ? h("div", { class: "status" + (err ? " err" : "") }, text) : ""); };
const fail = (box, e) => status(box, e.message || String(e), true);
const stationLine = st => [st.address, [st.postal, st.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
const starred = id => S.stations.some(s => s.id === id);
const toggleStar = (st, after) => { const i = S.stations.findIndex(s => s.id === st.id); if (i >= 0) S.stations.splice(i, 1); else S.stations.push({ id: st.id, name: st.name, address: st.address, postal: st.postal, city: st.city, lat: st.lat, lon: st.lon }); save(); after?.(); };
const starBtn = (st, after) => h("button", { class: "ghost star", "aria-label": starred(st.id) ? "Remove from saved" : "Save station", onclick: e => { toggleStar(st, after); e.target.textContent = starred(st.id) ? "★" : "☆"; } }, starred(st.id) ? "★" : "☆");
const mapsLink = s => { const m = S.settings.maps; return m === "google" ? `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}&travelmode=driving` : m === "waze" ? `https://waze.com/ul?ll=${s.lat},${s.lon}&navigate=yes` : `https://maps.apple.com/?daddr=${s.lat},${s.lon}&dirflg=d`; };
const telLink = t => { const d = String(t).replace(/[^\d+]/g, ""); return "tel:" + (d.startsWith("+") ? d : d.startsWith("43") && d.length > 9 ? "+" + d : d); };

// One station row. Tap it to open hours, payment, phone and directions.
function stRow(s, o = {}) {
  const hrs = todayHours(s), more = h("div", { class: "st-more", hidden: true });
  const fill = () => more.replaceChildren(
    s.hours?.length ? h("dl", null, ["MO", "DI", "MI", "DO", "FR", "SA", "SO", "FE"].map(k => { const r = s.hours.find(x => x.day === k); return r ? [h("dt", null, DAYNAMES[k]), h("dd", null, r.from === "00:00" && r.to === "24:00" ? "24 hours" : `${r.from} to ${r.to}`)] : null; })) : null,
    h("div", null, [s.unattended ? "Pay at the pump, no staff" : s.selfService ? "Self-service" : null, (["Cash", "debit card", "credit card"].filter((_, i) => [s.pay?.cash, s.pay?.debit, s.pay?.credit][i]).join(", ") || null)].filter(Boolean).join(". ")),
    s.tel || s.web ? h("div", { style: "margin-top:6px" }, s.tel ? h("a", { href: telLink(s.tel) }, "Call " + s.tel.replace(/^43(?=\d{9,})/, "+43 ")) : null, s.tel && s.web ? "  " : null, s.web ? h("a", { href: /^https?:/.test(s.web) ? s.web : "https://" + s.web, target: "_blank", rel: "noopener" }, "Website") : null) : null,
    h("div", { class: "actions" }, h("a", { class: "btn go", href: mapsLink(s), target: "_blank", rel: "noopener" }, "Directions"), starBtn(s, o.afterStar),
      h("button", { class: "ghost", onclick: async e => { const t = `${s.name}, ${stationLine(s)}: ${p3(s.price)} €/l`; try { navigator.share ? await navigator.share({ text: t, url: mapsLink(s) }) : (await navigator.clipboard.writeText(t), e.target.textContent = "Copied"); } catch { /* cancelled */ } } }, "Share")));
  const left = s.open === false ? null : hrs.left, closing = left == null ? null : o.driveMin != null && left < o.driveMin + 5 ? ["Probably closed when you arrive", "bad"] : left <= 45 ? [`Closes in ${hm(left)}`, "warn"] : null;
  const main = h("button", { class: "st-main", "aria-expanded": "false", onclick: () => { const opening = more.hidden; if (opening && !more.firstChild) fill(); more.hidden = !opening; main.setAttribute("aria-expanded", String(opening)); } },
    o.rank != null ? h("span", { class: "rk" }, o.rank) : null,
    h("span", { class: "who", style: o.rank == null ? "grid-column:1/3" : "" }, h("b", null, s.name), h("span", { class: "sub" }, stationLine(s)),
      h("span", null, s.open === false ? h("span", { class: "tag" }, "Closed now") : null, closing ? h("span", { class: "tag " + closing[1] }, closing[0]) : null, o.tags?.map(t => h("span", { class: "tag" + (t[1] ? " hot" : "") }, t[0])), open24(s) ? h("span", { class: "tag" }, "24 h") : null, s.unattended ? h("span", { class: "tag" }, "Pay at pump") : null),
      o.sub ? h("span", { class: "sub" }, o.sub) : null, o.worth || null, hrs.text && !open24(s) ? h("span", { class: "sub" }, hrs.text) : null),
    pr(s.price), h("span", { class: "chev", "aria-hidden": "true" }));
  return h("article", { class: "st" + (o.best ? " best" : "") + (s.open === false ? " closed" : "") }, main, more);
}

// ---------- tabs and fuel ----------
const loaded = {};
const refreshers = {};
const showTab = name => {
  for (const x of document.querySelectorAll("#tabs button")) x.setAttribute("aria-selected", String(x.dataset.tab === name));
  for (const s of document.querySelectorAll("main > section")) s.hidden = s.id !== "tab-" + name;
  if (refreshers[name] && loaded[name] !== S.settings.fuel) { loaded[name] = S.settings.fuel; refreshers[name](); }
};
for (const b of document.querySelectorAll("#tabs button")) b.addEventListener("click", () => { showTab(b.dataset.tab); window.scrollTo(0, 0); });
const currentTab = () => $("#tabs [aria-selected=true]").dataset.tab;
function drawFuel() {
  $("#fuel").replaceChildren(...Object.entries(FUELS).map(([k, v]) => h("button", { "aria-pressed": String(S.settings.fuel === k), onclick: () => { S.settings.fuel = k; save(); drawFuel(); for (const t of Object.keys(loaded)) delete loaded[t]; renderNear(); showTab(currentTab()); } }, v)));
}

// ---------- saved places ----------
const getPos = o => new Promise((ok, no) => navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lon: p.coords.longitude }), no, o));
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
const BLOCKED = standalone ? "Location is blocked for this Home Screen app. Delete its icon, open the site in Safari, tap AA, Website Settings, Location, Allow, then add it to the Home Screen again. Or just type a postcode."
  : "Location is blocked for this site. In Safari, tap AA in the address bar, then Website Settings, Location, Allow. Then reload.";
// A quick coarse fix first, then a precise one if that fails. The last position is kept so the page can show results at once next time.
const locate = async () => {
  if (!navigator.geolocation) throw new Error("This browser has no location.");
  let p;
  try { p = await getPos({ enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 }); }
  catch (e) {
    if (e.code === 1) throw new Error(BLOCKED);
    try { p = await getPos({ enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }); }
    catch (e2) { throw new Error(e2.code === 1 ? BLOCKED : "Could not get your location. Try again, or type a place or postcode."); }
  }
  S.lastLoc = p; save(); return p;
};
const openArea = a => { showTab("near"); window.scrollTo(0, 0); renderNear.show?.(a); };
const targetRow = (item, price, key) => {
  const badge = h("span", { class: "tag hot", hidden: true }, "Below your target"), update = () => { badge.hidden = !(item.target > 0 && price != null && price <= item.target); };
  const input = h("input", { inputmode: "decimal", placeholder: "1,500", value: item.target ? p3(item.target) : "", "aria-label": "Target price in euros per litre", onchange: e => { const v = num(e.target.value); item.target = v > 0 ? v : undefined; save(); update(); } });
  update(); return h("div", { class: "target" }, h("label", null, "Target €/l"), input, badge);
};
async function renderFav(kind = "areas") {
  const msg = h("div"), areasBox = h("div"), stBox = h("div"), addBox = h("div"), fuel = S.settings.fuel, areas = kind === "areas", box = $(areas ? "#tab-areas" : "#tab-sts"), again = () => renderFav(kind);
  box.replaceChildren(...[h("div", { class: "row between" }, h("h2", { style: "margin:8px 0" }, areas ? "Saved areas" : "Saved petrol stations"), h("button", { onclick: again }, "Refresh")),
    h("p", { class: "note", style: "margin-top:0" }, areas ? "Tap a place for its cheapest stations. Set a target price and the place is marked when it drops to it." : "Tap the star on any station in Around me, Areas or Austria to save it here. Set a target price and it is marked when it drops to it."), msg, areas ? areasBox : stBox, areas ? addBox : null].filter(Boolean));
  if (areas) renderAddPanels(addBox);
  const areaRes = areas ? await Promise.allSettled(S.areas.map(a => api.stationsAround(a.lat, a.lon))) : [];
  const stRes = areas ? [] : await Promise.allSettled(S.stations.map(s => api.stationsAround(s.lat, s.lon, true)));
  const firstErr = [...areaRes, ...stRes].find(r => r.status === "rejected"); if (firstErr) fail(msg, firstErr.reason);
  if (S.settings.fuel !== fuel) return;
  const sorted = r => r.status === "fulfilled" ? [...r.value].sort((a, b) => a.price - b.price) : [];
  const prices = [...areaRes.map(r => sorted(r)[0]?.price), ...stRes.map((r, i) => r.status === "fulfilled" ? r.value.find(x => x.id === S.stations[i].id)?.price : null)].filter(x => x != null), lowest = prices.length ? Math.min(...prices) : null;
  const place = (title, item, key, best, body, remove, list) => {
    const k = `${key}:${fuel}`; if (best) rec(k, best.price);
    return h("section", { class: "place" }, h("div", { class: "row", style: "padding:0 4px 0 8px" }, h("div", { class: "grow" }, h("h3", null, title), h("div", { class: "sub" }, best ? trend(k, best.price) : "")), spark(k), h("button", { class: "ghost", "aria-label": "Remove " + title, onclick: remove }, "✕")),
      body, best ? targetRow(item, best.price, k) : null);
  };
  if (areas) areasBox.replaceChildren(...(S.areas.length ? S.areas.map((a, i) => {
    const list = sorted(areaRes[i]), best = list[0];
    return place(a.name, a, "area:" + a.name, best, best ? h("div", { class: "board", style: "border-top:0" }, stRow(best, { best: best.price === lowest, tags: best.price === lowest ? [["Cheapest of your saved", 1]] : [], sub: list.length > 1 ? `Next ${p3(list[1].price)}` : "" }),
      h("div", { class: "actions", style: "margin:0 8px 8px" }, h("button", { onclick: () => openArea(a) }, "All stations around here"))) : h("p", { class: "note" }, areaRes[i].status === "rejected" ? "No answer from the price service." : "No open station with a price here."),
      () => { S.areas.splice(i, 1); save(); again(); });
  }) : [h("p", { class: "note" }, "No areas yet. Add one below.")]));
  if (!areas) stBox.replaceChildren(...(S.stations.length ? S.stations.map((s, i) => {
    const cur = stRes[i].status === "fulfilled" ? stRes[i].value.find(x => x.id === s.id) : null;
    return place(s.name, s, "st:" + s.id, cur, cur ? h("div", { class: "board", style: "border-top:0" }, stRow({ ...s, ...cur }, { best: cur.price === lowest, afterStar: again, sub: cur.price === lowest ? "" : "+" + p3(cur.price - lowest) + " vs cheapest" })) : h("div", { class: "note" }, stationLine(s) + ". " + (stRes[i].status === "rejected" ? "No answer from the price service." : "No price for this fuel right now.")),
      () => { S.stations.splice(i, 1); save(); again(); });
  }) : [h("p", { class: "note" }, "No stations yet. Open any station and tap the star.")]));
}
refreshers.areas = () => renderFav("areas");
refreshers.sts = () => renderFav("sts");

function renderAddPanels(box) {
  const out = h("div"), input = h("input", { placeholder: "Town or postcode, e.g. 3400 or Korneuburg", "aria-label": "Area name", enterkeyhint: "search" });
  const add = async () => {
    const q = input.value.trim(); if (!q) return; status(out, "Searching…");
    try {
      const res = await api.geocode(q, "AT"); if (!res.length) return status(out, "No place found for “" + q + "” in Austria.", true);
      out.replaceChildren(h("div", { class: "panel" }, h("div", { class: "sub" }, "Pick the place:"), res.map(r => h("div", { class: "row", style: "margin-top:6px" }, h("span", { class: "grow" }, r.label), h("button", { onclick: () => { S.areas.push({ name: r.name, lat: r.lat, lon: r.lon }); save(); renderFav("areas"); } }, "Save")))));
    } catch (e) { fail(out, e); }
  };
  input.addEventListener("keydown", e => { if (e.key === "Enter") add(); });
  const sg = suggest(input, r => { S.areas.push({ name: r.name, lat: r.lat, lon: r.lon }); save(); renderFav("areas"); });
  box.replaceChildren(h("details", { class: "add" }, h("summary", null, "Add an area"), h("div", { class: "row" }, input, h("button", { class: "primary", onclick: add }, "Add")), sg, out));
}

// Suggestions under a text box while typing. Returns the list to place under the box; onPick gets the chosen place.
function suggest(input, onPick) {
  const box = h("div", { class: "sugg", hidden: true }); let n = 0, timer;
  const hide = () => { n++; clearTimeout(timer); box.hidden = true; box.replaceChildren(); };
  input.addEventListener("input", e => {
    if (e.isTrusted === false) return;
    clearTimeout(timer); const q = input.value.trim(), id = ++n;
    if (q.length < 2 || /^\d+$/.test(q)) { box.hidden = true; box.replaceChildren(); return; }
    timer = setTimeout(async () => {
      try {
        const list = await api.suggest(q, S.settings.country); if (id !== n) return;
        box.replaceChildren(...list.map(r => h("button", { type: "button", onmousedown: e => e.preventDefault(), onclick: () => { hide(); onPick(r); } }, h("b", null, r.name), h("span", { class: "sub" }, r.label.slice(r.name.length)))));
        box.hidden = !list.length;
      } catch { /* suggestions are optional */ }
    }, 250);
  });
  input.addEventListener("keydown", e => { if (e.key === "Enter") hide(); });
  return box;
}

// ---------- nearby ----------
const nearBox = $("#tab-near");
const COUNTRIES = { AT: "Austria", DE: "Germany", CH: "Switzerland", IT: "Italy", SI: "Slovenia", CZ: "Czechia", SK: "Slovakia", HU: "Hungary", LI: "Liechtenstein", "": "Anywhere" };
// Vienna: postcode 1DD0 is district DD. Bordering districts, for searches limited to one Bezirk and its neighbours.
const ADJ = { 1: [2, 3, 4, 5, 6, 7, 8, 9], 2: [1, 3, 9, 11, 20, 21, 22], 3: [1, 2, 4, 10, 11], 4: [1, 3, 5, 10], 5: [1, 4, 6, 10, 12, 13], 6: [1, 5, 7, 15], 7: [1, 6, 8, 15, 16], 8: [1, 7, 9, 16, 17, 18], 9: [1, 2, 8, 18, 19, 20],
  10: [3, 4, 5, 11, 12, 23], 11: [2, 3, 10, 22, 23], 12: [5, 10, 13, 14, 15, 23], 13: [12, 14, 23], 14: [13, 15, 16, 17, 12], 15: [6, 7, 12, 14, 16], 16: [7, 8, 14, 15, 17], 17: [8, 16, 18, 19, 14],
  18: [8, 9, 17, 19], 19: [9, 17, 18, 20, 21], 20: [2, 9, 19, 21], 21: [2, 19, 20, 22], 22: [2, 11, 21], 23: [10, 11, 12, 13] };
const viennaPc = d => "1" + String(d).padStart(2, "0") + "0";
const ROAD = 1.35;
// Total cost of buying L litres at s, starting from the search point and driving there and back.
const tripCost = (s, L) => { const km = 2 * (s.dh ?? s.d) * ROAD; return L * s.price + km * S.car.cons / 100 * s.price + km / 50 * (S.car.timeValue || 0); };
function renderNear() {
  let cur = null, last = null, sort = "value", only24 = false, nb = true;
  const out = h("div"), list = h("div"), chips = h("div", { class: "chips" }), verdict = h("div");
  const radius = h("select", { "aria-label": "Radius", onchange: () => last && run(...last) }, [3, 5, 10, 20, 30, 50].map(r => h("option", { value: r, selected: r === 10 }, r + " km")));
  const where = h("input", { placeholder: "Place or postcode, e.g. 3400 or 1210", "aria-label": "Place or postcode", autocomplete: "off", enterkeyhint: "search" });
  const country = h("select", { "aria-label": "Country", onchange: e => { S.settings.country = e.target.value; save(); } }, Object.entries(COUNTRIES).map(([k, v]) => h("option", { value: k, selected: k === S.settings.country }, v)));
  const litres = h("input", { value: String(S.calc.litres).replace(".", ","), inputmode: "decimal", "aria-label": "Litres to buy", style: "width:84px;min-height:36px;padding:4px 8px", oninput: e => { const v = num(e.target.value); if (v > 0) { S.calc.litres = v; save(); draw(); } } });
  const homeIn = h("input", { placeholder: "Your home postcode, e.g. 3400", "aria-label": "Home place or postcode", autocomplete: "off", enterkeyhint: "done", style: "flex:1;min-width:0" });
  const setHome = async () => {
    const t = homeIn.value.trim(); if (!t) return;
    try {
      const f = await api.geocode(t, "AT");
      if (!f.length) return status(out, `Could not find "${t}" in Austria.`, true);
      S.home = { name: f[0].label, lat: f[0].lat, lon: f[0].lon }; save(); homeIn.value = ""; if (last) run(...last);
    } catch (e) { fail(out, e); }
  };
  const drawChips = () => chips.replaceChildren(...[h("button", { "aria-pressed": String(sort === "value"), onclick: () => { sort = "value"; draw(); } }, "Best value"), h("button", { "aria-pressed": String(sort === "price"), onclick: () => { sort = "price"; draw(); } }, "Cheapest first"), h("button", { "aria-pressed": String(sort === "dist"), onclick: () => { sort = "dist"; draw(); } }, "Nearest first"), h("button", { "aria-pressed": String(only24), onclick: () => { only24 = !only24; draw(); } }, "Open 24 h"),
    cur?.district ? h("button", { "aria-pressed": String(nb), onclick: () => { nb = !nb; filter(); draw(); } }, "With neighbouring districts") : null].filter(Boolean));
  function filter() {
    if (!cur) return;
    const d = cur.district; let rows = cur.all;
    if (d) { const ok = new Set([d, ...(nb ? ADJ[d] || [] : [])].map(viennaPc)); rows = rows.filter(s => ok.has(s.postal)); cur.note = `District ${d} (${viennaPc(d)})` + (nb ? `, with neighbouring districts ${(ADJ[d] || []).join(", ")}` : ""); cur.widened = false; }
    else { const r = +radius.value; rows = rows.filter(s => s.d <= r); cur.widened = !rows.length; if (cur.widened) rows = [...cur.all].sort((a, b) => a.d - b.d).slice(0, 5); cur.note = ""; }
    cur.rows = rows; cur.pool = d ? rows : cur.all;
  }
  function draw() {
    drawChips(); verdict.replaceChildren(); if (!cur) return list.replaceChildren();
    status(out, cur.widened ? `Nothing within ${radius.value} km, so these are the 5 nearest.` : cur.district && !cur.rows.length ? "No station with a price in these districts." : "");
    if (cur.label) out.prepend(h("div", { class: "row between", style: "margin:8px 0" }, h("div", { class: "sub grow" }, "Around " + cur.label + (cur.note ? ". " + cur.note : "")), h("button", { onclick: e => { const me = cur.me; if (!S.areas.some(a => a.name === me.name)) { S.areas.push({ name: me.name, lat: me.lat, lon: me.lon }); save(); } e.target.textContent = "Saved"; e.target.disabled = true; } }, "Save area")));
    const isOpen = s => s.open !== false, bAll = only24 ? cur.rows.filter(open24) : cur.rows, pAll = only24 ? cur.pool.filter(open24) : cur.pool;
    const base = bAll.filter(isOpen), pool = pAll.filter(isOpen), shut = [...bAll.filter(s => !isOpen(s))].sort((a, b) => a.d - b.d).slice(0, 8);
    const shutList = shut.length ? [h("h2", { style: "font-size:20px" }, "Closed right now"), h("div", { class: "board" }, shut.map(s => stRow(s, { sub: `${p1(s.dh ?? s.d)} km` })))] : [];
    if (!pool.length) return list.replaceChildren(h("p", { class: "note" }, only24 ? "No open 24-hour station in this list." : "No open station in this list."), ...shutList);
    const L = S.calc.litres, H = cur.home, dd = s => s.dh ?? s.d, typed = cur.label && cur.label !== "your last known position";
    const hb = H && [...H.st].sort((a, b) => tripCost(a, L) - tripCost(b, L))[0];
    const nearest = hb || [...pool].sort((a, b) => a.d - b.d)[0], cheapest = [...pool].sort((a, b) => a.price - b.price)[0], value = [...pool].sort((a, b) => tripCost(a, L) - tripCost(b, L))[0];
    const gain = s => tripCost(nearest, L) - tripCost(s, L);
    const rows = [...base].sort((a, b) => sort === "price" ? a.price - b.price || a.d - b.d : sort === "dist" ? a.d - b.d : tripCost(a, L) - tripCost(b, L));
    const far = pool.filter(s => !base.includes(s) && gain(s) > 0.5).sort((a, b) => gain(b) - gain(a)).slice(0, 5);
    const row = (s, i) => {
      const g = gain(s), km = dd(s), min = Math.round(km * ROAD / 50 * 60);
      const worth = s.open === false ? null : s === nearest ? h("span", { class: "worth even" }, H ? "Your usual fill-up" : "Closest")
        : g >= 2 ? h("span", { class: "worth yes" }, `Worth it: saves ${p2(g)} €`) : g > 0.05 ? h("span", { class: "worth even" }, `Small saving: ${p2(g)} €`) : g < -0.05 ? h("span", { class: "worth no" }, `Not worth it: costs ${p2(-g)} € more`) : h("span", { class: "worth even" }, "About the same");
      return stRow(s, { rank: i + 1, best: s === value, driveMin: min, worth, tags: [s === value ? ["Best value", 1] : null, s === cheapest ? ["Cheapest"] : null].filter(Boolean), sub: `${p1(km)} km${H ? " from home" : ""}, about ${min} min` });
    };
    const litresRow = h("div", { class: "row", style: "margin:-4px 0 6px" }, h("label", { style: "margin:0" }, "Litres you will buy"), litres);
    const homeNote = !typed ? null : h("div", { class: "panel" }, h("div", { class: "sub" }, S.home ? `Compared with filling up at ${S.home.name}.` : H ? "Compared with your last known location. Set a home postcode to be exact." : "Enter your home postcode to see what you save versus filling up at home."),
      h("div", { class: "row", style: "margin-top:8px" }, homeIn, h("button", { onclick: setHome }, S.home ? "Change home" : "Set home")));
    if (H) {
      const away = pool.filter(s => !H.st.some(x => x.id === s.id)), v = [...(away.length ? away : pool)].sort((x, y) => tripCost(x, L) - tripCost(y, L))[0], g = gain(v), good = g > 0.005, fuelSave = L * (hb.price - v.price), drive = fuelSave - g;
      verdict.replaceChildren(h("div", { class: "panel" }, scaleBox(g, good ? `The drive to ${v.city} saves ${p2(g)} € net` : `Fill up at home: the drive to ${v.city} would not pay`),
        h("div", { class: "sub", style: "margin-top:8px" }, "At home"), h("div", { class: "board" }, stRow(hb, { sub: `${p1(hb.dh)} km from home` })),
        h("div", { class: "sub", style: "margin-top:8px" }, "There"), h("div", { class: "board" }, stRow(v, { sub: `${p1(v.dh)} km from home` })),
        h("p", { class: "note" }, `On ${p0(L)} l the fuel is ${p2(Math.abs(fuelSave))} € ${fuelSave >= 0 ? "cheaper" : "dearer"}, the extra driving costs ${p2(drive)} €, so you ${good ? "save" : "lose"} ${p2(Math.abs(g))} € net.`)), ...[litresRow, homeNote].filter(Boolean));
    } else verdict.replaceChildren(h("div", { class: "panel" }, scaleBox(value === nearest ? 0 : gain(value), value === nearest ? "Not worth driving further" : `${value.name}, ${value.city}: saves ${p2(gain(value))} € net`),
      h("p", { class: "note", style: "margin:0 0 8px" }, value === nearest ? `${nearest.name} in ${nearest.city} is the nearest station and also the best value. Driving further does not pay.`
        : `${p1(value.d)} km away. After the fuel for the drive there and back it saves ${p2(gain(value))} € on ${p0(L)} l, compared with the nearest station (${nearest.city}).`),
      h("div", { class: "board" }, stRow(value, { sub: `${p1(dd(value))} km` }))), ...[litresRow, homeNote].filter(Boolean));
    list.replaceChildren(h("div", { class: "board" }, rows.slice(0, 12).map(row)),
      ...(far.length ? [h("h2", { style: "font-size:20px" }, "Further away, still worth the ride"), h("div", { class: "board" }, far.map((s, i) => row(s, rows.slice(0, 12).length + i)))] : []), ...shutList);
  }
  // Show the stations around a point. label is set when the point came from a typed place; district when it was a Vienna postcode.
  let runId = 0;
  const run = async (me, label, cc = "AT", district = 0) => {
    const id = ++runId; cur = null; last = [me, label, cc, district]; list.replaceChildren(); verdict.replaceChildren(); out.replaceChildren(); drawChips();
    try {
      if (cc !== "AT") return status(out, `Found ${label}. Fuel prices are only available for Austria at the moment.`);
      status(out, "Loading prices…");
      const all = (await api.stationsWithin(me.lat, me.lon, district ? 9 : Math.max(30, +radius.value), true)).map(s => ({ ...s, d: haversineKm(me.lat, me.lon, s.lat, s.lon) }));
      if (id !== runId) return;   // a newer search started while this one was loading
      let home = null;
      const b = label && label !== "your last known position" ? (S.home || S.lastLoc) : null;
      if (b && haversineKm(b.lat, b.lon, me.lat, me.lon) > 1.5) {
        try {
          const st = (await api.stationsWithin(b.lat, b.lon, 8)).map(s => { const d = haversineKm(b.lat, b.lon, s.lat, s.lon); return { ...s, d, dh: d }; });
          if (id !== runId) return;
          all.forEach(s => { s.dh = haversineKm(b.lat, b.lon, s.lat, s.lon); });
          if (st.length) home = { st, label: S.home ? S.home.name : "your last location" };
        } catch { /* compare without home */ }
      }
      cur = { all, me, label, district, rows: [], home }; filter(); draw();
    } catch (e) { fail(out, e); }
  };
  const go = async (typed, tapped) => {
    cur = null; list.replaceChildren(); verdict.replaceChildren(); status(out, typed ? "Finding that place…" : "Finding you… Tap Allow if your browser asks for your location.");
    try {
      if (!typed) {
        const prev = S.lastLoc; if (prev) run(prev, "your last known position");
        const fix = await locate(); return run(fix, "");
      }
      const found = await api.geocode(typed, S.settings.country);
      if (!found.length) return status(out, `Could not find "${typed}"${S.settings.country ? " in " + COUNTRIES[S.settings.country] : ""}. Try a town name or a postcode, or change the country.`, true);
      if (found[0].fuzzy && found[0].dist > 1) return out.replaceChildren(h("div", { class: "panel" }, h("div", { class: "sub" }, `No exact match for “${typed}”. Did you mean:`),
        found.map(r => h("div", { class: "row", style: "margin-top:6px" }, h("span", { class: "grow" }, r.label), h("button", { onclick: () => { where.value = r.name; run(r, r.label, r.cc || "AT"); } }, "Show")))));
      const cc = found[0].cc || S.settings.country || "AT", m = /^1(\d\d)0$/.exec(typed.trim());
      run(found[0], found[0].fuzzy ? `${found[0].label} (closest match for “${typed}”)` : found[0].label, cc, m && cc === "AT" && ADJ[+m[1]] ? +m[1] : 0);
    } catch (e) {
      if (e.message === BLOCKED && !tapped) return status(out, "Tap Use my location to share where you are. Or type a postcode.");
      fail(out, e); if (e.message === BLOCKED) out.append(h("div", { class: "actions" }, h("button", { class: "primary", onclick: () => location.reload() }, "Reload page"))); }
  };
  const sugg = suggest(where, r => { where.value = r.name; out.replaceChildren(); run(r, r.label, r.cc || "AT"); });
  const search = () => { const t = where.value.trim(); if (t) go(t); else status(out, "Type a place or postcode first, or tap Use my location.", true); };
  where.addEventListener("keydown", e => { if (e.key === "Enter") search(); });
  drawChips();
  nearBox.replaceChildren(h("h2", { style: "margin-top:8px" }, "Stations near you"), h("div", { class: "row" }, where, h("button", { class: "primary", onclick: () => { search(); sugg.replaceChildren(); sugg.hidden = true; } }, "Search")), sugg,
    h("div", { class: "row", style: "margin-top:8px" }, h("div", { class: "grow" }, country), h("div", { style: "flex:0 0 100px" }, radius)), h("div", { class: "actions" }, h("button", { class: "primary", onclick: () => go("", true) }, "Use my location")), chips, out, verdict, list);
  // Used by the Saved tab: tapping an area jumps here with its stations.
  renderNear.auto = () => go("", false);
  renderNear.show = a => { where.value = a.name; run(a, a.name, "AT"); };
}

// ---------- all of Austria ----------
const atBox = $("#tab-at");
const STATE_NAMES = { 1: "Burgenland", 2: "Kärnten", 3: "Niederösterreich", 4: "Oberösterreich", 5: "Salzburg", 6: "Steiermark", 7: "Tirol", 8: "Vorarlberg", 9: "Wien" };
function renderAt() {
  const fuel = S.settings.fuel, hero = h("div"), out = h("div"), statesBox = h("div"), listHead = h("div"), list = h("div"), chips = h("div", { class: "chips" });
  let data = null, pick = 0, only24 = false;
  const draw = () => {
    if (!data) return;
    const best = data.top[0], k = "at:" + fuel;
    hero.replaceChildren(h("div", { class: "pylon" }, h("div", { class: "pylon-h" }, FUELS[fuel], h("span", null, "cheapest in Austria")),
      h("div", { class: "pylon-b" }, pr(best.price, true), h("h3", null, best.name), h("div", { class: "sub" }, stationLine(best)),
        h("div", { class: "row" }, h("div", { class: "grow sub" }, trend(k, best.price) || "Checked " + new Date(data.at).toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit", timeZone: TZ })), spark(k), h("a", { class: "btn go", href: mapsLink(best), target: "_blank", rel: "noopener" }, "Directions")))));
    const lo = Math.min(...data.states.map(s => s.list[0].price)), hi = Math.max(...data.states.map(s => s.list[0].price));
    statesBox.replaceChildren(h("h2", null, "Cheapest by state"), h("div", { class: "states" }, [...data.states].sort((a, b) => a.list[0].price - b.list[0].price).map(s => h("button", { class: "state", "aria-pressed": String(pick === s.code), onclick: () => { pick = pick === s.code ? 0 : s.code; draw(); } },
      h("span", null, s.name), h("span", { class: "bar" }, h("i", { style: `width:${Math.round(30 + 70 * (1 - (s.list[0].price - lo) / (hi - lo || 1)))}%` })), pr(s.list[0].price)))));
    const st = data.states.find(s => s.code === pick), rows = (st ? st.list : data.top).filter(s => !only24 || open24(s)), top = rows[0];
    chips.replaceChildren(h("button", { "aria-pressed": String(only24), onclick: () => { only24 = !only24; draw(); } }, "Open 24 h"), pick ? h("button", { "aria-pressed": "false", onclick: () => { pick = 0; draw(); } }, "Show all of Austria") : null);
    listHead.replaceChildren(h("h2", null, st ? `Cheapest in ${st.name}` : "Top 20 in Austria"));
    list.replaceChildren(rows.length ? h("div", { class: "board" }, rows.slice(0, st ? 10 : 20).map((s, i) => stRow(s, { rank: i + 1, best: s === top, sub: i > 0 ? `+${p3(s.price - top.price)}` : "" }))) : h("p", { class: "note" }, "No 24-hour station in this list."));
  };
  const load = async () => {
    hero.replaceChildren(); statesBox.replaceChildren(); list.replaceChildren(); listHead.replaceChildren(); status(out, "Checking all of Austria…");
    try {
      const d = await api.austriaBoard(fuel);
      if (S.settings.fuel !== fuel) return;
      if (!d.top.length) return status(out, "No open station with a price found.");
      status(out, ""); data = d; rec("at:" + fuel, d.top[0].price); draw();
    } catch (e) { fail(out, e); }
  };
  atBox.replaceChildren(hero, h("p", { class: "note" }, noonNote()), out, statesBox, listHead, chips, list, h("div", { class: "actions" }, h("button", { onclick: () => { api.clear(); load(); } }, "Refresh")));
  load();
}
refreshers.at = renderAt;
refreshers.near = () => renderNear.auto();
// ---------- trip planner ----------
const tripBox = $("#tab-trip");
let tripMode = "trip";
const modeSeg = () => h("div", { class: "seg" }, [["trip", "Long trip"], ["calc", "Worth the detour?"]].map(([k, l]) => h("button", { "aria-pressed": String(tripMode === k), onclick: () => { tripMode = k; renderTrip(); } }, l)));
let trip = null;   // the routes found for the current From and To, and what was worked out for each
function renderTrip() {
  if (tripMode === "calc") return renderCalc();
  const c = S.car, t = S.trip, out = h("div"), result = h("div"), routesBox = h("div"), carBox = h("div", { hidden: !trip });
  const bind = (obj, key, o = {}) => { const i = h("input", { value: obj[key], inputmode: o.text ? "text" : "decimal", "aria-label": o.label }); i.addEventListener("input", () => { obj[key] = o.text ? i.value : (Number.isFinite(num(i.value)) ? num(i.value) : obj[key]); save(); }); return i; };
  const seg = (obj, key, opts) => { const box = h("div", { class: "seg" }); const draw = () => box.replaceChildren(...opts.map(([v, l]) => h("button", { "aria-pressed": String(obj[key] === v), onclick: () => { obj[key] = v; save(); draw(); } }, l))); draw(); return box; };
  const withSuggest = (label, input) => field(label, h("div", null, input, suggest(input, r => { input.value = r.name; input.dispatchEvent(new Event("input")); })));
  const tv = () => c.timeValue > 0 ? c.timeValue : 10;
  const fuelCost = i => { const b = trip.an[i]?.res.ranked[0]; return b ? { eur: trip.rts[i].km * c.cons / 100 * b.effPerL, best: b } : null; };
  const showResult = () => { const a = trip?.an[trip.sel]; if (a) renderResult(result, a.res, a.ctx); else result.replaceChildren(); };
  const drawRoutes = () => {
    if (!trip) return routesBox.replaceChildren();
    const fast = trip.rts[0], all = trip.rts.every((_, i) => fuelCost(i)), total = i => fuelCost(i).eur + trip.rts[i].min / 60 * tv();
    const bestI = all ? trip.rts.map((_, i) => i).sort((a, b) => total(a) - total(b))[0] : -1;
    routesBox.replaceChildren(...[h("h3", { style: "margin:14px 0 4px" }, trip.rts.length > 1 ? "Routes" : "Route"),
      ...trip.rts.map((r, i) => {
        const dm = r.min - fast.min, dk = r.km - fast.km, fc = fuelCost(i), f0 = fuelCost(0);
        let why = null;
        if (i > 0 && fc && f0) { const saved = f0.eur - fc.eur, net = saved - dm / 60 * tv(); why = scaleBox(net, net > 0.05 ? `Saves ${p2(net)} € after your time, ${p0(dm)} min more` : `${p2(Math.max(0, saved))} € cheaper fuel for ${p0(dm)} min more`); }
        return h("button", { class: "route", "aria-pressed": String(trip.sel === i), onclick: () => { trip.sel = i; drawRoutes(); showResult(); } },
          h("div", { class: "row between" }, h("b", null, hm(r.min)), i === 0 ? h("span", { class: "chip good" }, "Fastest") : h("span", { class: "sub" }, `+${p0(dm)} min`), i === bestI && trip.rts.length > 1 ? h("span", { class: "chip good" }, "Cheapest") : null),
          h("div", { class: "sub" }, `${p0(r.km)} km` + (r.via ? `, via ${r.via}` : "") + (i > 0 ? `, ${dk >= 0 ? "+" : "−"}${p0(Math.abs(dk))} km` : "")),
          fc ? h("div", { class: "sub" }, `Fuel for the trip about ${p0(fc.eur)} €, best stop ${fc.best.name}, ${fc.best.city}`) : null, why);
      }),
      trip.rts.length > 1 ? h("p", { class: "sub" }, `Fuel for the whole trip is priced at the best stop on each route. Your time counts at ${p0(tv())} € per hour${c.timeValue > 0 ? "" : " (set your own at the bottom)"}.`) : null].filter(Boolean));
  };
  const doSwap = () => { [t.from, t.to] = [t.to, t.from]; save(); const had = !!trip; trip = null; renderTrip(); if (had) tripBox.querySelector(".showroutes")?.click(); };
  const form = h("div", { class: "card" },
    withSuggest("From", bind(t, "from", { text: true, label: "From" })),
    h("div", { class: "swaprow" }, h("button", { class: "swap", "aria-label": "Swap start and destination", onclick: doSwap }, (() => { const e = svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }); e.append(svg("path", { d: "M8 4v16M8 20l-4-4M8 20l4-4M16 20V4M16 4l-4 4M16 4l4 4" })); return e; })())),
    withSuggest("To", bind(t, "to", { text: true, label: "To" })),
    h("div", { class: "actions" }, h("button", { class: "primary showroutes", onclick: () => showRoutes(out, drawRoutes, carBox, result, showResult) }, "Show routes"), h("button", { onclick: () => { t.from = ""; t.to = ""; save(); trip = null; renderTrip(); } }, "Clear")));
  carBox.append(h("h3", { style: "margin:18px 0 4px" }, "Your car and fuel"), h("div", { class: "card" },
    h("div", { class: "grid" }, field("Tank size (litres)", bind(c, "tankL", { label: "Tank size" })), field("Consumption (l/100 km)", bind(c, "cons", { label: "Consumption" })), field("Keep in reserve (litres)", bind(c, "reserveL", { label: "Reserve" }))),
    h("div", { style: "margin-top:10px" }, h("label", null, "Fuel in the tank now"), h("div", { class: "row" }, bind(c, "fuelValue", { label: "Fuel now" }), seg(c, "fuelKind", [["percent", "%"], ["litres", "litres"], ["range", "km range"]]))),
    h("div", { style: "margin-top:10px" }, h("label", null, "At the stop"), seg(c, "mode", [["full", "Fill the tank"], ["enough", "Just enough to arrive"]])),
    h("div", { class: "grid", style: "margin-top:10px" }, field("Max distance off the motorway (km)", bind(S.settings, "maxOff", { label: "Max distance" })), field("Value of your time (€ per hour)", bind(c, "timeValue", { label: "Time value" }))),
    h("div", { class: "actions" }, h("button", { class: "primary", onclick: () => findStops(out, drawRoutes, showResult, result) }, "Recalculate"))));
  tripBox.replaceChildren(modeSeg(), h("h2", { style: "margin-top:16px" }, "Plan a trip"), form, out, routesBox, result, carBox);
  drawRoutes(); showResult();
}

async function showRoutes(out, draw, carBox, result, showResult) {
  result.replaceChildren(); trip = null; draw(); const t = S.trip;
  try {
    status(out, "Finding your start and destination…");
    const pick = async name => { const r = await api.geocode(name); if (!r.length) throw new Error("No place found for “" + name + "”."); return r[0]; };
    const [from, to] = [await pick(t.from), await pick(t.to)];
    status(out, "Finding routes…"); const rts = await api.routes(from, to);
    trip = { from, to, rts, sel: 0, an: [] }; carBox.hidden = false; status(out, ""); draw();
  } catch (e) { fail(out, e); return; }
  findStops(out, draw, showResult, result);
}

// Prices along one route, then the best stops on it.
async function analyseRoute(i, out, tag) {
  const c = S.car, { from, to } = trip, rt = trip.rts[i], route = buildRoute(rt.coords);
  const pts = samplePoints(route, 15), lists = []; let done = 0, failed = 0, firstErr = null;
  const queue = [...pts];
  await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) { const q = queue.shift(); try { lists.push(await api.stationsAround(q.lat, q.lon)); } catch (e) { failed++; firstErr ||= e; } status(out, `${tag}Prices along the route: ${++done} of ${pts.length}…`); } }));
  if (failed === pts.length) throw firstErr;
  const stations = mergeStations(lists), tank = c.tankL;
  const p = { tankL: tank, consPer100: c.cons, fuelNowL: fuelLitres(c.fuelKind, c.fuelValue, { tankL: tank, consPer100: c.cons }), reserveL: c.reserveL, mode: c.mode, timeValueEurH: c.timeValue, maxOffKm: S.settings.maxOff };
  const short = shortlist(stations, route, p, 8), exact = {}, direct = { km: rt.km, min: rt.min }; let k = 0;
  await Promise.all(Array.from({ length: 2 }, async () => { while (k < short.length) { const s = short[k++]; status(out, `${tag}Checking exits: ${k} of ${short.length}…`); try { exact[s.id] = await api.via(from, s, to, direct); } catch { /* keep the estimate */ } } }));
  return { res: rank(stations, route, p, exact), ctx: { from, to, rt, p, route }, failed, n: pts.length };
}

let tripRun = 0;
async function findStops(out, draw, showResult, result) {
  const c = S.car; if (!trip) return status(out, "Show the routes first.", true);
  const id = ++tripRun, T = trip; T.an = []; result.replaceChildren();
  try {
    for (const [k, v] of [["tank size", c.tankL], ["consumption", c.cons], ["fuel now", c.fuelValue]]) if (!(v > 0)) throw new Error("Please enter a number for " + k + ".");
    const order = [T.sel, ...T.rts.map((_, i) => i).filter(i => i !== T.sel)];
    let anyFailed = false;
    for (const i of order) {
      const tag = T.rts.length > 1 ? `Route ${i + 1} of ${T.rts.length}. ` : "";
      const a = await analyseRoute(i, out, tag); if (id !== tripRun || trip !== T) return;
      T.an[i] = a; draw(); if (i === T.sel) showResult();
      if (a.failed) { anyFailed = true; status(out, `Some price lookups failed (${a.failed} of ${a.n}); results may miss stations.`); }
    }
    if (!anyFailed) status(out, "");
  } catch (e) { fail(out, e); }
}

function renderResult(box, res, ctx) {
  const { rt, p, from, to } = ctx, K = rt.km / res.totalKm, minAt = km => rt.min * km / res.totalKm, best = res.ranked[0];
  const head = h("div", { class: "card" }, h("div", { class: "sub" }, `${from.name} → ${to.name}: ${p0(rt.km)} km, ${hm(rt.min)}`),
    h("div", null, `Fuel now ${p1(p.fuelNowL)} l, about ${p0(p.fuelNowL / p.consPer100 * 100)} km of range. With ${p1(p.reserveL)} l reserve you can drive ${p0(res.lastReachableKm)} km before you must have filled up.`),
    res.noStopNeeded ? h("div", { class: "chip good", style: "margin-top:8px" }, "You can make it without stopping. A top-up is optional.") : null);
  const parts = [head];
  if (res.lastReachableKm <= 0.5 && !res.noStopNeeded) {
    head.replaceChildren(h("div", { class: "sub" }, `${from.name} → ${to.name}: ${p0(rt.km)} km, ${hm(rt.min)}`),
      h("div", { class: "verdict lv0" }, h("div", { class: "vt" }, "Fill up before you leave")),
      h("p", { style: "margin:10px 0 0" }, `Your tank holds ${p1(p.fuelNowL)} l, which is at or below your ${p1(p.reserveL)} l reserve, so you cannot drive any further. Fill up near ${from.name} first. If the fuel level is wrong, correct "Fuel in the tank now" below and tap Recalculate.`));
    box.replaceChildren(head); return;
  }
  if (!best) parts.push(h("div", { class: "status err" }, res.noStopNeeded ? "No station within your distance limit." : `No reachable station within ${S.settings.maxOff} km of the route. Raise the distance limit or fill up before you leave.`));
  else {
    const link = h("a", { class: "btn primary", href: `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(from.name)}&destination=${encodeURIComponent(to.name)}&waypoints=${best.lat},${best.lon}&travelmode=driving`, target: "_blank", rel: "noopener" }, "Route via this stop");
    const stopWorth = r => r.extraKm < 0.4 ? ["yes", "Right on your route"] : r.savingEur >= 2 ? ["yes", `Worth the detour: saves ${p2(r.savingEur)} €`] : r.savingEur >= 0.2 ? ["even", `Small saving: ${p2(r.savingEur)} €`] : ["no", "Not worth a detour unless you need fuel"];
    const bw = stopWorth(best);
    const mk = (r, n) => { const w = stopWorth(r); return stRow(r, { rank: n + 1, best: n === 0, driveMin: minAt(r.alongKm), worth: h("span", { class: "worth " + w[0] }, w[1]),
      sub: `Km ${p0(r.alongKm * K)}, detour ${r.exact ? "" : "~"}${p1(r.extraKm)} km, true price ${p3(r.effPerL)} €/l` }); };
    const more = res.ranked.slice(3, 8);
    parts.push(h("div", { class: "card best" }, h("h2", { style: "margin:0 0 8px" }, "Best places to fill up"),
      scaleBox(best.extraKm < 0.4 ? Math.max(best.savingEur, 0.5) : best.savingEur, bw[1]),
      h("div", { class: "board" }, res.ranked.slice(0, 3).map(mk)),
      h("p", { style: "margin:10px 0 6px" }, `Best stop: leave the motorway about km ${p0(best.alongKm * K)} of ${p0(rt.km)} (around ${hm(minAt(best.alongKm))} into the trip). `, best.exact ? "" : h("span", { class: "warn" }, "Detour is an estimate. "),
        `You arrive with ${p1(Math.max(0, best.arrivalL))} l and buy ${p1(best.buyL)} l, total ${p2(best.totalEur)} €.`),
      !best.finishes ? h("p", { class: "warn" }, "This trip is longer than one tank: you will need another stop after this one.") : null,
      h("div", { class: "actions" }, link),
      more.length ? h("details", { class: "more" }, h("summary", null, "More stops"), h("div", { class: "board" }, more.map((r, n) => mk(r, n + 3)))) : null));
    parts.push(h("h2", null, "Price along the route"), h("div", { class: "card" }, chart(res, ctx)),
      h("p", { class: "sub" }, "Each dot is a station. Height is the true price per litre (pump price plus the cost of the detour spread over the litres you buy). Shaded area: you can still get there on your fuel."));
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


// ---------- is a cheaper station worth the drive? ----------
function renderCalc() {
  const c = S.calc, out = h("div");
  const bind = (key, label, step) => { const i = h("input", { value: String(c[key]).replace(".", ","), inputmode: "decimal", "aria-label": label }); i.addEventListener("input", () => { const v = num(i.value); if (Number.isFinite(v)) { c[key] = v; save(); show(); } }); return field(label, i); };
  function show() {
    const cons = S.car.cons, tv = S.car.timeValue, gross = (c.here - c.there) * c.litres, fuelCost = c.km * cons / 100 * c.there, mins = c.km / 50 * 60, timeCost = mins / 60 * tv, net = gross - fuelCost - timeCost;
    const perKm = cons / 100 * c.there + tv / 50, breakEven = perKm > 0 && gross > 0 ? gross / perKm : 0;
    out.replaceChildren(h("div", { class: "panel" }, scaleBox(net, net > 0.005 ? `Saves ${p2(net)} €` : net > -0.005 ? "Break-even" : `Costs ${p2(-net)} € more`),
      h("div", { class: "sum" }, h("span", null, "Cheaper price on " + p1(c.litres) + " l"), h("span", null, p2(gross) + " €"), h("span", null, `Fuel for the extra ${p1(c.km)} km`), h("span", null, "−" + p2(fuelCost) + " €"),
        tv > 0 ? [h("span", null, `Your time, about ${p0(mins)} min`), h("span", null, "−" + p2(timeCost) + " €")] : null, h("b", null, "You keep"), h("b", null, p2(net) + " €")),
      h("p", { class: "sub", style: "margin:0" }, breakEven > 0 ? `Break-even: a detour of up to ${p1(breakEven)} km (there and back) still pays off.` : "The other station is not cheaper, so any detour costs you.")));
  }
  tripBox.replaceChildren(modeSeg(), h("h2", { style: "margin-top:16px" }, "Is the cheaper station worth the drive?"), h("div", { class: "panel" },
    h("div", { class: "grid" }, bind("litres", "Litres you will buy"), bind("km", "Extra driving, there and back (km)"), bind("here", "Price at the nearer station (€/l)"), bind("there", "Price at the cheaper station (€/l)")),
    h("p", { class: "sub", style: "margin:10px 0 0" }, `Uses your consumption (${p1(S.car.cons)} l/100 km) and time value from the Trip tab. Set them there.`)), out);
  show();
}

// ---------- more: settings and backup ----------
const moreBox = $("#tab-more");
function renderMore() {
  const s = S.settings, out = h("div"), box = h("textarea", { rows: 6, "aria-label": "Backup text", spellcheck: "false" });
  const maps = h("select", { "aria-label": "Directions app", onchange: e => { s.maps = e.target.value; save(); } }, [["apple", "Apple Maps"], ["google", "Google Maps"], ["waze", "Waze"]].map(([k, v]) => h("option", { value: k, selected: k === s.maps }, v)));
  const lang = h("select", { "aria-label": "Language", onchange: e => { s.lang = e.target.value; save(); location.reload(); } }, [["en", "English"], ["de", "Deutsch"]].map(([k, v]) => h("option", { value: k, selected: k === s.lang }, v)));
  const base = h("input", { value: s.ecBase, "aria-label": "Price service address", autocapitalize: "off", spellcheck: "false" });
  base.addEventListener("change", () => { s.ecBase = base.value.trim().replace(/\/$/, "") || DEFAULTS.settings.ecBase; save(); });
  const themes = h("div", { class: "themes" }), drawThemes = () => themes.replaceChildren(...Object.entries(THEMES).map(([k, [name, bg, acc]]) => h("button", { class: "swatch", "aria-pressed": String(s.theme === k), onclick: () => { s.theme = k; save(); applyTheme(); drawThemes(); } }, h("span", { class: "dots" }, h("i", { style: `background:${bg}` }), h("i", { style: `background:${acc}` })), name)));
  drawThemes();
  moreBox.replaceChildren(h("h2", { style: "margin-top:8px" }, "Colours"), h("div", { class: "panel" }, themes), h("h2", null, "General"), h("div", { class: "panel" }, field("Language", lang), h("div", { style: "height:10px" }), field("Directions open in", maps), h("div", { style: "height:10px" }), field("Price service address (change only if you use a proxy)", base),
    h("div", { class: "actions" }, h("button", { onclick: async () => { status(out, "Testing…"); try { const l = await api.stationsAround(48.2082, 16.3738); status(out, `Works: ${l.length} stations with a price near Vienna.`); } catch (e) { fail(out, e); } } }, "Test connection")), out),
    h("h2", null, "How Austrian prices work"), h("div", { class: "panel" }, h("p", { style: "margin:0 0 8px" }, "Stations may raise prices only once a day, at 12:00. They can lower them at any time. The rule is in force until the end of 2028."),
      h("p", { class: "sub", style: "margin:0" }, "Prices come from E-Control, the same source as the official Spritpreisrechner. Opening hours follow Austrian public holidays. Price history and the daily trend build up each time you open the app.")),
    h("h2", null, "Backup"), h("div", { class: "panel" }, h("p", { class: "sub", style: "margin-top:0" }, "Saved places, history and settings live in this browser. Copy the text to keep or move them."), box,
      h("div", { class: "actions" }, h("button", { onclick: () => { box.value = JSON.stringify(S, null, 1); } }, "Show backup"),
        h("button", { onclick: () => { try { S = merge(DEFAULTS, JSON.parse(box.value)); save(); applyTheme(); start(); } catch { status(out, "That text is not a valid backup.", true); } } }, "Restore from text"))),
    h("h2", null, "Version"), h("div", { class: "panel" }, h("p", { class: "sub", style: "margin-top:0" }, `You are on version ${VERSION}. If the app looks old, load the newest copy.`),
      h("div", { class: "actions" }, h("button", { class: "primary", onclick: reloadLatest }, "Load latest version"))),
    h("h2", null, "Reset"), h("div", { class: "panel" }, h("p", { class: "sub", style: "margin-top:0" }, "Delete everything saved on this device: places, stations, trip, car and settings. Show a backup first if you want to keep it."),
      h("div", { class: "actions" }, h("button", { class: "danger", onclick: () => { if (confirm(S.settings.lang === "de" ? "Alle gespeicherten Orte, Tankstellen, Fahrten und Einstellungen auf diesem Gerät löschen?" : "Delete all saved places, stations, trips and settings from this device?")) { try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ } location.reload(); } } }, "Reset everything"))));
}
function field(label, input) { return h("div", { class: "field" }, h("label", null, label), input); }
// Always fetch a fresh page: a new address skips Safari's cached copy of index.html.
const reloadLatest = () => { location.replace(location.pathname + "?r=" + Date.now()); };
async function checkUpdate() {
  try {
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" }); const v = (await r.json()).v;
    if (v && v !== VERSION) document.body.prepend(h("button", { class: "update", onclick: reloadLatest }, `New version ${v} is ready. Tap to update.`));
  } catch { /* offline: ignore */ }
}
checkUpdate();
function start() { drawFuel(); for (const t of Object.keys(loaded)) delete loaded[t]; renderNear(); renderTrip(); renderMore(); showTab(currentTab()); }
start();
startI18n(S.settings.lang);
