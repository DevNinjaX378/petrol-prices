// Pure logic for the Sprit app: geometry, parsing and the refuel strategy. No DOM, no network.
const R = 6371.0088, rad = d => d * Math.PI / 180;

export const haversineKm = (aLat, aLon, bLat, bLon) => {
  const h = Math.sin(rad(bLat - aLat) / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(rad(bLon - aLon) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

// coords: [[lon, lat], ...] as OSRM / GeoJSON give them.
export function buildRoute(coords) {
  const pts = coords.map(c => ({ lon: c[0], lat: c[1] })), cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + haversineKm(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon));
  return { pts, cum, totalKm: cum[cum.length - 1] };
}

// Nearest point of the route to a place: how far off it is and how far along the route it lies (both in km).
export function project(route, lat, lon) {
  const { pts, cum } = route, kx = 111.32 * Math.cos(rad(lat)), ky = 110.574;
  let best = Infinity, along = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = (pts[i].lon - lon) * kx, ay = (pts[i].lat - lat) * ky, dx = (pts[i + 1].lon - pts[i].lon) * kx, dy = (pts[i + 1].lat - pts[i].lat) * ky, len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0, d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best) { best = d; along = cum[i] + t * (cum[i + 1] - cum[i]); }
  }
  return { offKm: best, alongKm: along };
}

// Points every stepKm along the route (first and last included): where to ask for stations.
export function samplePoints(route, stepKm) {
  const out = [{ lat: route.pts[0].lat, lon: route.pts[0].lon, km: 0 }]; let next = stepKm;
  for (let i = 1; i < route.pts.length; i++) while (route.cum[i] >= next) {
    const f = (next - route.cum[i - 1]) / (route.cum[i] - route.cum[i - 1] || 1), a = route.pts[i - 1], b = route.pts[i];
    out.push({ lat: a.lat + f * (b.lat - a.lat), lon: a.lon + f * (b.lon - a.lon), km: next }); next += stepKm;
  }
  const e = route.pts[route.pts.length - 1]; out.push({ lat: e.lat, lon: e.lon, km: route.totalKm });
  return out;
}

// E-Control by-address reply -> stations that are open and have a price for the fuel.
export function parseStations(json, fuel = "SUP", keepClosed = false) {
  return (Array.isArray(json) ? json : []).map(s => {
    const p = (s.prices || []).find(x => x.fuelType === fuel && x.amount > 0), l = s.location || {};
    if (!p || (s.open === false && !keepClosed) || typeof l.latitude !== "number" || typeof l.longitude !== "number") return null;
    const o = s.offerInformation || {}, pay = s.paymentMethods || {}, ct = s.contact || {};
    return { id: s.id, name: (s.name || "Station").trim(), address: l.address || "", city: l.city || "", postal: l.postalCode || "", lat: l.latitude, lon: l.longitude, price: p.amount, open: s.open !== false,
      hours: (s.openingHours || []).map(x => ({ day: x.day, from: x.from, to: x.to })), tel: ct.telephone || "", web: ct.website || "", unattended: !!o.unattended, selfService: !!o.selfService,
      pay: { cash: !!pay.cash, debit: !!pay.debitCard, credit: !!pay.creditCard } };
  }).filter(Boolean);
}
export const mergeStations = lists => { const m = new Map(); for (const l of lists) for (const s of l) m.set(s.id, s); return [...m.values()]; };

// Litres in the tank from what the person types: litres, percent of the tank, or range in km.
export const fuelLitres = (kind, value, { tankL, consPer100 }) => Math.max(0, Math.min(tankL, kind === "percent" ? tankL * value / 100 : kind === "range" ? value * consPer100 / 100 : value));

const ROAD = 1.35, SLOW_KMH = 70;   // straight-line to road factor and speed on the way to a station

// Rough legs before the exact route via the station is known.
export const approxLegs = (route, st) => { const { offKm, alongKm } = project(route, st.lat, st.lon), d = offKm * ROAD;
  return { toKm: alongKm + d, afterKm: route.totalKm - alongKm + d, extraKm: 2 * d, extraMin: 2 * d / SLOW_KMH * 60, alongKm, offKm, exact: false }; };

// One station, one plan: what you arrive with, what you buy, and what the detour really costs.
// p: tankL, consPer100, fuelNowL, reserveL, mode "full" | "enough", timeValueEurH.
export function evaluate(st, legs, p, totalKm) {
  const c = p.consPer100 / 100, arrivalL = p.fuelNowL - legs.toKm * c, reachable = arrivalL >= p.reserveL - 1e-9;
  const needAfterL = legs.afterKm * c + p.reserveL, targetL = p.mode === "full" ? p.tankL : Math.min(p.tankL, needAfterL);
  const buyL = Math.max(0, Math.min(p.tankL, targetL) - Math.max(arrivalL, 0));
  const extraKm = Math.max(0, legs.extraKm ?? legs.toKm + legs.afterKm - totalKm), extraMin = Math.max(0, legs.extraMin ?? extraKm / SLOW_KMH * 60);
  const detourEur = extraKm * c * st.price + extraMin / 60 * (p.timeValueEurH || 0), fuelEur = st.price * buyL;
  return { ...st, ...legs, extraKm, extraMin, arrivalL, reachable, buyL, fuelEur, detourEur, totalEur: fuelEur + detourEur,
    effPerL: buyL > 0.5 ? st.price + detourEur / buyL : Infinity, afterFillRangeKm: (Math.min(p.tankL, Math.max(arrivalL, 0) + buyL)) / c, finishes: needAfterL <= p.tankL + 1e-9 };
}

// First pass on straight-line detours: keep the best n candidates (and always the reachable ones) for an exact route.
export function shortlist(stations, route, p, n = 10) {
  const rows = stations.map(s => ({ s, ev: evaluate(s, approxLegs(route, s), p, route.totalKm) })).filter(r => r.ev.reachable && r.ev.offKm <= (p.maxOffKm ?? 10) && r.ev.buyL > 0.5);
  return rows.sort((a, b) => a.ev.effPerL - b.ev.effPerL).slice(0, n).map(r => r.s);
}

// Final ranking. exact: id -> {toKm, afterKm, extraKm, extraMin} from a route via that station (optional).
export function rank(stations, route, p, exact = {}) {
  const total = route.totalKm, c = p.consPer100 / 100, rows = [];
  for (const s of stations) {
    const a = approxLegs(route, s), e = exact[s.id], legs = e ? { ...a, ...e, exact: true } : a;
    if (a.offKm > (p.maxOffKm ?? 10)) continue;
    rows.push(evaluate(s, legs, p, total));
  }
  const ok = rows.filter(r => r.reachable && Number.isFinite(r.effPerL)).sort((a, b) => a.effPerL - b.effPerL);
  const eff = ok.map(r => r.effPerL).sort((a, b) => a - b), median = eff.length ? eff[Math.floor(eff.length / 2)] : 0;
  for (const r of ok) r.savingEur = Math.max(0, (median - r.effPerL) * r.buyL);
  return { ranked: ok, unreachable: rows.filter(r => !r.reachable).sort((a, b) => a.alongKm - b.alongKm), median,
    lastReachableKm: Math.max(0, (p.fuelNowL - p.reserveL) / c), noStopNeeded: p.fuelNowL - total * c >= p.reserveL, totalKm: total };
}
