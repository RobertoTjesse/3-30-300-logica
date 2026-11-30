import sys, gzip, math, json, struct
from pmtiles.reader import Reader, MmapSource, all_tiles
import mapbox_vector_tile as mvt
src, out = sys.argv[1], sys.argv[2]
r = Reader(MmapSource(open(src,'rb')))
def ring_centroid(coords):
    # area-weighted centroid of polygon (outer rings only) in tile coords
    A=cx=cy=0.0
    for ring in coords:
        for i in range(len(ring)-1):
            x0,y0=ring[i]; x1,y1=ring[i+1]; c=x0*y1-x1*y0; A+=c; cx+=(x0+x1)*c; cy+=(y0+y1)*c
    if abs(A)<1e-9:
        pts=[p for ring in coords for p in ring]; return sum(p[0] for p in pts)/len(pts), sum(p[1] for p in pts)/len(pts)
    return cx/(3*A), cy/(3*A)
rows=[]; seen=0
for (z,x,y), data in all_tiles(r.get_bytes):
    if z!=15: continue
    if data[:2]==b'\x1f\x8b': data=gzip.decompress(data)
    t=mvt.decode(data, default_options={'y_coord_down':True})
    L=t.get('gebouwen'); 
    if not L: continue
    ext=L['extent']
    for f in L['features']:
        g=f['geometry']; seen+=1
        polys = [g['coordinates']] if g['type']=='Polygon' else g['coordinates']
        # centroid over all parts, weighted by area
        tot=0; sx=sy=0
        for p in polys:
            ring=p[0]; A=0
            for i in range(len(ring)-1): A+=ring[i][0]*ring[i+1][1]-ring[i+1][0]*ring[i][1]
            A=abs(A)/2 or 1e-6; cx,cy=ring_centroid([ring]); sx+=cx*A; sy+=cy*A; tot+=A
        cx,cy=sx/tot,sy/tot
        if not (0<=cx<ext and 0<=cy<ext): continue
        n=2**z; X=(x+cx/ext)/n; Y=(y+cy/ext)/n
        lon=X*360-180; lat=math.degrees(math.atan(math.sinh(math.pi*(1-2*Y))))
        p=f['properties']; rows.append((lon,lat,p.get('bomen',255),p.get('kroon',65535),p.get('afstand',65535),p.get('woningen',0),p.get('buurt',-1),x,y))
print('features seen',seen,'kept',len(rows),'homes',sum(r[5] for r in rows))
json.dump(rows, open(out,'w'))
