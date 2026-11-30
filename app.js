// 3-30-300 als logica — pagina. Rekent met logic.js, tekent met VisQuill GDK (van de CDN, niet meegeleverd).
import * as L from "./logic.js";
import * as G from "./gebouwen.js";
import { createKaart, KLEUR, areaBreaks, areaRamp } from "./kaart.js";

const VQ_URL = "https://cdn.jsdelivr.net/npm/@visquill/visquill-gdk@1.1.0/visquill.es.js";
let VQ; // de VisQuill-module, na laden

const $ = (id) => document.getElementById(id);
const CLS = { bomen: "b", kroon: "k", afstand: "a" };
const NAAM = { bomen: "3 bomen", kroon: "30% kroon", afstand: "300 m" };
const KORT = { bomen: "bomen", kroon: "kroon", afstand: "afstand" };

// ---------------------------------------------------------------------------------------------
// Opmaak

const nf = new Intl.NumberFormat("nl-NL");
const fmtN = (n) => nf.format(Math.round(n));
function fmtP(x, digits = 1) {
  if (!Number.isFinite(x)) return "–";
  if (x > 0 && x * 100 < 0.05 && digits === 1) return "< 0,1%";
  return (x * 100).toLocaleString("nl-NL", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + "%";
}
const share = (a, b) => (b > 0 ? a / b : 0);
function niceCeil(x) {
  if (!(x > 0)) return 0.01;
  const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  for (const s of steps) if (s * p >= x - 1e-12) return s * p;
  return 10 * p;
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ---------------------------------------------------------------------------------------------
// Toestand

const state = { thr: { ...L.DEFAULTS }, op: "EN", area: { niveau: "provincie", index: -1 } };
let geb, idx, data;
let perBuurt, sel, sens, table, dist, selBuurten, curve;
let views = [];
let kaart = null;

function areaName(a = state.area) {
  if (a.niveau === "gemeente") return geb.gemeenten[a.index][1];
  if (a.niveau === "wijk") { const w = geb.wijken[a.index]; return `${w[1]} (${geb.gemeenten[w[2]][1]})`; }
  if (a.niveau === "buurt") { const b = geb.buurten[a.index]; return `${b[1]} (${geb.gemeenten[b[2]][1]})`; }
  return "Zuid-Holland";
}
function gemeenteOf(a = state.area) {
  if (a.niveau === "gemeente") return a.index;
  if (a.niveau === "wijk") return geb.wijken[a.index][2];
  if (a.niveau === "buurt") return geb.buurten[a.index][2];
  return -1;
}
function validArea(a) {
  const n = { gemeente: geb.gemeenten.length, wijk: geb.wijken.length, buurt: geb.buurten.length }[a.niveau];
  return a.niveau === "provincie" || (n != null && a.index >= 0 && a.index < n);
}

// ---------------------------------------------------------------------------------------------
// Rekenen (één ronde per beeldje, via requestAnimationFrame)

let rafId = 0, areaDirty = true;
function schedule(areaChanged = false) {
  if (areaChanged) areaDirty = true;
  if (!rafId) rafId = requestAnimationFrame(run);
}
function run() {
  rafId = 0;
  if (areaDirty) {
    selBuurten = L.buurtenVan(idx, state.area);
    sel.fill(0); for (const i of selBuurten) sel[i] = 1;
    dist = L.distributions(data, idx.starts, idx.sizes, selBuurten);
  }
  L.classify(data, state.thr, idx.starts, idx.sizes, perBuurt, sel, sens);
  table = L.sumTables(perBuurt, selBuurten, table);
  curve = L.sensitivity(sens);
  const ctx = { areaChanged: areaDirty };
  areaDirty = false;
  syncControls();
  renderVerdict();
  renderTruthTable();
  for (const v of views) v.render(ctx);
  if (kaart) { kaart.update(); renderLegend(); }
  writeHash();
}

let hashTimer = 0;
function writeHash() {
  clearTimeout(hashTimer);
  hashTimer = setTimeout(() => {
    const h = L.toHash(state);
    if (location.hash !== h) history.replaceState(null, "", h);
  }, 250);
}

function setThr(crit, v) {
  const t = L.snap(crit, v);
  if (state.thr[crit] === t) return;
  state.thr[crit] = t;
  schedule();
}
function setOp(op) { if (L.OPS[op] && state.op !== op) { state.op = op; schedule(); } }
function setArea(a) {
  if (!validArea(a)) a = { niveau: "provincie", index: -1 };
  if (a.niveau === state.area.niveau && a.index === state.area.index) return;
  state.area = a;
  fillSelects();
  if (kaart) kaart.fitArea(a);
  schedule(true);
}

// ---------------------------------------------------------------------------------------------
// Bediening

function initControls() {
  // operator
  for (const b of document.querySelectorAll(".seg button")) {
    b.addEventListener("click", () => setOp(b.dataset.op));
    b.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const list = [...document.querySelectorAll(".seg button")];
      const i = (list.indexOf(b) + (e.key === "ArrowRight" ? 1 : list.length - 1)) % list.length;
      list[i].focus(); setOp(list[i].dataset.op); e.preventDefault();
    });
  }
  // drempels als getal
  for (const c of L.CRIT) {
    const inp = $("in-" + c);
    const apply = () => { const v = Number(inp.value); if (inp.value !== "" && Number.isFinite(v)) setThr(c, v); };
    inp.addEventListener("input", apply);
    inp.addEventListener("change", () => { apply(); inp.value = state.thr[c]; });
  }
  $("reset").addEventListener("click", () => { state.thr = { ...L.DEFAULTS }; state.op = "EN"; schedule(); });
  $("share").addEventListener("click", async () => {
    const url = location.href.split("#")[0] + L.toHash(state);
    try { await navigator.clipboard.writeText(url); flash($("share"), "Link gekopieerd"); }
    catch { prompt("Kopieer deze link:", url); }
  });
  // gebied
  const gem = $("sel-gem");
  geb.gemeenten.forEach((g, i) => gem.add(new Option(`${g[1]} · ${fmtN(idx.gemHomes[i])}`, i)));
  gem.addEventListener("change", () => setArea(gem.value === "" ? { niveau: "provincie", index: -1 } : { niveau: "gemeente", index: +gem.value }));
  $("sel-wijk").addEventListener("change", (e) => {
    const v = e.target.value;
    setArea(v === "" ? { niveau: "gemeente", index: +gem.value } : { niveau: "wijk", index: +v });
  });
  $("sel-buurt").addEventListener("change", (e) => {
    const v = e.target.value;
    setArea(v === "" ? { niveau: "wijk", index: +$("sel-wijk").value } : { niveau: "buurt", index: +v });
  });
  $("rang-terug").addEventListener("click", () => setArea({ niveau: "provincie", index: -1 }));
  window.addEventListener("hashchange", () => {
    const s = L.parseHash(location.hash);
    state.thr = s.thr; state.op = s.op;
    if (validArea(s.area)) setArea(s.area);
    schedule();
  });
}

