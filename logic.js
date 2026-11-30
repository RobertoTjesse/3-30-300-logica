// 3-30-300 als logica — pure rekenmodule (geen DOM). Werkt in de browser en in node.
//
// Per woning is elk criterium waar (W), onwaar (O) of onbekend (?):
//   3   bomen  ≥ drempel   (255 = geen gevelring: onbekend)
//   30  kroon  ≥ drempel % (65535 = ontbreekt: onbekend; komt niet voor, maar wordt afgehandeld)
//   300 afstand ≤ drempel m (65535 = verder dan 1275 m: géén ontbrekende waarde, dus onwaar)
// De drie samen worden gecombineerd met sterke Kleene-logica: het oordeel is waar als het waar is
// voor elke invulling van de onbekenden, onwaar als het onwaar is voor elke invulling, anders onbekend.

export const F = 0, T = 1, U = 2;            // onwaar, waar, onbekend
export const CRIT = ["bomen", "kroon", "afstand"];
export const MISSING_BOMEN = 255;
export const MISSING_KROON = 65535;
export const FAR = 65535;                    // afstand > 1275 m
export const DEFAULTS = Object.freeze({ bomen: 3, kroon: 30, afstand: 300 });
export const RANGES = Object.freeze({
  bomen: { min: 0, max: 20, step: 1 },
  kroon: { min: 0, max: 100, step: 1 },
  afstand: { min: 0, max: 1275, step: 25 },
});
export const OPS = Object.freeze({
  EN: { need: 3, label: "EN", long: "alle drie (de regel)" },
  "2v3": { need: 2, label: "2 van 3", long: "minstens twee van de drie" },
  OF: { need: 1, label: "OF", long: "minstens één van de drie" },
});
export const MIN_HOMES = 50;                 // kleinere gebieden tellen niet mee in de ranglijst
export const NCODE = 27;                     // 3 × 3 × 3 combinaties

/** Code van een combinatie: bomen·9 + kroon·3 + afstand, elk F/T/U. */
export const code = (b, k, a) => b * 9 + k * 3 + a;
export const decodeCode = (c) => [Math.floor(c / 9), Math.floor(c / 3) % 3, c % 3];

// ---------------------------------------------------------------------------------------------
// Gegevens

/** Leest de buffer van woningen.bin(.gz, al uitgepakt): n × 5 bytes. */
export function decodeWoningen(buffer) {
  const buf = buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  if (buf.byteLength % 5 !== 0) throw new Error("woningen.bin heeft een onverwachte lengte: " + buf.byteLength);
  const n = buf.byteLength / 5;
  return {
    n,
    kroon: new Uint16Array(buf, 0, n),
    afstand: new Uint16Array(buf, 2 * n, n),
    bomen: new Uint8Array(buf, 4 * n, n),
  };
}

/** Is dit gzip (begint met 0x1f 0x8b)? */
export const isGzip = (bytes) => bytes.length > 1 && bytes[0] === 0x1f && bytes[1] === 0x8b;

// ---------------------------------------------------------------------------------------------
// De drie criteria, elk afzonderlijk (inclusief: ≥ en ≤)

export const testBomen = (v, t) => (v === MISSING_BOMEN ? U : v >= t ? T : F);
export const testKroon = (v, t) => (v === MISSING_KROON ? U : v >= t * 10 ? T : F); // v in promille
export const testAfstand = (v, t) => (v <= t ? T : F); // 65535 > elke drempel: onwaar

// ---------------------------------------------------------------------------------------------
// Kleene

/**
 * Sterke Kleene voor "minstens `need` van de waarden is waar".
 * need = n: EN, need = 1: OF. Waar als het al zeker is, onwaar als het niet meer kan, anders onbekend.
 */
export function atLeast(need, values) {
  let t = 0, u = 0;
  for (const v of values) { if (v === T) t++; else if (v === U) u++; }
  if (t >= need) return T;
  if (t + u < need) return F;
  return U;
}

/** Oordeel van een operator ("EN", "2v3", "OF") over drie waarden. */
export const combine = (op, b, k, a) => atLeast(OPS[op].need, [b, k, a]);

/**
 * Hetzelfde oordeel, maar letterlijk volgens de definitie: probeer elke invulling van de onbekenden.
 * Alleen voor de tests (controle dat atLeast Kleene volgt).
 */
export function combineByCompletion(op, vals) {
  const need = OPS[op].need;
  const idx = vals.map((v, i) => (v === U ? i : -1)).filter((i) => i >= 0);
  let anyTrue = false, anyFalse = false;
  for (let m = 0; m < 1 << idx.length; m++) {
    const w = vals.slice();
    idx.forEach((i, j) => { w[i] = (m >> j) & 1 ? T : F; });
    const ok = w.filter((v) => v === T).length >= need;
    if (ok) anyTrue = true; else anyFalse = true;
  }
  return anyTrue && !anyFalse ? T : anyFalse && !anyTrue ? F : U;
}

