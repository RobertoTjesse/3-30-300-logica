"""Build data/gebouwen.bin.gz for the lens: one row per building (with homes),
from the z15 'gebouwen' layer of 3-30-300-afweging/data/kaart.pmtiles.

Each building: centroid, bomen, kroon (x10), afstand (m), woningen, buurt.
Buildings cut by tile edges appear in several tiles: a piece is kept when its
centroid lies inside its tile, and pieces with identical values within 80 m in
neighbouring tiles are merged. Check: per-buurt home counts vs gebieden.json
(0.2 % off in total) and the truth table (111: 20,401 vs 20,393 per home).

Layout (little endian, columnar, n rows), after gzip:
  header: 'GB01', uint32 n, float64 lon0, lat0, lon1, lat1
  lon  uint16 (lon0 + v/65535*(lon1-lon0))
  lat  uint16
  kroon uint16 (65535 missing), afstand uint16 (65535 = beyond 1275 m),
  woningen uint16, buurt uint16, bomen uint8 (255 missing)
Run: python -I tools/build_gebouwen.py gebouwen_d.json data/gebouwen.bin.gz
(gebouwen_d.json from the extraction/dedupe step described above.)
"""
import sys, json, gzip, struct, array
rows = json.load(open(sys.argv[1]))
rows.sort(key=lambda r: (r[6], r[1], r[0]))
lon0, lat0 = min(r[0] for r in rows), min(r[1] for r in rows)
lon1, lat1 = max(r[0] for r in rows), max(r[1] for r in rows)
q = lambda v, a, b: max(0, min(65535, round((v - a) / (b - a) * 65535)))
cols = [array.array('H', [q(r[0], lon0, lon1) for r in rows]), array.array('H', [q(r[1], lat0, lat1) for r in rows]),
        array.array('H', [r[3] for r in rows]), array.array('H', [r[4] for r in rows]),
        array.array('H', [r[5] for r in rows]), array.array('H', [r[6] for r in rows]),
        array.array('B', [r[2] for r in rows])]
assert sys.byteorder == 'little'
with gzip.open(sys.argv[2], 'wb', 9) as f:
    f.write(b'GB01' + struct.pack('<I4d', len(rows), lon0, lat0, lon1, lat1))
    for c in cols: f.write(c.tobytes())
print(len(rows), 'buildings', sum(r[5] for r in rows), 'homes', (lon0, lat0, lon1, lat1))