function flash(btn, text) {
  const old = btn.textContent; btn.textContent = text;
  setTimeout(() => { btn.textContent = old; }, 1600);
}

function fillSelects() {
  const a = state.area, gi = gemeenteOf(a);
  const wi = a.niveau === "wijk" ? a.index : a.niveau === "buurt" ? geb.buurten[a.index][3] : -1;
  $("sel-gem").value = gi >= 0 ? String(gi) : "";
  const ws = $("sel-wijk"), bs = $("sel-buurt");
  ws.length = 1; bs.length = 1;
  if (gi >= 0) {
    geb.wijken.forEach((w, i) => { if (w[2] === gi) ws.add(new Option(`${w[1]} · ${fmtN(idx.wijkHomes[i])}`, i)); });
    ws.value = wi >= 0 ? String(wi) : "";
  }
  ws.hidden = gi < 0;
  if (wi >= 0) {
    for (const i of idx.perWijk[wi]) { const b = geb.buurten[i]; bs.add(new Option(`${b[1]} · ${fmtN(b[5])}`, i)); }
    bs.value = a.niveau === "buurt" ? String(a.index) : "";
  }
  bs.hidden = wi < 0;
}

function syncControls() {
  for (const c of L.CRIT) { const inp = $("in-" + c); if (document.activeElement !== inp) inp.value = state.thr[c]; }
  for (const b of document.querySelectorAll(".seg button")) {
    const on = b.dataset.op === state.op;
    b.setAttribute("aria-checked", on); b.tabIndex = on ? 0 : -1;
  }
  const isRule = state.thr.bomen === 3 && state.thr.kroon === 30 && state.thr.afstand === 300 && state.op === "EN";
  $("reset").disabled = isRule;
}

// ---------------------------------------------------------------------------------------------
// Tekst: uitkomst en waarheidstabel

function opWords(op = state.op) {
  return op === "EN" ? "aan de regel (alle drie)" : op === "2v3" ? "aan minstens twee van de drie" : "aan minstens één van de drie";
}
function thrWords() {
  const t = state.thr;
  return `≥ ${t.bomen} bomen, ≥ ${t.kroon}% kroon, ≤ ${t.afstand} m`;
}

function renderVerdict() {
  const e = L.evaluate(table, state.op);
  $("v-aantal").textContent = fmtN(e.waar);
  $("v-pct").textContent = `(${fmtP(share(e.waar, e.totaal))})`;
  const isDefault = state.thr.bomen === 3 && state.thr.kroon === 30 && state.thr.afstand === 300;
  if (e.totaal === 0) {
    $("v-zin").textContent = `${areaName()} heeft geen woningen in deze gegevens. Kies een ander gebied.`;
    $("v-op").textContent = "";
    return;
  }
  let zin = `van de ${fmtN(e.totaal)} ${e.totaal === 1 ? "woning" : "woningen"} in ${areaName()} ${e.waar === 1 ? "voldoet" : "voldoen"} ${opWords()}`;
  zin += isDefault ? "." : `, met eigen drempels (${thrWords()}).`;
  if (e.onbekend > 0) zin += ` Bij ${fmtN(e.onbekend)} woningen is het onbekend: een gegeven ontbreekt en dat maakt hier verschil.`;
  else if (L.marginals(table).some((m) => m.onbekend > 0)) zin += " Geen enkele woning is onbekend: waar een gegeven ontbreekt, beslist een ander criterium al.";
  else zin += " Bij alle woningen hier zijn de drie gegevens bekend.";
  $("v-zin").textContent = zin.charAt(0).toUpperCase() + zin.slice(1);
  $("v-op").textContent = state.op === "EN" ? "Dit is de regel zelf: EN, drie minimums tegelijk."
    : `Let op: ${L.OPS[state.op].label} is níet de regel. De regel (EN) geeft hier ${fmtN(L.evaluate(table, "EN").waar)} woningen.`;
  document.title = `${fmtP(share(e.waar, e.totaal))} in ${areaName()} · 3-30-300 als logica`;
  $("op-zin").innerHTML = state.op === "EN"
    ? "Alleen <b>EN</b> is de regel zelf. <b>2 van 3</b> en <b>OF</b> staan er om te zien hoeveel het uitmaakt."
    : `Je kijkt nu naar <b>${L.OPS[state.op].label}</b> (${L.OPS[state.op].long}). Alleen <b>EN</b> is de regel zelf.`;
}

function renderTruthTable() {
  const rows = L.truthTable(table);
  const tot = L.evaluate(table, "EN").totaal;
  const sym = (v) => (v === L.T ? ["1", "v1"] : v === L.F ? ["0", "v0"] : ["?", "vq"]);
  const res = (v) => (v === L.T ? "ja" : v === L.F ? "nee" : "onbekend");
  $("tt-op").textContent = L.OPS[state.op].label;
  let html = "", firstUnknown = true;
  for (const r of rows) {
    const v = L.verdictOf(state.op, r.code);
    const cls = [v === L.T ? "hit" : v === L.U ? "unk" : "", !r.bekend && firstUnknown ? "sep" : ""].join(" ").trim();
    if (!r.bekend) firstUnknown = false;
    const cells = [r.b, r.k, r.a].map((x) => { const [s, c] = sym(x); return `<td class="${c}">${s}</td>`; }).join("");
    html += `<tr class="${cls}">${cells}<td class="r">${fmtN(r.aantal)}</td><td class="r">${fmtP(share(r.aantal, tot))}</td><td class="res">${res(v)}</td></tr>`;
  }
  $("tt").tBodies[0].innerHTML = html;
}

