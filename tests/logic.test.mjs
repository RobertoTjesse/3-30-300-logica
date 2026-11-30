// Tests voor logic.js. Draaien: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import * as L from "../logic.js";

const { T, F, U } = L;
const root = fileURLToPath(new URL("..", import.meta.url));

// ---------------------------------------------------------------- echte gegevens (grondwaarheid)

const raw = readFileSync(root + "data/woningen.bin.gz");
const data = L.decodeWoningen(L.isGzip(raw) ? gunzipSync(raw) : raw);
const geb = JSON.parse(readFileSync(root + "data/gebieden.json", "utf8"));
const idx = L.indexAreas(geb);

const perBuurt = new Uint32Array(idx.nb * L.NCODE);
L.classify(data, L.DEFAULTS, idx.starts, idx.sizes, perBuurt);
const all = L.sumTables(perBuurt, idx.alle);

test("aantal woningen en buurtbereiken kloppen", () => {
  assert.equal(data.n, 1797970);
  assert.equal(geb.meta.woningen, data.n);
  let s = 0;
  for (let i = 0; i < idx.nb; i++) { assert.equal(idx.starts[i], s); s += idx.sizes[i]; }
  assert.equal(s, data.n);
});

test("waarheidstabel 3·30·300 = grondwaarheid", () => {
  const expected = {
    "000": 173924, "001": 90519, "010": 531, "011": 478, "100": 918144, "101": 582040,
    "110": 11311, "111": 20393, "?00": 344, "?01": 281, "?10": 5,
  };
  const got = {};
  for (const r of L.truthTable(all)) if (r.aantal > 0 || r.bekend) got[r.key] = r.aantal;
  assert.deepEqual(got, expected);
});

test("EN (Kleene) = grondwaarheid", () => {
  const e = L.evaluate(all, "EN");
  assert.equal(e.waar, 20393);
  assert.equal(e.onwaar, 1777577);
  assert.equal(e.onbekend, 0);
  assert.equal(e.totaal, 1797970);
});

test("marginalen = grondwaarheid", () => {
  const m = L.marginals(all);
  assert.equal(m[0].waar, 1531888);
  assert.equal(m[1].waar, 32718);
  assert.equal(m[2].waar, 693711);
  assert.equal(m[0].onbekend, 630);
  assert.equal(m[1].onbekend, 0);
});

test("2 van 3 en OF volgen uit de tabel, met onbekenden apart", () => {
  const two = L.evaluate(all, "2v3");
  // waar: 011+101+110+111, en ?11 (bestaat niet); onbekend: ?01 + ?10
  assert.equal(two.waar, 478 + 582040 + 11311 + 20393);
  assert.equal(two.onbekend, 281 + 5);
  const of = L.evaluate(all, "OF");
  assert.equal(of.onwaar, 173924);           // 000
  assert.equal(of.onbekend, 344);            // ?00
  assert.equal(of.waar + of.onwaar + of.onbekend, data.n);
});

test("één stap van de regel en tegenfeitelijk", () => {
  const s = L.oneStep(all);
  assert.deepEqual(s.per, [478, 582040, 11311]); // alleen bomen, alleen kroon, alleen afstand mist
  assert.equal(s.nietEN, 1777577);
  const cf = L.counterfactual(all, "EN");
  assert.equal(cf[0].waar, 478 + 20393);       // bomen voor iedereen gehaald: x11
  assert.equal(cf[1].waar, 582040 + 20393);    // kroon: 1x1
  assert.equal(cf[2].waar, 11311 + 20393);     // afstand: 11x
  assert.equal(cf[1].onbekend, 281);           // ?01 wordt ?11
  assert.equal(cf[2].onbekend, 5);             // ?10 wordt ?11
});

