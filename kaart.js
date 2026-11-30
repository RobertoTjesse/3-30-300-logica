// 3-30-300 als logica — kaart met lens.
// MapLibre tekent de ondergrond (OpenFreeMap) en de gebouwen en buurten uit data/kaart.pmtiles, gekleurd
// naar de huidige drempels. Daarboven ligt een VisQuill-SVG met de lens: een cirkel met een sleepbaar
// middelpunt en een knop op de rand voor de straal. De lens blijft op het scherm staan; wie de kaart
// verschuift, schuift andere gebouwen onder de lens. Rond de rand staan staafjes over de woningen eronder.

const BUILDING_ZOOM = 13;
const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

// Kleuren van de gebouwen (licht kaartbeeld, dus vaste kleuren; ook in donkere modus leesbaar).
export const KLEUR = {
  voldoet: "#c2185b",
  onbekend: "#7c3aed",
  alleen: { bomen: "#65b96f", kroon: "#e0a526", afstand: "#5b8def" },
  meer: "#c5ccd6",
  leeg: "#e7eaee",
};
// Kleuren van de gebieden (aandeel dat voldoet), per operator andere grenzen.
const AREA_RAMP = ["#eef1f4", "#f8d7e3", "#eea3bf", "#dc6693", "#b8326b", "#7a0f43"];
const AREA_BREAKS = { EN: [0.001, 0.01, 0.05, 0.15, 0.35], "2v3": [0.05, 0.15, 0.3, 0.5, 0.7], OF: [0.5, 0.7, 0.85, 0.95, 0.99] };
export const areaBreaks = (op) => AREA_BREAKS[op] || AREA_BREAKS.EN;
export const areaRamp = AREA_RAMP;

