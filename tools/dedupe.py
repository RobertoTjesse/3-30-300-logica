import json, collections
rows=json.load(open('gebouwen_t.json')); g=json.load(open('3-30-300-afweging/data/gebieden.json'))
key=collections.defaultdict(list)
for i,r in enumerate(rows): key[tuple(r[2:7])].append(i)
drop=set(); merged={}
for k,idx in key.items():
    if len(idx)<2: continue
    for a in idx:
        if a in drop: continue
        for b in idx:
            if b<=a or b in drop: continue
            ra,rb=rows[a],rows[b]
            if (ra[7],ra[8])==(rb[7],rb[8]) or abs(ra[7]-rb[7])>1 or abs(ra[8]-rb[8])>1: continue
            dx=(ra[0]-rb[0])*68000; dy=(ra[1]-rb[1])*111000
            if dx*dx+dy*dy<80**2:
                drop.add(b); ra[0]=(ra[0]+rb[0])/2; ra[1]=(ra[1]+rb[1])/2
out=[r[:7] for i,r in enumerate(rows) if i not in drop]
byb=collections.Counter()
for r in out: byb[r[6]]+=r[5]
diff=[(i,b[5],byb[i]) for i,b in enumerate(g['buurten']) if b[5]!=byb[i]]
print('kept',len(out),'homes',sum(r[5] for r in out),'buurten mismatching',len(diff), 'abs diff', sum(abs(a-b) for _,a,b in diff)); print(diff[:12])
json.dump(out,open('gebouwen_d.json','w'))