test("gevoeligheid: bij de huidige drempels gelijk aan het EN-aantal", () => {
  const sel = new Uint8Array(idx.nb).fill(1);
  const sens = L.newSens();
  L.classify(data, L.DEFAULTS, idx.starts, idx.sizes, perBuurt, sel, sens);
  const curve = L.sensitivity(sens);
  assert.equal(curve.bomen.find(([t]) => t === 3)[1], 20393);
  assert.equal(curve.kroon.find(([t]) => t === 30)[1], 20393);
  assert.equal(curve.afstand.find(([t]) => t === 300)[1], 20393);
  // en elders: vergelijk met een volledige herberekening
  for (const [crit, t] of [["bomen", 7], ["kroon", 12], ["afstand", 625]]) {
    const thr = { ...L.DEFAULTS, [crit]: t };
    const tab = L.sumTables(L.classify(data, thr, idx.starts, idx.sizes, new Uint32Array(idx.nb * L.NCODE)), idx.alle);
    assert.equal(curve[crit].find(([x]) => x === t)[1], L.evaluate(tab, "EN").waar, crit);
  }
  // monotoon
  for (let i = 1; i < curve.bomen.length; i++) assert.ok(curve.bomen[i][1] <= curve.bomen[i - 1][1]);
  for (let i = 1; i < curve.afstand.length; i++) assert.ok(curve.afstand[i][1] >= curve.afstand[i - 1][1]);
});

test("verdelingen: per criterium gelijk aan de marginalen", () => {
  const d = L.distributions(data, idx.starts, idx.sizes, idx.alle);
  assert.equal(d.totaal, data.n);
  assert.equal(d.bomen.punten.find(([t]) => t === 3)[1], 1531888);
  assert.equal(d.kroon.punten.find(([t]) => t === 30)[1], 32718);
  assert.equal(d.afstand.punten.find(([t]) => t === 300)[1], 693711);
  assert.equal(d.bomen.onbekend, 630);
  assert.equal(d.bomen.punten[0][1] + d.bomen.onbekend, data.n); // drempel 0: iedereen met bekende bomen
});

test("gebieden: som over gemeenten = provincie; ranglijst sluit kleine gebieden uit", () => {
  const groups = geb.gemeenten.map((g, i) => ({ index: i, naam: g[1], buurten: idx.perGem[i] }));
  const r = L.ranking(perBuurt, groups, "EN");
  assert.equal(r.rows.reduce((s, x) => s + x.waar, 0), 20393);
  assert.equal(r.rows.reduce((s, x) => s + x.totaal, 0), data.n);
  for (let i = 1; i < r.ranked.length; i++) assert.ok(r.ranked[i].aandeel <= r.ranked[i - 1].aandeel);
  const w = geb.wijken.map((x, i) => ({ index: i, naam: x[1], buurten: idx.perWijk[i] }));
  const rw = L.ranking(perBuurt, w, "EN");
  assert.ok(rw.klein.length > 0);
  for (const k of rw.klein) { assert.ok(k.totaal < L.MIN_HOMES); assert.equal(k.rang, undefined); }
});

// ---------------------------------------------------------------- Kleene op kleine, zelfgemaakte reeksen

test("Kleene: atLeast volgt de definitie (alle invullingen) voor alle 27 combinaties", () => {
  for (const op of Object.keys(L.OPS)) {
    for (let c = 0; c < 27; c++) {
      const v = L.decodeCode(c);
      assert.equal(L.combine(op, ...v), L.combineByCompletion(op, v), `${op} ${v}`);
    }
  }
});

test("Kleene: bekende gevallen", () => {
  assert.equal(L.combine("EN", T, T, T), T);
  assert.equal(L.combine("EN", U, T, T), U);   // hangt af van de onbekende
  assert.equal(L.combine("EN", U, F, T), F);   // faalt hoe dan ook
  assert.equal(L.combine("OF", U, F, F), U);
  assert.equal(L.combine("OF", U, T, F), T);
  assert.equal(L.combine("2v3", U, T, F), U);
  assert.equal(L.combine("2v3", U, T, T), T);
  assert.equal(L.combine("2v3", U, F, F), F);
  assert.equal(L.combine("EN", U, U, U), U);
  assert.equal(L.combine("OF", U, U, U), U);
});

function mini(bomen, kroon, afstand) {
  const n = bomen.length;
  const buf = new ArrayBuffer(n * 5);
  new Uint16Array(buf, 0, n).set(kroon);
  new Uint16Array(buf, 2 * n, n).set(afstand);
  new Uint8Array(buf, 4 * n, n).set(bomen);
  return L.decodeWoningen(buf);
}