// ---------------------------------------------------------------------------------------------
// VisQuill-hulp

function makeGraphic(div) {
  const g = VQ.VisQuill.create(div, "vq-");
  return g;
}
function frameSize(g) {
  const f = g.frame;
  return { W: VQ.Boxes.width(f).value, H: VQ.Boxes.height(f).value };
}
// Ruimte onderaan links voor het label "Made with VisQuill" (licentie: moet zichtbaar blijven).
const ATTR_H = 22;

// ---------------------------------------------------------------------------------------------
// 1. Drempelpanelen

class DrempelPanel {
  constructor(crit) {
    this.crit = crit;
    this.c = CLS[crit];
    this.div = $("viz-" + crit);
    this.g = makeGraphic(this.div);
    this.base = null;
    this.hl = this.g.canvas.layer();
    this.hl.zIndex.value = 10;
    this.h = this.hl.handles.disk("handle " + this.c, [0, 0]);
    Svg(this.h).setAttribute("aria-hidden", "true");
    VQ.Reactive.do([this.h], () => this.onDrag());
    VQ.Reactive.do([this.g.frame], () => this.render({}));
  }
  scales() {
    const { W, H } = frameSize(this.g);
    const r = L.RANGES[this.crit];
    const left = 40, right = 14, top = 10;
    const bottom = H - ATTR_H - 18;          // x-as
    const cdfBottom = top + (bottom - top) * 0.58;
    const enTop = cdfBottom + 26;
    const x = (t) => left + ((t - r.min) / (r.max - r.min)) * (W - left - right);
    const inv = (px) => r.min + ((px - left) / (W - left - right)) * (r.max - r.min);
    return { W, H, left, right, top, bottom, cdfBottom, enTop, x, inv };
  }
  pointsCdf() { return dist[this.crit].punten; }            // [t, aantal]
  cdfAt(t) {
    const p = this.pointsCdf(); const i = this.crit === "afstand" ? t / 25 : t;
    return p[i] ? p[i][1] : 0;
  }
  onDrag() {
    if (!this.h.active.value || !this.sc || !dist) return;
    const t = L.snap(this.crit, this.sc.inv(this.h.x));
    VQ.Points.copy([this.sc.x(t), this.sc.yC(share(this.cdfAt(t), dist.totaal))], this.h);
    setThr(this.crit, t);
  }
  render() {
    if (!dist || !curve) return;
    const { Points } = VQ;
    const s = this.scales();
    if (s.W < 50 || s.H < 80) return;
    const tot = dist.totaal;
    const yC = (f) => s.cdfBottom - f * (s.cdfBottom - s.top);
    const en = curve[this.crit];
    const enMax = niceCeil(Math.max(...en.map(([, n]) => share(n, tot)), 0.0001));
    const yE = (f) => s.bottom - (f / enMax) * (s.bottom - s.enTop);
    s.yC = yC; this.sc = s;

    if (this.base) this.base.dispose();
    const b = (this.base = this.g.canvas.layer());
    const V = b.visuals, Tx = b.text;

    // rasters en assen
    for (const f of [0, 0.5, 1]) {
      V.segment("grid", [s.left, yC(f)], [s.W - s.right, yC(f)]);
      Tx.labelAt(fmtP(f, 0), [s.left - 6, yC(f)], "tick", { anchor: "end" });
    }
    V.segment("grid", [s.left, s.enTop], [s.W - s.right, s.enTop]);
    V.segment("axis", [s.left, s.bottom], [s.W - s.right, s.bottom]);
    Tx.labelAt(fmtP(enMax, enMax < 0.1 ? 1 : 0), [s.left - 6, s.enTop], "tick", { anchor: "end" });
    Tx.labelAt("0%", [s.left - 6, s.bottom], "tick", { anchor: "end" });
    Tx.labelAt("hele regel (EN)", [s.left + 4, s.enTop - 9], "lab-en", { anchor: "start" });
    const ticks = { bomen: [0, 5, 10, 15, 20], kroon: [0, 25, 50, 75, 100], afstand: [0, 300, 600, 900, 1275] }[this.crit];
    const unit = { bomen: "", kroon: "%", afstand: " m" }[this.crit];
    ticks.forEach((t, i) => {
      V.segment("axis", [s.x(t), s.bottom], [s.x(t), s.bottom + 4]);
      Tx.labelAt(t + (i === ticks.length - 1 ? unit : ""), [s.x(t), s.bottom + 11], "tick",
        { anchor: i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle" });
    });
    // de regel zelf als merkteken
    const rule = L.DEFAULTS[this.crit];
    V.segment("axis", [s.x(rule), s.bottom - 3], [s.x(rule), s.bottom + 4]);

    // verdeling van dit criterium (aandeel dat het haalt per drempel)
    const pts = this.pointsCdf().map(([t, n]) => [s.x(t), yC(share(n, tot))]);
    V.polygon("area " + this.c, [[pts[0][0], yC(0)], ...pts, [pts[pts.length - 1][0], yC(0)]]);
    V.polyline("cdf " + this.c, pts);
    // hele regel als functie van deze drempel
    V.polyline("en", en.map(([t, n]) => [s.x(t), yE(share(n, tot))]));

    // huidige drempel
    const t = state.thr[this.crit];
    const fC = share(this.cdfAt(t), tot);
    const enNow = en.find(([x]) => x === t);
    const fE = enNow ? share(enNow[1], tot) : 0;
    V.segment("guide", [s.x(t), s.top], [s.x(t), s.bottom]);
    V.circleAt("dot-en", [s.x(t), yE(fE)], 4);
    const right = s.x(t) > s.W * 0.62;
    const lx = s.x(t) + (right ? -12 : 12);
    const ly = clamp(yC(fC) - 14, s.top + 6, s.cdfBottom - 6);
    Tx.labelAt(fmtP(fC), [lx, ly], "lab-strong", { anchor: right ? "end" : "start" });
    Tx.labelAt(fmtP(fE), [s.x(t) + (right ? -8 : 8), clamp(yE(fE) - 10, s.enTop + 6, s.bottom - 6)], "lab-en", { anchor: right ? "end" : "start" });

    Points.copy([s.x(t), yC(fC)], this.h);

    // tekst onder het paneel
    $("pct-" + this.crit).textContent = fmtP(fC);
    const onb = dist[this.crit].onbekend;
    $("onb-" + this.crit).textContent = onb ? ` · ${fmtN(onb)} onbekend` : "";
    const op = this.crit === "afstand" ? "≤" : "≥";
    this.div.setAttribute("aria-label", `${NAAM[this.crit]}: drempel ${op} ${t}${unit || ""}. ${fmtP(fC)} haalt dit criterium; ${fmtP(fE)} haalt dan de hele regel.`);
  }
}

// Svg.get als korte functie
function Svg(v) { return VQ.Svg.get(v); }

// ---------------------------------------------------------------------------------------------
// 2. Venndiagram (drie cirkels, gebieden met maskers)

class Venn {
  constructor() {
    this.div = $("viz-venn");
    this.g = makeGraphic(this.div);
    const c = this.g.canvas;
    this.fills = c.layer(); this.fills.zIndex.value = 0;
    this.rings = c.layer(); this.rings.zIndex.value = 1;
    this.labels = null;
    // zeven gebieden: elk = doorsnede van de "aan"-cirkels min de "uit"-cirkels, via geneste maskers
    this.regions = [];
    for (let m = 1; m < 8; m++) {
      const on = [0, 1, 2].filter((i) => (m >> (2 - i)) & 1), off = [0, 1, 2].filter((i) => !((m >> (2 - i)) & 1));
      let layer = this.fills.layer();
      const masks = [];
      // eerste masker: eerste aan-cirkel wit, alle uit-cirkels zwart
      masks.push([on[0], layer.mask.circleAt("white", [0, 0], 1)]);
      for (const o of off) masks.push([o, layer.mask.circleAt("black", [0, 0], 1)]);
      for (const i of on.slice(1)) { layer = layer.layer(); masks.push([i, layer.mask.circleAt("white", [0, 0], 1)]); }
      const box = layer.visuals.box("venn-fill", [0, 0], [1, 1]);
      this.regions.push({ m, on, masks, box });
    }
    this.ringVis = [0, 1, 2].map((i) => this.rings.visuals.circleAt("venn-ring " + "bka"[i], [0, 0], 1));
    this.outer = this.rings.visuals.box("venn-out", [0, 0], [1, 1]);
    VQ.Reactive.do([this.g.frame], () => this.render({}));
  }
  geometry(W, H) {
    const top = 26, bottom = H - ATTR_H - 4;
    const avail = Math.min(W - 16, bottom - top);
    const r = avail * 0.33;
    const s = r * 1.08;                  // afstand tussen middelpunten
    const rho = s / Math.sqrt(3);
    const cx = W / 2, cy = top + (bottom - top) / 2 + rho * 0.18;
    const ang = [-150, -30, 90].map((d) => (d * Math.PI) / 180);
    const centers = ang.map((a) => [cx + rho * Math.cos(a), cy + rho * Math.sin(a)]);
    return { r, centers, cx, cy, top, bottom };
  }
  // punt diep in elk gebied (grofweg het punt het verst van een rand), voor de labels
  labelPoints(gm) {
    const { r, centers } = gm;
    const best = new Map();
    const minX = Math.min(...centers.map((c) => c[0])) - r, maxX = Math.max(...centers.map((c) => c[0])) + r;
    const minY = Math.min(...centers.map((c) => c[1])) - r, maxY = Math.max(...centers.map((c) => c[1])) + r;
    const step = r / 18;
    for (let x = minX; x <= maxX; x += step) for (let y = minY; y <= maxY; y += step) {
      let m = 0, d = Infinity;
      for (let i = 0; i < 3; i++) {
        const dd = Math.hypot(x - centers[i][0], y - centers[i][1]);
        if (dd <= r) m |= 1 << (2 - i);
        d = Math.min(d, Math.abs(dd - r));
      }
      if (!m) continue;
      const cur = best.get(m);
      if (!cur || d > cur[2]) best.set(m, [x, y, d]);
    }
    return best;
  }
  render() {
    if (!table) return;
    const { W, H } = frameSize(this.g);
    if (W < 50 || H < 80) return;
    const { Circles, Boxes } = VQ;
    const gm = this.geometry(W, H);
    if (!this.gmKey || this.gmKey !== `${W}x${H}`) {
      this.gmKey = `${W}x${H}`;
      this.lp = this.labelPoints(gm);
      VQ.Reactive.block(() => {
        for (const reg of this.regions) {
          for (const [i, circ] of reg.masks) Circles.circleAt(gm.centers[i], gm.r, circ);
          Boxes.box([0, 0], W, H, reg.box);
        }
        this.ringVis.forEach((v, i) => Circles.circleAt(gm.centers[i], gm.r, v));
        Boxes.box([4, 4], W - 8, gm.bottom - 4, this.outer);
      });
    }
    const tot = L.evaluate(table, "EN").totaal;
    // aantallen per gebied (alleen woningen waarvan alle drie bekend zijn)
    const cnt = new Array(8).fill(0);
    let onbekend = 0;
    const tt = L.truthTable(table);
    for (const r of tt) {
      if (!r.bekend) { onbekend += r.aantal; continue; }
      cnt[(r.b === L.T ? 4 : 0) | (r.k === L.T ? 2 : 0) | (r.a === L.T ? 1 : 0)] += r.aantal;
    }
    for (const reg of this.regions) {
      const v = L.verdictOf(state.op, L.code(reg.on.includes(0) ? L.T : L.F, reg.on.includes(1) ? L.T : L.F, reg.on.includes(2) ? L.T : L.F));
      reg.box.applyStyleDirective(v === L.T ? "on" : "@class-remove on");
      // NB: de klasse krijgt het voorvoegsel; zie de CSS .vq-venn-fill.vq-on
    }
    if (this.labels) this.labels.dispose();
    const lb = (this.labels = this.g.canvas.layer());
    lb.zIndex.value = 2;
    for (const [m, [x, y]] of this.lp) {
      lb.text.labelAt(fmtN(cnt[m]), [x, y - 7], "venn-count", { anchor: "middle" });
      lb.text.labelAt(fmtP(share(cnt[m], tot)), [x, y + 9], "venn-pct", { anchor: "middle" });
    }
    // namen bij de cirkels
    const nm = ["3 bomen", "30% kroon", "300 m"];
    const thrTxt = [`≥ ${state.thr.bomen} bomen`, `≥ ${state.thr.kroon}% kroon`, `≤ ${state.thr.afstand} m`];
    const isDef = state.thr.bomen === 3 && state.thr.kroon === 30 && state.thr.afstand === 300;
    gm.centers.forEach(([x, y], i) => {
      const txt = isDef ? nm[i] : thrTxt[i];
      if (i < 2) lb.text.labelAt(txt, [x + (i === 0 ? -gm.r * 0.35 : gm.r * 0.35), y - gm.r - 9], "venn-name " + "bka"[i], { anchor: "middle" });
      else lb.text.labelAt(txt, [x + gm.r + 6, y + gm.r * 0.75], "venn-name a", { anchor: "start" });
    });
    // buiten: geen van drie
    lb.text.labelAt(`Geen van drie: ${fmtN(cnt[0])} (${fmtP(share(cnt[0], tot))})`, [12, 16], "lab-muted", { anchor: "start" });
    // onbekend-noot
    const unk = L.evaluate(table, state.op).onbekend;
    $("venn-onb").textContent = onbekend
      ? `Niet in het diagram: ${fmtN(onbekend)} woningen met een onbekende waarde (meestal geen bomengetal). ` +
        (unk ? `Voor ${L.OPS[state.op].label} blijven er ${fmtN(unk)} onbekend.` : `Voor ${L.OPS[state.op].label} maakt dat niet uit: een ander criterium beslist al.`)
      : "Alle woningen in dit gebied hebben drie bekende waarden.";
    const inside = cnt[7];
    this.div.setAttribute("aria-label", `Venndiagram. ${fmtN(inside)} woningen halen alle drie, ${fmtN(cnt[0])} geen enkele. Groen gemarkeerd: de gebieden die voldoen aan ${L.OPS[state.op].label}.`);
  }
}

// ---------------------------------------------------------------------------------------------
// 3. Wat houdt het tegen

class Tegen {
  constructor() {
    this.div = $("viz-tegen");
    this.g = makeGraphic(this.div);
    this.base = null;
    VQ.Reactive.do([this.g.frame], () => this.render({}));
  }
  render() {
    if (!table) return;
    const { W, H } = frameSize(this.g);
    if (W < 50 || H < 80) return;
    if (this.base) this.base.dispose();
    const b = (this.base = this.g.canvas.layer());
    const V = b.visuals, Tx = b.text;
    const st = L.oneStep(table);
    const cf = L.counterfactual(table, "EN");
    const now = L.evaluate(table, "EN");
    const tot = now.totaal;
    const nowShare = share(now.waar, tot);
    const narrow = W < 620;
    const blocks = narrow
      ? [{ x: 0, y: 0, w: W, h: (H - ATTR_H) / 2 }, { x: 0, y: (H - ATTR_H) / 2, w: W, h: (H - ATTR_H) / 2 }]
      : [{ x: 0, y: 0, w: W / 2 - 12, h: H - ATTR_H }, { x: W / 2 + 12, y: 0, w: W / 2 - 12, h: H - ATTR_H }];

    const drawBlock = (blk, title, values, fmtVal, maxV, marker, cls) => {
      Tx.labelAt(title, [blk.x, blk.y + 12], "lab-strong", { anchor: "start" });
      const labW = 74, valW = 120;
      const x0 = blk.x + labW, x1 = blk.x + blk.w - valW;
      const rowH = Math.min(30, (blk.h - 34) / 3);
      const sc = (v) => x0 + (maxV > 0 ? v / maxV : 0) * Math.max(10, x1 - x0);
      values.forEach((v, i) => {
        const y = blk.y + 30 + i * rowH;
        const bh = Math.max(8, rowH - 10);
        Tx.labelAt(NAAM[L.CRIT[i]], [blk.x, y + bh / 2], "lab", { anchor: "start" });
        V.box("bar-bg", [x0, y], [x1, y + bh]);
        V.box(cls + " " + "bka"[i], [x0, y], [Math.max(x0 + 1, sc(v)), y + bh]);
        Tx.labelAt(fmtVal(v, i), [Math.max(x0 + 1, sc(v)) + 6, y + bh / 2], "lab", { anchor: "start" });
      });
      if (marker != null) {
        const mx = sc(marker);
        const y0 = blk.y + 24, y1 = blk.y + 30 + 3 * rowH - 6;
        V.segment("marker", [mx, y0], [mx, y1]);
        Tx.labelAt(`nu ${fmtP(marker)}`, [mx, y1 + 9], "lab-muted", { anchor: "middle" });
      }
    };
    const maxStep = Math.max(...st.per, 1);
    drawBlock(blocks[0], "Mist precies één", st.per, (v) => `${fmtN(v)} · ${fmtP(share(v, st.nietEN))}`, maxStep * 1.02, null, "bar");
    const cfShares = cf.map((c) => share(c.waar, tot));
    const maxCf = niceCeil(Math.max(...cfShares, nowShare) * 1.02);
    drawBlock(blocks[1], "Voldoet als dit overal gehaald werd", cfShares, (v) => fmtP(v), maxCf, nowShare, "bar-cf");

    // zin onder de grafiek
    const i = st.per.indexOf(Math.max(...st.per));
    const een = st.per[0] + st.per[1] + st.per[2];
    const critTxt = (c) => (state.thr[c] === L.DEFAULTS[c] ? NAAM[c] : `${c === "afstand" ? "≤" : "≥"} ${state.thr[c]}${c === "bomen" ? " bomen" : c === "kroon" ? "% kroon" : " m"}`);
    const zin = tot === 0 ? "Dit gebied heeft geen woningen."
      : st.nietEN === 0 ? (now.waar === tot ? "Alle woningen in dit gebied voldoen aan de regel." : "Geen woning voldoet zeker níet; de rest is onbekend.")
      : `${fmtN(st.nietEN)} woningen voldoen niet aan de regel. ${fmtN(een)} daarvan missen er precies één, ` +
        `${fmtN(st.twee)} ${st.twee === 1 ? "mist" : "missen"} er twee en ${fmtN(st.drie)} alle drie.` +
        (st.nietEN - een - st.twee - st.drie > 0 ? ` Bij ${fmtN(st.nietEN - een - st.twee - st.drie)} mist er één en is een ander onbekend.` : "") +
        (een > 0 ? ` Het vaakst knelt ${critTxt(L.CRIT[i])}: als dat overal gehaald werd, voldeed ${fmtP(cfShares[i])} in plaats van ${fmtP(nowShare)}.`
          : " Geen enkele woning is één stap van de regel af.");
    $("tegen-zin").textContent = zin;
    this.div.setAttribute("aria-label", "Wat houdt het tegen. " + zin);
  }
}

// ---------------------------------------------------------------------------------------------
// 4. Ranglijst (stippen, uit elkaar gezet met Separate.circlesAlongAxis)

class Rang {
  constructor() {
    this.div = $("viz-rang");
    this.g = makeGraphic(this.div);
    this.key = null;
    this.layer = null;
    // tip: één vaste laag met een vak en een tekst die alleen verplaatst worden (geen DOM-wissels onder de muis)
    this.tipLayer = this.g.canvas.layer(); this.tipLayer.zIndex.value = 20;
    this.tipBox = this.tipLayer.visuals.box("tip-bg", [0, 0], [1, 1]);
    this.tipText = this.tipLayer.text.label("", "lab-strong", { anchor: "start" });
    Svg(this.tipLayer).style.pointerEvents = "none";
    this.tipLayer.visible.value = false;
    this.hover = -1;
    VQ.Reactive.do([this.g.frame], () => this.render({}));
  }
  groups() {
    const gi = gemeenteOf();
    if (gi < 0) return { niveau: "gemeente", titel: "Gemeenten in Zuid-Holland", list: geb.gemeenten.map((g, i) => ({ index: i, naam: g[1], buurten: idx.perGem[i] })) };
    const list = [];
    geb.wijken.forEach((w, i) => { if (w[2] === gi) list.push({ index: i, naam: w[1], buurten: idx.perWijk[i] }); });
    return { niveau: "wijk", titel: `Wijken in ${geb.gemeenten[gi][1]}`, list, gemeente: gi };
  }
  render() {
    if (!table) return;
    const { W, H } = frameSize(this.g);
    if (W < 50 || H < 80) return;
    const { Circles, Separate } = VQ;
    const grp = this.groups();
    const rk = L.ranking(perBuurt, grp.list, state.op);
    const key = grp.niveau + ":" + (grp.gemeente ?? -1) + ":" + W + "x" + H;
    const left = 16, right = 16, top = 10, axisY = H - ATTR_H - 24;
    const refTab = grp.niveau === "gemeente" ? L.sumTables(perBuurt, idx.alle) : L.sumTables(perBuurt, idx.perGem[grp.gemeente]);
    const refE = L.evaluate(refTab, state.op);
    const ref = share(refE.waar, refE.totaal);
    const maxShare = niceCeil(Math.max(...rk.rows.map((r) => r.aandeel), ref, 0.001));
    const x = (f) => left + Math.sqrt(Math.max(0, f) / maxShare) * (W - left - right); // wortelschaal: kleine verschillen bij 0 blijven zichtbaar
    const maxHomes = Math.max(...rk.rows.map((r) => r.totaal), 1);
    const rad = (n) => (n <= 0 ? 2.5 : 3 + 5 * Math.sqrt(n / maxHomes)) * (grp.niveau === "wijk" ? 0.9 : 1);

    // stippen opnieuw maken als de reeks gebieden verandert
    if (key !== this.key) {
      this.key = key;
      if (this.layer) this.layer.dispose();
      this.layer = this.g.canvas.layer();
      this.axes = this.layer.layer();
      this.dotsLayer = this.layer.layer();
      this.placed = null;
      this.dots = rk.rows.map((r, i) => {
        const c = this.dotsLayer.visuals.circleAt("dotr", [0, 0], 3);
        const el = Svg(c);
        el.setAttribute("tabindex", "0");
        el.setAttribute("role", "button");
        el.addEventListener("click", () => this.pick(i));
        el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.pick(i); } });
        el.addEventListener("pointerenter", () => { this.hover = i; this.drawTip(); });
        el.addEventListener("focus", () => { this.hover = i; this.drawTip(); });
        el.addEventListener("pointerleave", () => { if (this.hover === i) { this.hover = -1; this.drawTip(); } });
        el.addEventListener("blur", () => { if (this.hover === i) { this.hover = -1; this.drawTip(); } });
        return c;
      });
      this.grp = grp;
    }
    this.rk = rk; this.x = x; this.axisY = axisY;