// Opzoektabel: oordeel per operator per code.
const VERDICT = {};
for (const op of Object.keys(OPS)) {
  VERDICT[op] = new Uint8Array(NCODE);
  for (let c = 0; c < NCODE; c++) { const [b, k, a] = decodeCode(c); VERDICT[op][c] = combine(op, b, k, a); }
}
export const verdictOf = (op, c) => VERDICT[op][c];

// ---------------------------------------------------------------------------------------------
// Klassificeren: één ronde over alle woningen

/**
 * Telt per buurt hoeveel woningen elke combinatie hebben.
 *
 * @param data      decodeWoningen(...)
 * @param thr       { bomen, kroon, afstand }
 * @param starts    Int32Array/array met de eerste woning per buurt (lengte nb), sizes met het aantal
 * @param sizes
 * @param out       Uint32Array(nb × 27), wordt overschreven
 * @param sel       optioneel Uint8Array(nb): 1 = buurt hoort bij het gekozen gebied
 * @param sens      optioneel { bomen: Float64Array(256), kroon: Float64Array(102), afstand: Float64Array(53) }:
 *                  histogrammen voor de gevoeligheid van EN binnen het gekozen gebied (zie sensitivity)
 */
export function classify(data, thr, starts, sizes, out, sel = null, sens = null) {
  const { kroon, afstand, bomen } = data;
  const tB = thr.bomen | 0, tK = (thr.kroon | 0) * 10, tA = thr.afstand | 0;
  out.fill(0);
  let hB = null, hK = null, hA = null;
  if (sens) { hB = sens.bomen; hK = sens.kroon; hA = sens.afstand; hB.fill(0); hK.fill(0); hA.fill(0); }
  const nb = starts.length;
  for (let i = 0; i < nb; i++) {
    const s = starts[i], e = s + sizes[i], o = i * NCODE;
    const doSens = sens !== null && sel !== null && sel[i] === 1;
    for (let j = s; j < e; j++) {
      const bv = bomen[j], kv = kroon[j], av = afstand[j];
      const b = bv === MISSING_BOMEN ? U : bv >= tB ? T : F;
      const k = kv === MISSING_KROON ? U : kv >= tK ? T : F;
      const a = av <= tA ? T : F;
      out[o + b * 9 + k * 3 + a]++;
      if (doSens) {
        // EN als functie van één drempel, de andere twee vast: tel alleen woningen waar die twee zeker waar zijn.
        if (k === T && a === T && b !== U) hB[bv]++;
        if (b === T && a === T && k !== U) hK[kv >= 1000 ? 100 : (kv / 10) | 0]++;
        if (b === T && k === T) hA[av > 1275 ? 52 : Math.ceil(av / 25)]++;
      }
    }
  }
  return out;
}

/** Telt de tabellen van een lijst buurten op tot één tabel van 27 getallen. */
export function sumTables(perBuurt, buurten, out = new Float64Array(NCODE)) {
  out.fill(0);
  for (const i of buurten) { const o = i * NCODE; for (let c = 0; c < NCODE; c++) out[c] += perBuurt[o + c]; }
  return out;
}

/** Oordeel over een tabel: { waar, onwaar, onbekend, totaal }. */
export function evaluate(table, op = "EN") {
  const v = VERDICT[op];
  let t = 0, f = 0, u = 0;
  for (let c = 0; c < NCODE; c++) { const x = table[c]; if (!x) continue; if (v[c] === T) t += x; else if (v[c] === F) f += x; else u += x; }
  return { waar: t, onwaar: f, onbekend: u, totaal: t + f + u };
}

/** Per criterium: hoeveel woningen het zeker halen, zeker niet, en onbekend. */
export function marginals(table) {
  const r = CRIT.map(() => [0, 0, 0]);
  for (let c = 0; c < NCODE; c++) {
    const x = table[c]; if (!x) continue;
    const v = decodeCode(c);
    for (let i = 0; i < 3; i++) r[i][v[i]] += x;
  }
  return r.map(([f, t, u]) => ({ waar: t, onwaar: f, onbekend: u }));
}

/**
 * Waarheidstabel: de 8 bekende combinaties (volgorde B K A, 1 = gehaald) en de combinaties met een
 * onbekende waarde (alleen als ze voorkomen). Sleutels als "101", "?01".
 */
