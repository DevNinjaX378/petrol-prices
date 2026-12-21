import assert from "node:assert/strict";
import { buildRoute, project, samplePoints, parseStations, mergeStations, fuelLitres, rank, shortlist, haversineKm } from "../core.js";

// Straight "motorway" Vienna -> Salzburg, 400 points.
const A = [16.3738, 48.2082], B = [13.055, 47.8095];
const coords = Array.from({ length: 401 }, (_, i) => [A[0] + (B[0] - A[0]) * i / 400, A[1] + (B[1] - A[1]) * i / 400]);
const route = buildRoute(coords);
assert.ok(route.totalKm > 240 && route.totalKm < 260, "route length " + route.totalKm);

// Place a station at km along the route, off by offKm to the north.
const at = (km, offKm, price, id, name) => { const f = km / route.totalKm, lat = A[1] + (B[1] - A[1]) * f + offKm / 110.574, lon = A[0] + (B[0] - A[0]) * f; return { id, name, address: "", city: "", postal: "", lat, lon, price, open: true }; };

const p = { tankL: 50, consPer100: 6, fuelNowL: 30, reserveL: 5, mode: "full", timeValueEurH: 0, maxOffKm: 10 };

// projection
const pr = project(route, at(100, 4, 1, 0).lat, at(100, 4, 1, 0).lon);
assert.ok(Math.abs(pr.alongKm - 100) < 1 && Math.abs(pr.offKm - 4) < 0.2, JSON.stringify(pr));

// sampling
const sp = samplePoints(route, 25);
assert.equal(sp[0].km, 0); assert.ok(Math.abs(sp.at(-1).km - route.totalKm) < 1e-6); assert.ok(sp.length >= 12);

// parsing and merging
const json = [{ id: 1, name: "A", open: true, location: { latitude: 48, longitude: 16, address: "x", city: "y", postalCode: "1" }, prices: [{ fuelType: "SUP", amount: 1.5 }] },
  { id: 2, name: "B", open: false, location: { latitude: 48, longitude: 16 }, prices: [{ fuelType: "SUP", amount: 1.4 }] },
  { id: 3, name: "C", open: true, location: { latitude: 48, longitude: 16 }, prices: [{ fuelType: "DIE", amount: 1.4 }] }];
assert.deepEqual(parseStations(json).map(s => s.id), [1]);
assert.equal(mergeStations([parseStations(json), parseStations(json)]).length, 1);
assert.equal(fuelLitres("percent", 50, p), 25); assert.equal(fuelLitres("range", 300, p), 18); assert.equal(fuelLitres("litres", 99, p), 50);

// 30 L at 6 L/100 km = 500 km range, route ~285 km: no stop needed, but a top-up is still ranked.
let r = rank([at(120, 0.2, 1.60, 1), at(130, 5, 1.45, 2)], route, p);
assert.equal(r.noStopNeeded, true);
// cheap station 5 km off beats the expensive one on the road (saves ~15 ct/L over ~30 L, detour ~ 0.9 L)
assert.equal(r.ranked[0].id, 2, "cheap detour wins with free time");
// if time is worth a lot, the detour loses
r = rank([at(120, 0.2, 1.60, 1), at(130, 5, 1.45, 2)], route, { ...p, timeValueEurH: 120 });
assert.equal(r.ranked[0].id, 1, "expensive time prefers the motorway station");
// exact legs override the guess
r = rank([at(130, 5, 1.45, 2)], route, p, { 2: { toKm: 140, afterKm: 160, extraKm: 15, extraMin: 15 } });
assert.equal(r.ranked[0].exact, true); assert.equal(Math.round(r.ranked[0].extraKm), 15);

// low fuel: 10 L = 166 km range, reserve 5 L -> last reachable 83 km. A station at 200 km is unreachable.
const low = { ...p, fuelNowL: 10 };
r = rank([at(60, 0.1, 1.7, 1), at(200, 0.1, 1.3, 2)], route, low);
assert.deepEqual(r.ranked.map(x => x.id), [1]); assert.deepEqual(r.unreachable.map(x => x.id), [2]);
assert.ok(Math.abs(r.lastReachableKm - 83.3) < 0.2); assert.equal(r.noStopNeeded, false);
// buying: arrive with 10 - 60*.06 = 6.4 L, fill to 50 -> 43.6 L
assert.ok(Math.abs(r.ranked[0].buyL - 43.6) < 0.3, "buyL " + r.ranked[0].buyL);

// "enough" mode buys only what is needed to finish with the reserve
r = rank([at(60, 0.1, 1.7, 1)], route, { ...low, mode: "enough" });
const need = (route.totalKm - 60) * 0.06 + 5 - (10 - 60 * 0.06);
assert.ok(Math.abs(r.ranked[0].buyL - need) < 0.5, `${r.ranked[0].buyL} vs ${need}`);

// far-off stations are dropped; shortlist keeps the best few
r = rank([at(100, 12, 1.0, 9)], route, p); assert.equal(r.ranked.length, 0);
assert.ok(shortlist([at(100, 1, 1.5, 1), at(110, 1, 1.4, 2), at(120, 1, 1.6, 3)], route, p, 2).length === 2);
assert.ok(haversineKm(48.2082, 16.3738, 47.8095, 13.055) > 250);
console.log("core tests ok");