    // assen
    this.axes.dispose();
    this.axes = this.layer.layer(); this.axes.zIndex.value = -1;
    const A = this.axes;
    A.visuals.segment("axis", [left, axisY], [W - right, axisY]);
    const cand = [0, 0.001, 0.0025, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1].filter((f) => f < maxShare * 0.999);
    const ticks = [];
    for (const f of [...cand, maxShare]) if (!ticks.length || x(f) - x(ticks[ticks.length - 1]) >= 46) ticks.push(f);
    if (ticks[ticks.length - 1] !== maxShare) ticks[ticks.length - 1] = maxShare;
    ticks.forEach((f, k) => {
      A.visuals.segment("grid", [x(f), top], [x(f), axisY]);
      const last = k === ticks.length - 1;
      A.text.labelAt(fmtP(f, f > 0 && f < 0.01 ? 1 : 0).replace("< 0,1%", "0,1%"), [x(f), axisY + 11], "tick", { anchor: k === 0 ? "start" : last ? "end" : "middle" });
    });
    // referentie: het hele gebied waar de rij bij hoort (provincie of gemeente)
    A.visuals.segment("ref", [x(ref), top], [x(ref), axisY]);
    A.text.labelAt(`${grp.niveau === "gemeente" ? "Zuid-Holland" : geb.gemeenten[grp.gemeente][1]} ${fmtP(ref)}`,
      [x(ref) + (x(ref) > W * 0.7 ? -5 : 5), top + 6], "lab-muted", { anchor: x(ref) > W * 0.7 ? "end" : "start" });

