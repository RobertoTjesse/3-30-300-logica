# 3-30-300 als logica

*English: the 3-30-300 rule taken literally as logic (three minimums joined by AND, with Kleene logic for missing data), for 1.8 million homes in Zuid-Holland.*

Pagina: https://robertotjesse.github.io/3-30-300-logica/

De 3-30-300-regel (Konijnendijk, 2023) bestaat uit drie minimums. Een woning voldoet als ze alle drie haalt:

- minstens **3** bomen in zicht, **én**
- minstens **30%** boomkronen binnen 500 m, **én**
- hoogstens **300 m** lopen naar groen.

De zusterpagina's middelen of wegen de drie. Dan kan een goede score een slechte verbergen. Deze pagina rekent daarom met logica:

- **Waarheidstabel**: hoeveel woningen elke combinatie van ja en nee hebben, met een Venndiagram.
- **Onbekend is geen nee**: ontbreekt een gegeven (meestal het aantal bomen), dan rekent de pagina met drie waarden (Kleene). De uitkomst is alleen ja of nee als dat vaststaat, wat de onbekende ook is. Anders telt ze apart als onbekend.
- **Wat houdt het tegen**: hoeveel woningen precies één criterium missen, en welk deel zou voldoen als dat criterium overal gehaald werd.
- **Drempels**: sleep de 3, de 30 en de 300 en zie direct het effect, ook op de hele regel.
- **EN, 2 van 3, OF**: om te zien hoeveel de keuze uitmaakt. Alleen EN is de regel.
- **Ranglijst** van gemeenten en wijken. Gebieden met minder dan 50 woningen tellen niet mee.

De weergave (drempels, operator, gebied) staat in de link, zodat je die kunt delen.

## Bestanden

- `index.html`, `style.css`, `app.js`: de pagina. Geen bouwstap.
- `logic.js`: alle rekenregels, zonder DOM. Werkt in de browser en in Node.
- `data/`: dezelfde gegevens als [3-30-300-afweging](https://github.com/RobertoTjesse/3-30-300-afweging) (`woningen.bin.gz`: per woning kroon, afstand en bomen; `gebieden.json`: gemeenten, wijken en buurten).
- `tests/logic.test.mjs`: controleert de uitkomsten tegen een onafhankelijke berekening in Python, en de logica op kleine voorbeelden.

## Zelf draaien

```sh
python3 -m http.server     # en open http://localhost:8000
node --test tests/         # Node 22 of nieuwer
```

## Grafieken

De grafieken zijn gemaakt met [VisQuill GDK](https://visquill.com) 1.1.0, geladen van jsDelivr. De bibliotheek zit niet in deze repository: de niet-commerciële licentie staat verspreiden niet toe. Het label "Made with VisQuill" hoort bij die licentie en blijft zichtbaar.

## Zusterpagina's

- [3-30-300-regel](https://robertotjesse.github.io/3-30-300-regel/): de analyse en de kaart
- [3-30-300-v2](https://robertotjesse.github.io/3-30-300-v2/): de kaart met gewichten
- [3-30-300-afweging](https://robertotjesse.github.io/3-30-300-afweging/): zelf afwegen