export function truthTable(table) {
  const rows = [];
  for (let c = 0; c < NCODE; c++) {
    const v = decodeCode(c);
    const key = v.map((x) => (x === U ? "?" : x === T ? "1" : "0")).join("");
    const known = !v.includes(U);
    if (known || table[c] > 0) rows.push({ key, code: c, b: v[0], k: v[1], a: v[2], aantal: table[c], bekend: known });
  }
  // eerst de bekende rijen in binaire volgorde, dan de onbekende
  rows.sort((p, q) => (p.bekend === q.bekend ? p.key.localeCompare(q.key) : p.bekend ? -1 : 1));
  return rows;
}

/**
 * "Wat houdt het tegen": van de woningen die zeker niet aan EN voldoen, hoeveel missen precies één
 * criterium (de andere twee zeker gehaald)? Per criterium. Plus: hoeveel missen er twee of drie.
 */
export function oneStep(table) {
  const per = [0, 0, 0];
  let twee = 0, drie = 0, nietEN = 0;
  for (let c = 0; c < NCODE; c++) {
    const x = table[c]; if (!x) continue;
    if (VERDICT.EN[c] !== F) continue;
    nietEN += x;
    const v = decodeCode(c);
    const fails = v.filter((y) => y === F).length;
    const trues = v.filter((y) => y === T).length;
    if (fails === 1 && trues === 2) per[v.indexOf(F)] += x;
    else if (fails === 2) twee += x;
    else if (fails === 3) drie += x;
  }
  // (één onwaar en één onbekend telt niet als "één stap": het is niet zeker dat de rest klopt)
  return { per, twee, drie, nietEN };
}

/**
 * Tegenfeitelijk: welk aandeel voldoet aan `op` als criterium i door elke woning gehaald zou worden
 * (de andere twee ongewijzigd)? Geeft per criterium { waar, onbekend, totaal }.
 */
export function counterfactual(table, op = "EN") {
  const v = VERDICT[op];
  return CRIT.map((_, i) => {
    let t = 0, u = 0, n = 0;
    for (let c = 0; c < NCODE; c++) {
      const x = table[c]; if (!x) continue;
      const w = decodeCode(c); w[i] = T;
      const r = v[code(w[0], w[1], w[2])];
      n += x; if (r === T) t += x; else if (r === U) u += x;
    }
    return { waar: t, onbekend: u, totaal: n };
  });
}

/** Lege histogrammen voor classify(..., sens). */
export const newSens = () => ({ bomen: new Float64Array(256), kroon: new Float64Array(102), afstand: new Float64Array(53) });

/**
 * Gevoeligheid: aantal woningen dat zeker aan EN voldoet als functie van één drempel (de andere twee
 * vast), uit de histogrammen van classify. Geeft { bomen: [t, aantal][], kroon: …, afstand: … }.
 */
export function sensitivity(sens) {
  const cum = (h, from, to, dir) => {
    // dir +1: aantal met waarde ≥ t (bomen, kroon); -1: aantal met bin ≤ t (afstand)
    const out = [];
    if (dir > 0) {
      let s = 0; for (let i = h.length - 1; i >= 0; i--) { s += h[i]; if (i <= to && i >= from) out.push([i, s]); }
      out.reverse();
    } else {
      let s = 0; for (let i = 0; i <= to; i++) { s += h[i]; if (i >= from) out.push([i, s]); }
    }
    return out;
  };
  return {
    bomen: cum(sens.bomen.subarray(0, 255), 0, 20, 1),
    kroon: cum(sens.kroon.subarray(0, 101), 0, 100, 1),
    afstand: cum(sens.afstand, 0, 51, -1).map(([i, s]) => [i * 25, s]),
  };
}

/**
 * Verdeling van één criterium in een gebied, los van de drempels: per drempelwaarde het aantal
 * woningen dat het criterium haalt. Voor de drempelpanelen.
 * Geeft { bomen: {punten:[t,aantal][], onbekend, totaal}, kroon: …, afstand: … }.
 */
export function distributions(data, starts, sizes, buurten) {
  const hB = new Float64Array(256), hK = new Float64Array(102), hA = new Float64Array(53);
  let totaal = 0;
  for (const i of buurten) {
    const s = starts[i], e = s + sizes[i];
    totaal += sizes[i];
    for (let j = s; j < e; j++) {
      hB[data.bomen[j]]++;
      const kv = data.kroon[j]; hK[kv === MISSING_KROON ? 101 : kv >= 1000 ? 100 : (kv / 10) | 0]++;
      const av = data.afstand[j]; hA[av > 1275 ? 52 : Math.ceil(av / 25)]++;
    }
  }
  const ge = (h, last, maxT) => { const out = []; let s = 0; for (let i = last; i >= 0; i--) { s += h[i]; if (i <= maxT) out.push([i, s]); } return out.reverse(); };
  const le = (h, maxBin) => { const out = []; let s = 0; for (let i = 0; i <= maxBin; i++) { s += h[i]; out.push([i * 25, s]); } return out; };
  return {
    totaal,
    bomen: { punten: ge(hB, 254, 20), onbekend: hB[255] },
    kroon: { punten: ge(hK, 100, 100), onbekend: hK[101] },
    afstand: { punten: le(hA, 51), onbekend: 0 },
  };
}