    // posities: op de x-as het aandeel, dan uit elkaar gezet
    const cy = top + (axisY - top) / 2 + 6;
    const wanted = rk.rows.map((r) => Circles.circleAt([x(r.aandeel), cy], rad(r.totaal)));
    const opts = { padding: 1, min: top + 14, max: axisY - 2, shrink: true };
    if (this.placed) opts.previous = { circles: this.placed, keep: "sides" };
    this.placed = Separate.circlesAlongAxis(wanted, "x", opts, this.placed || undefined);
    const selIdx = this.selectedIndex();
    VQ.Reactive.block(() => {
      rk.rows.forEach((r, i) => {
        Circles.copy(this.placed[i], this.dots[i]);
        const d = this.dots[i];
        d.applyStyleDirective(r.klein ? "small" : "@class-remove small");
        d.applyStyleDirective(i === selIdx ? "sel" : "@class-remove sel");
        Svg(d).setAttribute("aria-label", `${r.naam}: ${fmtP(r.aandeel)} voldoet, ${fmtN(r.totaal)} woningen${r.klein ? ", te klein voor de ranglijst" : `, plaats ${r.rang} van ${rk.ranked.length}`}`);
      });
    });
    this.drawTip();

    // tekst en tabel
    $("rang-titel").textContent = `${grp.titel} · ${state.op === "EN" ? "aandeel dat aan de regel voldoet" : "aandeel dat voldoet aan " + L.OPS[state.op].label}`;
    $("rang-terug").hidden = grp.niveau === "gemeente";
    $("rang-zin").textContent = grp.niveau === "gemeente"
      ? "Elke stip is een gemeente, groter bij meer woningen. De as is een wortelschaal, zodat de kleine aandelen niet op één hoop liggen. Klik op een stip om die gemeente te kiezen en haar wijken te zien."
      : "Elke stip is een wijk, groter bij meer woningen (wortelschaal). Klik op een stip om die wijk te kiezen.";
    $("rang-klein").textContent = rk.klein.length
      ? `${rk.klein.length} ${grp.niveau === "gemeente" ? "gemeenten" : "wijken"} met minder dan ${L.MIN_HOMES} woningen staan grijs en tellen niet mee in de ranglijst: daar zegt een percentage weinig.`
      : `Gebieden met minder dan ${L.MIN_HOMES} woningen zouden grijs staan en niet meetellen; die zijn er hier niet.`;
    const ol = $("rang-lijst");
    ol.innerHTML = "";
    for (const r of [...rk.ranked, ...rk.klein]) {
      const li = document.createElement("li");
      if (r.klein) li.className = "klein";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = r.naam;
      btn.addEventListener("click", () => this.pick(rk.rows.indexOf(r)));
      li.append(btn, ` ${fmtP(r.aandeel)} (${fmtN(r.waar)} van ${fmtN(r.totaal)})${r.klein ? " · te klein" : ""}`);
      ol.append(li);
    }
    this.div.setAttribute("aria-label", `${grp.titel}, gesorteerd naar aandeel dat voldoet. Hoogste: ${rk.ranked[0] ? rk.ranked[0].naam + " " + fmtP(rk.ranked[0].aandeel) : "–"}. Laagste: ${rk.ranked.length ? rk.ranked[rk.ranked.length - 1].naam + " " + fmtP(rk.ranked[rk.ranked.length - 1].aandeel) : "–"}.`);
  }
  selectedIndex() {
    const a = state.area, rows = this.rk.rows;
    if (this.grp.niveau === "gemeente" && a.niveau === "gemeente") return rows.findIndex((r) => r.index === a.index);
    if (this.grp.niveau === "wijk") {
      const wi = a.niveau === "wijk" ? a.index : a.niveau === "buurt" ? geb.buurten[a.index][3] : -1;
      return rows.findIndex((r) => r.index === wi);
    }
    return -1;
  }
  pick(i) {
    const r = this.rk.rows[i];
    if (!r) return;
    setArea({ niveau: this.grp.niveau, index: r.index });
  }
  drawTip() {
    const i = this.hover;
    if (i < 0 || !this.rk || !this.placed || !this.placed[i]) { this.tipLayer.visible.value = false; return; }
    const r = this.rk.rows[i];
    const c = VQ.Circles.center(this.placed[i]);
    const { W } = frameSize(this.g);
    const txt = `${r.naam}: ${fmtP(r.aandeel)}` + (r.klein ? " (te klein)" : ` · #${r.rang}`);
    const size = this.tipLayer.text.measure(txt, "lab-strong");
    const w = size.width + 14, h = 24;
    const bx = clamp(c.x - w / 2, 2, W - w - 2), by = Math.max(2, c.y - VQ.Circles.radius(this.placed[i]).value - h - 6);
    VQ.Reactive.block(() => {
      VQ.Boxes.box([bx, by], w, h, this.tipBox);
      this.tipText.value = txt;
      VQ.Points.copy([bx + 7, by + h / 2], this.tipText);
    });
    this.tipLayer.visible.value = true;
  }
}

