// 3-30-300 als logica — gebouwen voor de lens (pure module, geen DOM; ook voor node).
//
// data/gebouwen.bin.gz: één rij per gebouw met woningen (zie tools/build_gebouwen.py):
//   'GB01', uint32 n, float64 lon0, lat0, lon1, lat1, daarna kolommen van n:
//   lon uint16, lat uint16 (gekwantiseerd in de bbox), kroon uint16 (×10, 65535 ontbreekt),
//   afstand uint16 (65535 = verder dan 1275 m), woningen uint16, buurt uint16, bomen uint8 (255 ontbreekt).
// De lens telt woningen: elk gebouw weegt met zijn aantal woningen.

import { NCODE, MISSING_BOMEN, MISSING_KROON, T, F, U } from "./logic.js";

const R_EARTH = 6371008.8;          // m
const DEG = Math.PI / 180;

/** Leest de (uitgepakte) buffer van gebouwen.bin. */
export function decodeGebouwen(buffer) {
  const buf = buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== "GB01") throw new Error("gebouwen.bin: onbekend formaat " + JSON.stringify(magic));
  const n = dv.getUint32(4, true);
  const lon0 = dv.getFloat64(8, true), lat0 = dv.getFloat64(16, true), lon1 = dv.getFloat64(24, true), lat1 = dv.getFloat64(32, true);
  const H = 40;
  if (buf.byteLength !== H + n * 13) throw new Error(`gebouwen.bin: lengte ${buf.byteLength}, verwacht ${H + n * 13}`);
  const u16 = (k) => new Uint16Array(buf, H + k * 2 * n, n);
  const qlon = u16(0), qlat = u16(1);
  const lon = new Float64Array(n), lat = new Float64Array(n);
  const sx = (lon1 - lon0) / 65535, sy = (lat1 - lat0) / 65535;
  for (let i = 0; i < n; i++) { lon[i] = lon0 + qlon[i] * sx; lat[i] = lat0 + qlat[i] * sy; }
  return {
    n, bbox: [lon0, lat0, lon1, lat1], lon, lat,
    kroon: u16(2), afstand: u16(3), woningen: u16(4), buurt: u16(5),
    bomen: new Uint8Array(buf, H + 12 * n, n),
  };
}

/** Afstand in meters tussen twee punten (haversine). */
export function haversine(lon1, lat1, lon2, lat2) {
  const dLat = (lat2 - lat1) * DEG, dLon = (lon2 - lon1) * DEG;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Rasterindex over de gebouwen: cellen van ongeveer `cell` meter. Gebouwen worden per cel
 * gesorteerd (order), cellStart[c]..cellStart[c+1] zijn de gebouwen in cel c.
 */
export function buildGrid(g, cell = 250) {
  const [lon0, lat0, lon1, lat1] = g.bbox;
  const midLat = (lat0 + lat1) / 2;
  const dLat = cell / (R_EARTH * DEG);
  const dLon = cell / (R_EARTH * DEG * Math.cos(midLat * DEG));
  const nx = Math.max(1, Math.ceil((lon1 - lon0) / dLon) + 1), ny = Math.max(1, Math.ceil((lat1 - lat0) / dLat) + 1);
  const cellOf = new Int32Array(g.n);
  const counts = new Int32Array(nx * ny + 1);
  for (let i = 0; i < g.n; i++) {
    const cx = Math.min(nx - 1, Math.floor((g.lon[i] - lon0) / dLon)), cy = Math.min(ny - 1, Math.floor((g.lat[i] - lat0) / dLat));
    const c = cy * nx + cx; cellOf[i] = c; counts[c + 1]++;
  }
  for (let c = 0; c < nx * ny; c++) counts[c + 1] += counts[c];
  const cellStart = counts.slice();
  const fill = counts.slice(0, nx * ny);
  const order = new Int32Array(g.n);
  for (let i = 0; i < g.n; i++) order[fill[cellOf[i]]++] = i;
  return { lon0, lat0, dLon, dLat, nx, ny, cellStart, order };
}

/**
 * Telt de woningen van de gebouwen waarvan het midden binnen `radius` meter van (lon, lat) ligt,
 * per combinatie (27 codes zoals in logic.js), bij de drempels `thr`.
 * Met grid = null: alle gebouwen langs (ter controle). Geeft { gebouwen, woningen } en vult `out`.
 */
export function countCircle(g, grid, lon, lat, radius, thr, out = new Float64Array(NCODE)) {
  out.fill(0);
  const tB = thr.bomen | 0, tK = (thr.kroon | 0) * 10, tA = thr.afstand | 0;
  // lokaal vlak: meters per graad rond het middelpunt; daarna exact met haversine nabij de rand
  const mLat = R_EARTH * DEG, mLon = R_EARTH * DEG * Math.cos(lat * DEG);
  const r2 = radius * radius;
  // marge voor de vlakke benadering: groeit met de straal (de breedtegraad verschilt over de cirkel)
  const eps = 0.0004 + 4 * (radius / R_EARTH) * (1 + Math.abs(Math.tan(lat * DEG)));
  let gebouwen = 0, woningen = 0;
  const visit = (i) => {
    const dx = (g.lon[i] - lon) * mLon, dy = (g.lat[i] - lat) * mLat;
    const d2 = dx * dx + dy * dy;
    if (d2 > r2 * (1 + eps)) return;                    // zeker buiten
    if (d2 > r2 * (1 - eps) && haversine(lon, lat, g.lon[i], g.lat[i]) > radius) return;
    const bv = g.bomen[i], kv = g.kroon[i], av = g.afstand[i], w = g.woningen[i];
    const b = bv === MISSING_BOMEN ? U : bv >= tB ? T : F;
    const k = kv === MISSING_KROON ? U : kv >= tK ? T : F;
    const a = av <= tA ? T : F;
    out[b * 9 + k * 3 + a] += w;
    gebouwen++; woningen += w;
  };
  if (!grid) { for (let i = 0; i < g.n; i++) visit(i); return { gebouwen, woningen }; }
  const rLon = (radius * (1.001 + eps)) / mLon, rLat = (radius * (1.001 + eps)) / mLat;
  const x0 = Math.max(0, Math.floor((lon - rLon - grid.lon0) / grid.dLon)), x1 = Math.min(grid.nx - 1, Math.floor((lon + rLon - grid.lon0) / grid.dLon));
  const y0 = Math.max(0, Math.floor((lat - rLat - grid.lat0) / grid.dLat)), y1 = Math.min(grid.ny - 1, Math.floor((lat + rLat - grid.lat0) / grid.dLat));
  const { cellStart, order, nx } = grid;
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      const c = cy * nx + cx;
      for (let j = cellStart[c], e = cellStart[c + 1]; j < e; j++) visit(order[j]);
    }
  }
  return { gebouwen, woningen };
}