/** Snapt een drempel naar het raster van zijn criterium. */
export function snap(crit, v) {
  const r = RANGES[crit];
  if (!Number.isFinite(v)) return DEFAULTS[crit];
  const s = Math.round((v - r.min) / r.step) * r.step + r.min;
  return Math.min(r.max, Math.max(r.min, s));
}

// ---------------------------------------------------------------------------------------------
// Gebieden

/**
 * Maakt indexen uit gebieden.json: starts/sizes per buurt, de buurten per gemeente en per wijk.
 */
export function indexAreas(geb) {
  const nb = geb.buurten.length;
  const starts = new Int32Array(nb), sizes = new Int32Array(nb);
  const perGem = geb.gemeenten.map(() => []), perWijk = geb.wijken.map(() => []);
  const gemHomes = new Float64Array(geb.gemeenten.length), wijkHomes = new Float64Array(geb.wijken.length);
  geb.buurten.forEach((b, i) => {
    starts[i] = b[4]; sizes[i] = b[5];
    if (b[2] != null && b[2] >= 0) { perGem[b[2]].push(i); gemHomes[b[2]] += b[5]; }
    if (b[3] != null && b[3] >= 0) { perWijk[b[3]].push(i); wijkHomes[b[3]] += b[5]; }
  });
  return { nb, starts, sizes, perGem, perWijk, gemHomes, wijkHomes, alle: Array.from({ length: nb }, (_, i) => i) };
}

/** Buurt-indexen van een gebied { niveau: "provincie"|"gemeente"|"wijk"|"buurt", index }. */
export function buurtenVan(idx, area) {
  if (!area || area.niveau === "provincie") return idx.alle;
  if (area.niveau === "gemeente") return idx.perGem[area.index] || [];
  if (area.niveau === "wijk") return idx.perWijk[area.index] || [];
  if (area.niveau === "buurt") return [area.index];
  return idx.alle;
}

/**
 * Ranglijst: per gebied (lijst van buurtlijsten) het aandeel dat aan `op` voldoet.
 * Gebieden met minder dan MIN_HOMES woningen krijgen klein = true en geen rang.
 */
export function ranking(perBuurt, groups, op = "EN") {
  const tab = new Float64Array(NCODE);
  const rows = groups.map((g) => {
    sumTables(perBuurt, g.buurten, tab);
    const e = evaluate(tab, op);
    return { ...g, ...e, aandeel: e.totaal ? e.waar / e.totaal : 0, klein: e.totaal < MIN_HOMES };
  });
  const ranked = rows.filter((r) => !r.klein).sort((p, q) => q.aandeel - p.aandeel || p.naam.localeCompare(q.naam));
  ranked.forEach((r, i) => { r.rang = i + 1; });
  return { rows, ranked, klein: rows.filter((r) => r.klein) };
}

// ---------------------------------------------------------------------------------------------
// URL-status

export function parseHash(hash) {
  const p = new URLSearchParams(String(hash || "").replace(/^#/, ""));
  const thr = {};
  for (const c of CRIT) { const v = p.get(c[0]); thr[c] = v == null || v === "" ? DEFAULTS[c] : snap(c, Number(v)); }
  const op = OPS[p.get("op")] ? p.get("op") : "EN";
  let area = { niveau: "provincie", index: -1 };
  const g = p.get("gebied");
  if (g) { const m = /^(gemeente|wijk|buurt)-(\d+)$/.exec(g); if (m) area = { niveau: m[1], index: Number(m[2]) }; }
  const out = { thr, op, area };
  const k = /^(\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)$/.exec(p.get("kaart") || "");
  if (k) {
    const [z, la, lo] = [Number(k[1]), Number(k[2]), Number(k[3])];   // zoom, lat, lon
    if (z <= 24 && Math.abs(la) <= 85 && Math.abs(lo) <= 180) out.kaart = [z, la, lo];
  }
  return out;
}

export function toHash({ thr, op, area, kaart }) {
  const p = new URLSearchParams();
  p.set("b", thr.bomen); p.set("k", thr.kroon); p.set("a", thr.afstand); p.set("op", op);
  if (area && area.niveau !== "provincie") p.set("gebied", `${area.niveau}-${area.index}`);
  if (kaart) p.set("kaart", kaart.join("/"));
  return "#" + p.toString().replace(/%2F/g, "/");
}