test("kleine reeks: onbekend wordt nooit stil als gehaald of gemist geteld", () => {
  //          bomen        kroon (‰)          afstand
  const d = mini([3, 255, 255, 255, 2], [300, 300, 100, 300, 300], [300, 300, 300, 400, 300]);
  const out = new Uint32Array(L.NCODE);
  L.classify(d, L.DEFAULTS, [0], [5], out);
  const e = L.evaluate(out, "EN");
  assert.deepEqual([e.waar, e.onwaar, e.onbekend], [1, 3, 1]); // 1 waar; ?11 onbekend; ?01, ?10, 011 onwaar
  const o = L.evaluate(out, "OF");
  assert.deepEqual([o.waar, o.onwaar, o.onbekend], [5, 0, 0]);
  const m = L.marginals(out);
  assert.equal(m[0].onbekend, 3);
});

test("drempels zijn inclusief (≥ en ≤) en afstand 65535 haalt nooit", () => {
  assert.equal(L.testBomen(3, 3), T);
  assert.equal(L.testBomen(2, 3), F);
  assert.equal(L.testBomen(255, 0), U);
  assert.equal(L.testBomen(0, 0), T);
  assert.equal(L.testKroon(300, 30), T);
  assert.equal(L.testKroon(299, 30), F);
  assert.equal(L.testKroon(65535, 0), U);
  assert.equal(L.testAfstand(300, 300), T);
  assert.equal(L.testAfstand(301, 300), F);
  assert.equal(L.testAfstand(65535, 1275), F);
  assert.equal(L.testAfstand(1275, 1275), T);
  // en hetzelfde via classify
  const d = mini([3, 2, 20, 0], [300, 299, 1000, 65535], [300, 301, 65535, 1275]);
  const out = new Uint32Array(L.NCODE);
  L.classify(d, { bomen: 3, kroon: 30, afstand: 300 }, [0], [4], out);
  assert.equal(out[L.code(T, T, T)], 1);
  assert.equal(out[L.code(F, F, F)], 1);
  assert.equal(out[L.code(T, T, F)], 1);   // kroon 100 %, afstand ver weg
  assert.equal(out[L.code(F, U, F)], 1);   // kroon ontbreekt
  const max = new Uint32Array(L.NCODE);
  L.classify(d, { bomen: 0, kroon: 0, afstand: 1275 }, [0], [4], max);
  assert.equal(max[L.code(T, T, F)], 1);   // 65535 haalt ook 1275 m niet
  assert.equal(max[L.code(T, U, T)], 1);
});

test("snap en URL-status", () => {
  assert.equal(L.snap("afstand", 312), 300);
  assert.equal(L.snap("afstand", 2000), 1275);
  assert.equal(L.snap("bomen", -4), 0);
  assert.equal(L.snap("kroon", 29.6), 30);
  assert.equal(L.snap("kroon", NaN), 30);
  const s = { thr: { bomen: 5, kroon: 20, afstand: 500 }, op: "2v3", area: { niveau: "wijk", index: 12 } };
  assert.deepEqual(L.parseHash(L.toHash(s)), s);
  assert.deepEqual(L.parseHash(""), { thr: { ...L.DEFAULTS }, op: "EN", area: { niveau: "provincie", index: -1 } });
  assert.equal(L.parseHash("#op=XOR").op, "EN");
  const k = { ...s, kaart: [14.5, 51.92, 4.47] };
  assert.match(L.toHash(k), /kaart=14\.5\/51\.92\/4\.47/);
  assert.deepEqual(L.parseHash(L.toHash(k)), k);
  assert.equal(L.parseHash("#kaart=abc").kaart, undefined);
  assert.equal(L.parseHash("#kaart=99/999/999").kaart, undefined);
});

test("classify is snel genoeg voor live slepen", () => {
  const sel = new Uint8Array(idx.nb).fill(1), sens = L.newSens();
  const t0 = performance.now();
  for (let i = 0; i < 5; i++) L.classify(data, { bomen: 3 + i, kroon: 30, afstand: 300 }, idx.starts, idx.sizes, perBuurt, sel, sens);
  const ms = (performance.now() - t0) / 5;
  console.log(`  classify over ${data.n} woningen: ${ms.toFixed(1)} ms per ronde`);
  assert.ok(ms < 200);
});