export function createKaart(ctx) {
  const { VQ, L, G, gb, grid, geb, state, container, fmtN, fmtP, onStatus } = ctx;
  const { VisQuill, Reactive, Attach, Points, Circles, Boxes, Svg, Animate } = VQ;

  const tab = new Float64Array(L.NCODE);
  let raf = 0, last = null;

  // ------------------------------------------------------------------ DOM
  const mapDiv = document.createElement("div");
  mapDiv.className = "kaart-map";
  const sceneDiv = document.createElement("div");
  sceneDiv.className = "kaart-scene";
  container.append(mapDiv, sceneDiv);

  // ------------------------------------------------------------------ MapLibre
  const protocol = new pmtiles.Protocol();
  maplibregl.addProtocol("pmtiles", protocol.tile);
  const tilesUrl = new URL("data/kaart.pmtiles", location.href).href;
  const start = state.kaart || [14.3, 52.0935, 4.3215];   // zoom, lat, lon: Den Haag, Benoordenhout en het Haagse Bos
  const coarse = matchMedia("(pointer: coarse)").matches;
  const map = new maplibregl.Map({
    container: mapDiv,
    style: STYLE_URL,
    center: [start[2], start[1]], zoom: start[0],
    minZoom: 7, maxZoom: 18,
    maxBounds: [[3.2, 51.3], [5.8, 52.7]],
    attributionControl: { compact: true },
    cooperativeGestures: coarse,        // op een telefoon: één vinger scrolt de pagina, twee schuiven de kaart
    dragRotate: false, pitchWithRotate: false, touchPitch: false,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  map.addControl(new maplibregl.ScaleControl({ unit: "metric", maxWidth: 90 }), "bottom-right");
  map.on("error", (e) => { if (e && e.error) console.warn("kaart:", e.error.message || e.error); });

  let loaded = false;
  map.on("load", () => {
    map.addSource("kaart", {
      type: "vector", url: `pmtiles://${tilesUrl}`,
      promoteId: { gemeenten: "id", wijken: "id", buurten: "id" },
      attribution: "3-30-300: AHN5, BKB 2024, BAG, CBS, OSM, bomen: NEO",
    });
    const firstSymbol = (map.getStyle().layers.find((l) => l.type === "symbol") || {}).id;
    const add = (layer) => map.addLayer(layer, firstSymbol);
    for (const [key, min, max] of [["gemeenten", 0, 9], ["wijken", 9, 11], ["buurten", 11, BUILDING_ZOOM + 0.5]]) {
      add({ id: `${key}-fill`, type: "fill", source: "kaart", "source-layer": key, minzoom: min, maxzoom: max,
        paint: { "fill-color": "#eef1f4", "fill-opacity": ["interpolate", ["linear"], ["zoom"], BUILDING_ZOOM - 0.5, 0.72, BUILDING_ZOOM + 0.5, 0] } });
      add({ id: `${key}-line`, type: "line", source: "kaart", "source-layer": key, minzoom: min, maxzoom: key === "buurten" ? 16 : max,
        paint: { "line-color": key === "buurten" ? "#64748b" : "#ffffff", "line-width": key === "gemeenten" ? 1.2 : 0.7,
          "line-opacity": key === "buurten" ? ["interpolate", ["linear"], ["zoom"], 12, 0.8, 14, 0.35] : 0.9 } });
    }
    add({ id: "gemeenten-rand", type: "line", source: "kaart", "source-layer": "gemeenten", minzoom: 9,
      paint: { "line-color": "#334155", "line-width": 1.2, "line-opacity": 0.5 } });
    add({ id: "gebouwen", type: "fill", source: "kaart", "source-layer": "gebouwen", minzoom: BUILDING_ZOOM,
      paint: { "fill-color": KLEUR.leeg, "fill-outline-color": "rgba(15,23,42,0.18)",
        "fill-opacity": ["interpolate", ["linear"], ["zoom"], BUILDING_ZOOM, 0.6, BUILDING_ZOOM + 1, 0.95] } });
    for (const key of ["gemeenten", "wijken", "buurten"]) {
      add({ id: `${key}-sel`, type: "line", source: "kaart", "source-layer": key, filter: ["==", ["get", "id"], -1],
        paint: { "line-color": "#0f172a", "line-width": 2.5, "line-dasharray": [2, 1.2] } });
    }
    loaded = true;
    // bronvermelding (OpenFreeMap, OpenMapTiles, OpenStreetMap): op een breed scherm open; op een smal scherm
    // dicht achter het i-knopje, want open zou ze over het label "Made with VisQuill" vallen
    if (container.clientWidth < 640) container.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
    paintBuildings(); paintAreas(); paintSelection();
    onStatus && onStatus("ok");
  });
  map.on("move", schedule);
  map.on("moveend", () => {
    const c = map.getCenter();
    state.kaart = [Math.round(map.getZoom() * 100) / 100, Math.round(c.lat * 1e5) / 1e5, Math.round(c.lng * 1e5) / 1e5];
    ctx.onView && ctx.onView();
  });

  // Kleur per gebouw: dezelfde codes (bomen·9 + kroon·3 + afstand) als logic.js, als MapLibre-expressie.
  let paintedKey = "";
  function paintBuildings() {
    if (!loaded) return;
    const t = state.thr, op = state.op;
    const key = `${t.bomen}/${t.kroon}/${t.afstand}/${op}`;
    if (key === paintedKey) return;
    paintedKey = key;
    const num = (p, dflt) => ["to-number", ["get", p], dflt];
    const b = ["case", ["any", ["!", ["has", "bomen"]], ["==", num("bomen", 255), 255]], 2, [">=", num("bomen", 0), t.bomen], 1, 0];
    const k = ["case", ["any", ["!", ["has", "kroon"]], ["==", num("kroon", 65535), 65535]], 2, [">=", num("kroon", 0), t.kroon * 10], 1, 0];
    // afstand ontbreekt in de tegels als het verder is dan 1275 m (to-number(null) zou 0 geven: dus eerst "has")
    const a = ["case", ["!", ["has", "afstand"]], 0, ["<=", num("afstand", 65535), t.afstand], 1, 0];
    const match = ["match", ["+", ["*", 9, b], ["*", 3, k], a]];
    for (let c = 0; c < L.NCODE; c++) match.push(c, colourOfCode(c, op));
    match.push(KLEUR.meer);
    map.setPaintProperty("gebouwen", "fill-color", ["case", ["<=", num("woningen", 0), 0], KLEUR.leeg, match]);
  }
  function colourOfCode(c, op) {
    const v = L.verdictOf(op, c);
    if (v === L.T) return KLEUR.voldoet;
    if (v === L.U) return KLEUR.onbekend;
    if (op !== "EN") return KLEUR.meer;
    const vals = L.decodeCode(c);
    const fails = vals.filter((x) => x === L.F).length, trues = vals.filter((x) => x === L.T).length;
    if (fails === 1 && trues === 2) return KLEUR.alleen[L.CRIT[vals.indexOf(L.F)]];
    return KLEUR.meer;
  }

  // Gebieden: aandeel dat voldoet, als feature-state (uit de per-woning-telling van de pagina).
  let areaTimer = 0, areaKey = "";
  function paintAreas() {
    if (!loaded || !ctx.areaShares) return;
    clearTimeout(areaTimer);
    areaTimer = setTimeout(() => {
      const t = state.thr, key = `${t.bomen}/${t.kroon}/${t.afstand}/${state.op}`;
      if (key === areaKey) return;
      areaKey = key;
      const sh = ctx.areaShares();
      for (const lv of ["gemeenten", "wijken", "buurten"]) {
        const arr = sh[lv];
        for (let i = 0; i < arr.length; i++) map.setFeatureState({ source: "kaart", sourceLayer: lv, id: i }, { s: arr[i] });
        const s = ["coalesce", ["feature-state", "s"], -1];
        const br = areaBreaks(state.op);
        map.setPaintProperty(`${lv}-fill`, "fill-color", ["case", ["<", s, 0], "#eef1f4",
          ["step", s, AREA_RAMP[0], br[0], AREA_RAMP[1], br[1], AREA_RAMP[2], br[2], AREA_RAMP[3], br[3], AREA_RAMP[4], br[4], AREA_RAMP[5]]]);
      }
    }, 120);
  }
  function paintSelection() {
    if (!loaded) return;
    const a = state.area;
    for (const lv of ["gemeenten", "wijken", "buurten"]) {
      const on = (lv === "gemeenten" && a.niveau === "gemeente") || (lv === "wijken" && a.niveau === "wijk") || (lv === "buurten" && a.niveau === "buurt");
      map.setFilter(`${lv}-sel`, ["==", ["get", "id"], on ? a.index : -1]);
    }
  }
  function fitArea(a) {
    const box = a.niveau === "gemeente" ? geb.bbox.gemeenten[a.index] : a.niveau === "wijk" ? geb.bbox.wijken[a.index] : a.niveau === "buurt" ? geb.bbox.buurten[a.index] : null;
    paintSelection();
    if (!box || !(box[2] > box[0])) return;
    map.fitBounds([[box[0], box[1]], [box[2], box[3]]], { padding: 40, maxZoom: 16, duration: 900 });
    centreLens();
  }

  // ------------------------------------------------------------------ VisQuill-lens
  const rvg = VisQuill.create(sceneDiv, "vq-");
  const svgRoot = Svg.get(rvg);
  svgRoot.style.pointerEvents = "none";
  svgRoot.setAttribute("aria-hidden", "true");
  const canvas = rvg.canvas;
  const { W: W0, H: H0 } = size();
  function size() { return { W: Boxes.width(rvg.frame).value, H: Boxes.height(rvg.frame).value }; }
  const maxRadius = () => { const { W, H } = size(); return Math.max(50, Math.min(W, H) / 2 - 70); };
  const defaultRadius = () => { const { W, H } = size(); return Math.max(55, Math.min(190, Math.min(W, H) / 2 - 80)); };

  // sluier buiten de lens (spotlight)
  const veil = canvas.layer();
  const veilBox = veil.visuals.box("veil", [0, 0], [1, 1]);
  const veilFrame = veil.mask.box("white", [0, 0], [1, 1]);
  const veilHole = veil.mask.circleAt("black", [0, 0], 1);

  // glasplaat: vangt de wijzer alleen tijdens het slepen van een lenshandvat, zodat de kaart niet meeschuift
  const glass = canvas.visuals.box("glass", [0, 0], [1, 1]);
  Svg.get(glass).style.pointerEvents = "none";

  let placed = W0 > 0;
  const lens = canvas.layer();
  const radius = lens.values.real(Math.min(defaultRadius(), maxRadius()));
  const rim = lens.visuals.circle("lens-rim");
  Attach.circleRadiusToValue(rim, radius);
  const ring = lens.visuals.circle("lens-ring");
  Reactive.do([radius], () => Circles.circleAt([0, 0], radius.value + 0.5, ring));

  // banden met staafjes: boven per criterium, onder "mist alleen dit"
  const SPAN = Math.PI * 0.62;
  const bandOffset = lens.values.real(9);
  const barWidth = lens.values.real(20);
  const maxBar = lens.values.real(50);
  const gridDist = lens.values.real(68);
  Reactive.do([maxBar], () => { gridDist.value = 9 + 9 + maxBar.value; });
  const crits = L.CRIT;
  function band(angle, title, reverse = false) {
    // de band zelf: een gladde boog; de staafjes staan op een tweede (onzichtbare) boog met K stukjes per
    // staaf, op het middelste stukje, zodat ze op de boog staan en niet op een koorde
    const K = 5;
    const grid100 = lens.visuals.polyline("lens-grid", 41);       // 100%-lijn: zo ver reikt een volle staaf
    Attach.polylineToCircle(grid100, rim, SPAN, { angle, distance: gridDist });
    const arc = lens.visuals.polyline("lens-band", 41);
    Attach.polylineToCircle(arc, rim, SPAN, { angle, distance: bandOffset });
    const line = lens.shapes.polyline(crits.length * K + 1);
    Attach.polylineToCircle(line, rim, SPAN, { angle, distance: bandOffset });
    const bars = crits.map((c, j) => {
      const i = (reverse ? crits.length - 1 - j : j) * K + Math.floor(K / 2);   // onder loopt de boog van rechts naar links
      const height = lens.values.real(0);
      const foot = lens.values.pin();
      Attach.pointToShapeSegment(foot, line, i, { distance: 9 });
      const rect = lens.visuals.rectangle("lens-bar " + c[0]);
      Attach.rectangleToPoint(rect, foot, { width: barWidth, height, anchorY: "bottom" });
      const cap = lens.text.label("", "lens-cap", { oriented: true, flip: "auto" });
      Attach.pointToShapeSegment(cap, line, i);
      const val = lens.text.label("", "lens-val", { oriented: true, flip: "auto" });
      Attach.pointToRectangleEdge(val, rect, { distance: 9, orientation: "relative" });
      return { height, cap, val, rect };
    });
    const tline = lens.shapes.polyline(24);
    Attach.polylineToCircle(tline, rim, SPAN * 0.9, { angle, distance: -13 });
    const ttl = lens.text.labelAlongPolyline(title, tline, "lens-title", { anchor: "middle", at: 0.5, flip: "auto" });
    return { line, bars, ttl };
  }
  const top = band(-Math.PI / 2, "haalt dit criterium");
  const bottom = band(Math.PI / 2, "mist alleen dit", true);

  // midden: uitkomst
  const info = lens.layer();
  const pill = info.visuals.box("lens-pill", [0, 0], [1, 1]);
  const l1 = info.text.label("", "lens-big", { anchor: "middle" });
  const l2 = info.text.label("", "lens-small", { anchor: "middle" });

  // handvatten: middelpunt (verplaatsen) en knop op de rand (straal)
  const { W: fw, H: fh } = { W: W0 || 800, H: H0 || 500 };
  const move = canvas.handles.disk("lens-move", [fw / 2, fh / 2]);
  Attach.pointToPoint(lens.anchor, move, { orientation: "absolute" });
  const knob = lens.handles.disk("lens-knob", [radius.value, 0]);
  const rLabel = lens.text.label("", "lens-radius", { anchor: "start" });
  for (const [h, lab] of [[move, "Lens verplaatsen (pijltjestoetsen)"], [knob, "Straal van de lens (pijltjestoetsen of + en −)"]]) {
    const el = Svg.get(h);
    el.setAttribute("tabindex", "0");
    el.setAttribute("role", "slider");
    el.setAttribute("aria-label", lab);
    el.style.pointerEvents = "all";
  }

  let dragging = 0;
  for (const h of [move, knob]) {
    Reactive.do([h.active], () => {
      dragging += h.active.value ? 1 : -1;
      dragging = Math.max(0, dragging);
      Svg.get(glass).style.pointerEvents = dragging ? "all" : "none";
      container.classList.toggle("dragging", dragging > 0);
    }, false);
  }
  // de rand blijft binnen het kaartbeeld
  function clampMove() {
    const { W, H } = size();
    if (!(W > 0 && H > 0)) return;
    const mx = Math.min(W / 2, radius.value + 10), my = Math.min(H / 2, radius.value + 10);
    const x = Math.min(W - mx, Math.max(mx, move.x)), y = Math.min(H - my, Math.max(my, move.y));
    if (x !== move.x || y !== move.y) Points.copy([x, y], move);
  }
  Reactive.do([move], () => { clampMove(); schedule(); });
  Reactive.do([knob], () => {
    if (!knob.active.value) return;
    const r = Math.min(maxRadius(), Math.max(40, Math.hypot(knob.x, knob.y)));
    radius.value = r;
    Points.copy([r, 0], knob);
  });
  Reactive.do([radius], () => {
    const r = radius.value;
    if (!knob.active.value) Points.copy([r, 0], knob);
    Points.copy([r + 16, 0], rLabel);
    barWidth.value = Math.max(10, Math.min(30, ((r + 9) * SPAN) / crits.length * 0.42));
    maxBar.value = Math.max(22, Math.min(60, r * 0.4));
    const py = Math.min(r * 0.46, r - 46);
    Boxes.box([-80, py - 21], 160, 42, pill);
    Points.copy([0, py - 7], l1);
    Points.copy([0, py + 10], l2);
    clampMove();
    schedule();
  });
  Reactive.do([move, radius, rvg.frame], () => {
    const { W, H } = size();
    Boxes.box([0, 0], W, H, veilBox);
    Boxes.box([0, 0], W, H, veilFrame);
    Boxes.box([0, 0], W, H, glass);
    Circles.circleAt(move, radius.value, veilHole);
  });
  Reactive.do([rvg.frame], () => {
    const { W, H } = size();
    if (!(W > 0 && H > 0)) return;
    if (radius.value > maxRadius()) radius.value = maxRadius();
    clampMove();
    if (!placed) { centreLens(); placed = true; }
  });
  function centreLens() {
    const { W, H } = size();
    if (W > 0) Points.copy([W / 2, H / 2 + (H > 520 ? 10 : 0)], move);
  }

  // toetsenbord
  Svg.get(move).addEventListener("keydown", (e) => {
    const d = e.shiftKey ? 40 : 10;
    const dx = { ArrowLeft: -d, ArrowRight: d }[e.key] || 0, dy = { ArrowUp: -d, ArrowDown: d }[e.key] || 0;
    if (!dx && !dy) return;
    e.preventDefault();
    Points.copy([move.x + dx, move.y + dy], move);
  });
  Svg.get(knob).addEventListener("keydown", (e) => {
    const d = { ArrowRight: 8, ArrowUp: 8, "+": 8, "=": 8, ArrowLeft: -8, ArrowDown: -8, "-": -8 }[e.key];
    if (!d) return;
    e.preventDefault();
    radius.value = Math.min(maxRadius(), Math.max(40, radius.value + d));
  });

  // ------------------------------------------------------------------ tellen onder de lens
  function schedule() { if (!raf) raf = requestAnimationFrame(recount); }
  function recount() {
    raf = 0;
    const x = move.x, y = move.y, r = radius.value;
    if (!(r > 0) || !Number.isFinite(x)) return;
    const c = map.unproject([x, y]), e = map.unproject([x + r, y]);
    const meters = G.haversine(c.lng, c.lat, e.lng, e.lat);
    const res = G.countCircle(gb, grid, c.lng, c.lat, meters, state.thr, tab);
    const tot = res.woningen;
    const ev = L.evaluate(tab, state.op);
    const m = L.marginals(tab);
    const st = L.oneStep(tab);
    const t = state.thr;
    const caps = [`≥ ${t.bomen} bomen`, `≥ ${t.kroon}% kroon`, `≤ ${t.afstand} m`];
    const anim = (real, v) => { Animate.real.follow(real, v); };
    const pct = (x) => (tot ? fmtP(x / tot, x / tot < 0.1 && x > 0 ? 1 : 0) : "–");
    crits.forEach((cname, i) => {
      top.bars[i].cap.value = caps[i];
      bottom.bars[i].cap.value = caps[i];
      anim(top.bars[i].height, tot ? (m[i].waar / tot) * maxBar.value : 0);
      anim(bottom.bars[i].height, tot ? (st.per[i] / tot) * maxBar.value : 0);
      top.bars[i].val.value = pct(m[i].waar);
      bottom.bars[i].val.value = pct(st.per[i]);
    });
    const opName = state.op === "EN" ? "voldoet" : `voldoet (${L.OPS[state.op].label})`;
    if (tot === 0) { l1.value = "geen woningen"; l2.value = "schuif de kaart"; }
    else {
      l1.value = `${fmtP(ev.waar / tot)} ${opName}`;
      l2.value = `${fmtN(ev.waar)} van ${fmtN(tot)} woningen` + (ev.onbekend ? ` · ${fmtN(ev.onbekend)} onbekend` : "");
    }
    rLabel.value = meters >= 1000 ? `${(meters / 1000).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} km` : `${Math.round(meters / 10) * 10} m`;
    // vak om de tekst passend maken
    const w = Math.max(info.text.measure(l1.value, "lens-big").width, info.text.measure(l2.value, "lens-small").width) + 22;
    const py = Math.min(r * 0.46, r - 46);
    Boxes.box([-w / 2, py - 21], w, 42, pill);
    last = { tot, ev, m, st, meters, gebouwen: res.gebouwen, lon: c.lng, lat: c.lat };
    Svg.get(knob).setAttribute("aria-valuetext", rLabel.value);
    ctx.onLens && ctx.onLens(last);
  }

  return {
    map,
    update() { paintBuildings(); paintAreas(); schedule(); },
    fitArea,
    paintSelection,
    get last() { return last; },
    radius, move,
  };
}
