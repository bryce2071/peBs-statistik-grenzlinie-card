# Hinweise für Claude

**Erster Schritt bei jeder Änderung** (Regel des Nutzers vom 2.1.2027): die Prüfliste durchgehen – `docs/pruefliste.md` im Repo
peBs-ha-assistent. Sind alle festen Regeln in dieser Karte enthalten und richtig umgesetzt, und stimmen die Hilfetexte hinter dem
Fragezeichen noch? Was fehlt oder falsch ist, gleich mit ändern und ihm danach sagen. Schnellprüfung (zeigt nur Abweichungen):
`python werkzeuge/karten_pruefen.py <Repo-Ordner>` im Repo peBs-ha-assistent.

## Versionsnummern und Releases

- Umbenannt am 28.12.2026: Das Repo hieß bis dahin `peBs-statistik-grenzlinie-card`. GitHub leitet alte Adressen weiter; der Marketplace
  behält in Home Assistant Ordner und Karten-Adresse unverändert – dort heißt also nichts neu.
- Jede Änderung an `statistik-grenzlinie-card.js` bekommt eine neue Versionsnummer `x.y.z`: Fehlerbehebung → z, neue Funktion → y, große Umstellung → x.
- Die Nummer steht hier:
  - `statistik-grenzlinie-card.js` (`VERSION`)
- Nach dem Push auf `main` legt die Action „Release“ (`.github/workflows/release.yml`) Tag und GitHub-Release mit dieser Nummer an (ohne „v“, z. B. `1.4.0`). Die Commit-Texte seit dem letzten Release werden zu den Release-Notes, die Home Assistant im Update-Dialog zeigt – deshalb als Betreff „x.y.z: Was ist neu“ und darunter kurz auf Deutsch, was sich ändert.
- Ohne neue Nummer gibt es kein Release, und der Marketplace in Home Assistant bietet kein Update an; die Action schlägt dann fehl. Tags und Releases nicht von Hand anlegen oder verschieben.
- In Home Assistant installieren: warten, bis GitHub das Release in der Liste zeigt (`gh api repos/bryce2071/peBs-ha-statistik-grenzlinie-card/releases --jq '.[0].tag_name'` ergibt `x.y.z`; das dauert manchmal einige Minuten, vorher sieht es der Marketplace nicht), dann im Marketplace `update_information` und `download` für dieses Repo, danach die App bzw. den Browser neu laden.

## Position halten (gemeinsamer Baustein)

- `PebsPosition` steht vor den übrigen gemeinsamen Bausteinen und ist in allen peBs-Karten gleich (zuletzt aus peBs
  Einkäufe, Stand 28.12.2026) – Änderungen in allen Karten mitziehen. Eingebunden mit `PebsPosition.anbinden(this.shadowRoot)`
  direkt nach `attachShadow`: Was angetippt wurde, bleibt beim Neuzeichnen an seiner Stelle (verschwindet es, rückt das
  Nächste nach); ohne Tippen bleibt stehen, was oben im Bild ist. Eigenes Rollen, Mausrad, Tasten und eine Größenänderung
  des Bildes (Handy-Tastatur) beenden den Halt.
- Von selbst rollt die Karte nur über `PebsPosition.zeigen(el)`: nur so weit, dass der Anfang zu sehen ist
  (`{ ganz: true }`: das ganze Element, wenn es passt) – kein `scrollIntoView` mit `block: "start"`/`"center"`, nie von
  selbst ganz nach oben. `{ oben: true }` nur für Sprünge aus einer anderen Karte (Link mit Parameter).
- `PebsPosition` ab 1.3.1: fängt `wurzel.innerHTML = …` ab und hält die Höhe der Karte, bis die neue `ha-card` ihren
  Inhalt zeigt (Lit zeichnet erst im nächsten Microtask – vorher rollte die Seite beim Tippen ganz nach oben); beim
  Tippen gelten zuerst Elemente mit `data-…`/`id`, dann erst Klassen. Gleich in allen peBs-Karten (seit 24.12.2026).
- `PebsPosition` ab 1.3.2 (28.12.2026) wieder gleich wie in allen peBs-Karten (aus peBs Einkäufe): kennt „Weitere zeigen“-Knöpfe: Mit dem Attribut `data-pebs-weiter` am Knopf (bei Umschaltern nur zugeklappt) hält er fest, was über dem Knopf steht, und neue Zeilen wachsen nach unten.

## Veröffentlichung: Lizenz, Haftungsausschluss, keine echten Daten

Das Repo ist öffentlich. Seit 6.12.2026 gilt (so für alle peBs-Repos festgelegt):

- Lizenz MIT (Datei `LICENSE`). Die README endet mit dem Abschnitt „Haftungsausschluss“ (privates Hobbyprojekt,
  kostenlos und ohne Gewähr, Nutzung auf eigene Gefahr, darunter eine englische Zeile) – beim Überarbeiten der
  README stehen lassen.
- Tests, Beispiele und Kommentare nur mit erfundenen Namen und Orten (z. B. „Musterstadt“): keine echten Namen,
  Adressen, Koordinaten, Kennzeichen, Vertrags- oder Versichertennummern, Zugangsdaten oder Messwerte.

## Volle Breite

Regel des Nutzers (30.12.2026) für alle peBs-Karten: Die Karte nutzt immer die ganze Breite, passend zum Gerät. Keine feste
Höchstbreite (`max-width` in Pixeln) und kein `margin: 0 auto` am äußeren Rahmen (`:host`, `ha-card`, äußerster Behälter); begrenzt
werden dürfen nur Teile im Inneren. Steht eine Karte allein auf einer Ansicht, gehört sie in eine Ansicht vom Typ `panel`.