// ---------------------------------------------------------------------------------------------
// Laden

function setStatus(text, err = false) {
  const s = $("status");
  s.hidden = false;
  s.dataset.state = err ? "error" : "loading";
  $("status-text").textContent = text;
}

async function loadBin(url = "data/woningen.bin.gz") {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url.split("/").pop()}: HTTP ${r.status}`);
  const raw = new Uint8Array(await r.arrayBuffer());
  if (!L.isGzip(raw)) return raw.buffer; // de server heeft al uitgepakt
  if (typeof DecompressionStream === "undefined") throw new Error("deze browser kan gzip niet uitpakken (DecompressionStream ontbreekt)");
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).arrayBuffer();
}

async function main() {
  try {
    setStatus("Gegevens laden (3,7 MB)…");
    const gebouwenP = loadBin("data/gebouwen.bin.gz");
    gebouwenP.catch(() => {});
    const [g, buf, vq] = await Promise.all([
      fetch("data/gebieden.json").then((r) => { if (!r.ok) throw new Error(`gebieden.json: HTTP ${r.status}`); return r.json(); }),
      loadBin(),
      import(VQ_URL).catch((e) => { throw new Error("de grafiekbibliotheek (VisQuill) laadt niet: " + e.message); }),
    ]);
    VQ = vq;
    geb = g;
    data = L.decodeWoningen(buf);
    if (data.n !== geb.meta.woningen) throw new Error(`aantal woningen klopt niet (${data.n} ≠ ${geb.meta.woningen})`);
    idx = L.indexAreas(geb);
    perBuurt = new Uint32Array(idx.nb * L.NCODE);
    sel = new Uint8Array(idx.nb);
    sens = L.newSens();
    table = new Float64Array(L.NCODE);

    // bronnen in de uitleg
    for (const el of document.querySelectorAll("[data-bron]")) el.textContent = geb.meta.bronnen?.[el.dataset.bron] ?? "–";
    $("gemaakt").textContent = new Date(geb.meta.gemaakt).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });

    const s = L.parseHash(location.hash);
    state.thr = s.thr; state.op = s.op; state.area = validArea(s.area) ? s.area : { niveau: "provincie", index: -1 };
    if (s.kaart) state.kaart = s.kaart;

    initControls();
    fillSelects();
    $("status").hidden = true;
    $("verdict").hidden = false;
    $("app").hidden = false;

    views = [new DrempelPanel("bomen"), new DrempelPanel("kroon"), new DrempelPanel("afstand"), new Venn(), new Tegen(), new Rang()];
    areaDirty = true;
    run();
    document.documentElement.dataset.ready = "true";
    startKaart(gebouwenP);
  } catch (e) {
    console.error(e);
    setStatus("Er ging iets mis: " + e.message + ". Probeer de pagina opnieuw te laden.", true);
    document.documentElement.dataset.ready = "error";
  }
}

// ---------------------------------------------------------------------------------------------
// Kaart met lens (bovenaan): laadt na de rest, zodat de pagina niet op de kaart wacht

function areaShares() {
  const tab = new Float64Array(L.NCODE);
  const sh = (buurten) => { L.sumTables(perBuurt, buurten, tab); const e = L.evaluate(tab, state.op); return e.totaal ? e.waar / e.totaal : -1; };
  return {
    gemeenten: idx.perGem.map(sh),
    wijken: idx.perWijk.map(sh),
    buurten: Array.from({ length: idx.nb }, (_, i) => sh([i])),
  };
}

function kaartStatus(text, err = false) {
  const el = $("kaart-status");
  if (!text) { el.hidden = true; return; }
  el.hidden = false; el.dataset.state = err ? "error" : "loading";
  el.querySelector("span").textContent = text;
}

let lensTimer = 0;
function lensSentence(r) {
  clearTimeout(lensTimer);
  lensTimer = setTimeout(() => {
    if (!r || !r.tot) { $("lens-zin").textContent = "Onder de lens staan geen woningen. Schuif de kaart naar bebouwing."; return; }
    const straal = r.meters >= 1000 ? `${(r.meters / 1000).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} km` : `${Math.round(r.meters / 10) * 10} m`;
    const i = r.st.per.indexOf(Math.max(...r.st.per));
    let z = `Onder de lens (straal ${straal}): ${fmtN(r.tot)} woningen in ${fmtN(r.gebouwen)} gebouwen. ` +
      `${fmtP(r.ev.waar / r.tot)} voldoet ${opWords()}`;
    z += r.ev.onbekend ? `, bij ${fmtN(r.ev.onbekend)} is het onbekend.` : ".";
    if (r.st.per[i] > 0) z += ` ${fmtP(r.st.per[i] / r.tot)} mist alleen ${NAAM[L.CRIT[i]]}.`;
    $("lens-zin").textContent = z;
  }, 120);
}

function renderLegend() {
  const op = state.op, t = state.thr;
  const sw = (c, txt) => `<span class="lg"><i style="background:${c}"></i>${txt}</span>`;
  let html = `<div class="lg-row"><b>Gebouwen</b> (inzoomen)` + sw(KLEUR.voldoet, op === "EN" ? "voldoet aan de regel" : `voldoet (${L.OPS[op].label})`);
  if (op === "EN") html += sw(KLEUR.alleen.bomen, `mist alleen ${t.bomen} bomen`) + sw(KLEUR.alleen.kroon, `mist alleen ${t.kroon}% kroon`) + sw(KLEUR.alleen.afstand, `mist alleen ${t.afstand} m`) + sw(KLEUR.meer, "mist er meer");
  else html += sw(KLEUR.meer, "voldoet niet");
  html += sw(KLEUR.onbekend, "onbekend") + `</div>`;
  const br = areaBreaks(op);
  const lab = (x) => fmtP(x, x < 0.01 ? 1 : 0);
  html += `<div class="lg-row"><b>Gebieden</b> (uitzoomen), aandeel dat voldoet` +
    areaRamp.map((c, i) => sw(c, i === 0 ? `< ${lab(br[0])}` : i === areaRamp.length - 1 ? `≥ ${lab(br[i - 1])}` : `${lab(br[i - 1])}–${lab(br[i])}`)).join("") + `</div>`;
  if ($("legend").innerHTML !== html) $("legend").innerHTML = html;
}

async function startKaart(gebouwenP) {
  try {
    if (typeof maplibregl === "undefined" || typeof pmtiles === "undefined") throw new Error("de kaartbibliotheek (MapLibre) laadt niet");
    kaartStatus("Gebouwen laden (5,5 MB)…");
    const buf = await gebouwenP;
    const gb = G.decodeGebouwen(buf);
    const grid = G.buildGrid(gb);
    kaartStatus("Kaart laden…");
    kaart = createKaart({
      VQ, L, G, gb, grid, geb, state, container: $("kaart"), fmtN, fmtP,
      areaShares,
      onStatus: () => kaartStatus(null),
      onLens: lensSentence,
      onView: writeHash,
    });
    if (state.area.niveau !== "provincie" && !state.kaart) kaart.fitArea(state.area);
    kaart.update();
    renderLegend();
    window.__kaart = kaart;
  } catch (e) {
    console.error(e);
    kaartStatus("De kaart laadt niet: " + e.message + ". De rest van de pagina werkt wel.", true);
  }
}

main();
