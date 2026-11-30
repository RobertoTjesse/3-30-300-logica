# Data voor de lens (data/gebouwen.bin.gz)

Gemaakt uit de laag `gebouwen` (zoom 15) van `3-30-300-afweging/data/kaart.pmtiles`.

```sh
python3 -m venv venv && venv/bin/pip install pmtiles mapbox-vector-tile
# in een map met een clone van 3-30-300-afweging ernaast:
venv/bin/python -I extract.py 3-30-300-afweging/data/kaart.pmtiles gebouwen_t.json   # 1. zwaartepunten per gebouw (+ tegel)
venv/bin/python -I dedupe.py                                                          # 2. gebouwen op tegelranden samenvoegen -> gebouwen_d.json
venv/bin/python -I build_gebouwen.py gebouwen_d.json ../data/gebouwen.bin.gz          # 3. binair bestand
```

`dedupe.py` leest `gebouwen_t.json` en `3-30-300-afweging/data/gebieden.json` uit de huidige map
en drukt per buurt het verschil met het aantal woningen af (totaal 0,2 %).
