// Tests voor gebouwen.js (de lens). Draaien: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import * as L from "../logic.js";
import * as G from "../gebouwen.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const g = G.decodeGebouwen(gunzipSync(readFileSync(root + "data/gebouwen.bin.gz")));
const grid = G.buildGrid(g);

test("gebouwen: decoder leest kop en kolommen", () => {
  assert.equal(g.n, 977795);
  let w = 0; for (let i = 0; i < g.n; i++) w += g.woningen[i];
  assert.equal(w, 1802021);
  const [lon0, lat0, lon1, lat1] = g.bbox;
  assert.ok(lon0 > 3.5 && lon1 < 5.5 && lat0 > 51.5 && lat1 < 52.5, "bbox in Zuid-Holland");
  for (let i = 0; i < g.n; i += 997) {
    assert.ok(g.lon[i] >= lon0 - 1e-9 && g.lon[i] <= lon1 + 1e-9);
    assert.ok(g.bomen[i] <= 255 && g.woningen[i] > 0);
  }
});

test("gebouwen: decoder op een zelfgemaakte buffer", () => {
  const n = 2, buf = new ArrayBuffer(40 + 13 * n), dv = new DataView(buf);
  [71, 66, 48, 49].forEach((c, i) => dv.setUint8(i, c));            // 'GB01'
  dv.setUint32(4, n, true);
  [4, 52, 5, 53].forEach((v, i) => dv.setFloat64(8 + 8 * i, v, true));
  const col = (k, vals) => new Uint16Array(buf, 40 + k * 2 * n, n).set(vals);
  col(0, [0, 65535]); col(1, [65535, 0]); col(2, [300, 65535]); col(3, [100, 65535]); col(4, [3, 1]); col(5, [7, 8]);
  new Uint8Array(buf, 40 + 12 * n, n).set([5, 255]);
  const d = G.decodeGebouwen(buf);
  assert.deepEqual([d.lon[0], d.lat[0], d.lon[1], d.lat[1]], [4, 53, 5, 52]);
  assert.deepEqual([...d.kroon], [300, 65535]);
  assert.deepEqual([...d.bomen], [5, 255]);
  assert.deepEqual([...d.buurt], [7, 8]);
  assert.throws(() => G.decodeGebouwen(new ArrayBuffer(40)));
});

test("lens: grote cirkel bevat alle woningen; waarheidstabel uit gebouwen", () => {
  const tab = new Float64Array(L.NCODE);
  const r = G.countCircle(g, grid, 4.5, 52.0, 500000, L.DEFAULTS, tab);
  assert.equal(r.woningen, 1802021);
  assert.equal(r.gebouwen, g.n);
  const got = {};
  for (const row of L.truthTable(tab)) got[row.key] = row.aantal;
  assert.deepEqual(got, {
    "000": 173743, "001": 90548, "010": 531, "011": 478, "100": 918806, "101": 585581,
    "110": 11303, "111": 20401, "?00": 429, "?01": 196, "?10": 5,
  });
  assert.equal(L.evaluate(tab, "EN").waar, 20401);
});

test("lens: rasterindex geeft hetzelfde als alles langslopen", () => {
  const places = [[4.4777, 51.9225, 800], [4.3007, 52.0705, 1500], [4.4970, 52.1600, 300], [4.6, 51.8, 3000], [4.40, 52.00, 50], [3.0, 51.0, 1000]];
  for (const [lon, lat, rad] of places) {
    const a = new Float64Array(L.NCODE), b = new Float64Array(L.NCODE);
    const thr = { bomen: 2, kroon: 20, afstand: 400 };
    const ra = G.countCircle(g, grid, lon, lat, rad, thr, a);
    const rb = G.countCircle(g, null, lon, lat, rad, thr, b);
    assert.deepEqual(ra, rb, `${lon},${lat},${rad}`);
    assert.deepEqual([...a], [...b]);
  }
});

test("lens: ook bij een grote straal precies gelijk aan haversine voor elk gebouw", () => {
  for (const [lon, lat, rad] of [[4.45, 52.0, 17863], [4.3215, 52.0935, 40000], [4.6, 51.85, 5000]]) {
    let geb = 0, won = 0;
    for (let i = 0; i < g.n; i++) if (G.haversine(lon, lat, g.lon[i], g.lat[i]) <= rad) { geb++; won += g.woningen[i]; }
    assert.deepEqual(G.countCircle(g, grid, lon, lat, rad, L.DEFAULTS), { gebouwen: geb, woningen: won }, `${lon},${lat},${rad}`);
  }
});

test("lens: cirkel in meters (haversine), rand inclusief", () => {
  // 1 graad breedte ≈ 111,2 km
  assert.ok(Math.abs(G.haversine(4.5, 52, 4.5, 53) - 111195) < 10);
  // een gebouw en precies op afstand d: met straal d+1 erin, met d-1 eruit
  const i = 123456;
  const lon = g.lon[i] + 0.01, lat = g.lat[i];
  const d = G.haversine(lon, lat, g.lon[i], g.lat[i]);
  assert.ok(Math.abs(d - 0.01 * 111195 * Math.cos(lat * Math.PI / 180)) < 2);
  // één gebouw los: met straal d + 1 telt het mee, met d - 1 niet
  const one = { n: 1, bbox: g.bbox, lon: [g.lon[i]], lat: [g.lat[i]], kroon: [g.kroon[i]], afstand: [g.afstand[i]],
    woningen: [g.woningen[i]], buurt: [g.buurt[i]], bomen: [g.bomen[i]] };
  const inside = (rad) => G.countCircle(one, null, lon, lat, rad, L.DEFAULTS).gebouwen === 1;
  assert.equal(inside(d + 1), true);
  assert.equal(inside(d - 1), false);
  // de telling zelf: aantal gebouwen binnen d+1 minus binnen d-1 bevat dit gebouw
  const a = G.countCircle(g, grid, lon, lat, d + 0.5, L.DEFAULTS);
  const b = G.countCircle(g, grid, lon, lat, d - 0.5, L.DEFAULTS);
  assert.ok(a.gebouwen > b.gebouwen);
});

test("lens: telling is snel genoeg om mee te slepen", () => {
  const t0 = performance.now();
  for (let k = 0; k < 20; k++) G.countCircle(g, grid, 4.4777 + k * 0.001, 51.9225, 1500, L.DEFAULTS);
  const ms = (performance.now() - t0) / 20;
  console.log(`  lens van 1,5 km in Rotterdam: ${ms.toFixed(2)} ms per telling`);
  assert.ok(ms < 20);
});
