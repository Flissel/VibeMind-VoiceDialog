# Glocke und Tour: die Hülle führt zu dem, was auf die Person wartet

Stand 2026-12-01. Entwurf, noch nicht freigegeben. Gebaut ist nichts.

## Wozu

Mehrere Agenten arbeiten gleichzeitig in verschiedenen Spaces. Die Person soll nicht jedem
Schritt zusehen müssen. Sie soll nur erfahren, wenn sie gebraucht wird, und dann mit einem Klick
dorthin geführt werden.

## Ziele

- Solange niemand die Person braucht, bleibt die Hülle ruhig. Kein Sprung, keine Meldung.
- Braucht ein Agent die Person, zeigt eine Glocke in der Titelleiste das an, mit Anzahl.
- Ein Klick auf die Glocke startet die Tour: Station für Station in den richtigen Space, an die
  richtige Stelle, mit einer Zeile, worum es geht.
- Die Person erledigt die Sache in der Seite des Space selbst. Die Tour führt nur hin.
- Die Person kann jederzeit aussteigen und landet dort, wo sie vorher war. Offenes bleibt an der
  Glocke.
- Die Liste der Anliegen lebt im Brain. Agenten melden über MCP-Werkzeuge des Brain.

## Nicht-Ziele

- Keine Anzeige aller Agenten-Tätigkeiten (keine Figuren, kein Live-Protokoll).
- Keine Antwort in der Tour-Leiste (kein Ja/Nein dort).
- Kein Umbau des bestehenden Mitspringens nach einem eigenen Satz (`task-navigate.js`,
  `result-target.js`). Das bleibt, wie es ist.
- Keine Benachrichtigung des Betriebssystems, kein Ton, keine Sprachausgabe (späterer Schritt).

## Was nicht passieren darf

- Die Hülle nimmt keine Befehle von außen an. Sie hört zu und entscheidet selbst (K9,
  `fernsteuerung.js`). Kein MCP-Server in der Hülle, kein neuer offener Port.
- Die Tour klickt und tippt nie in einer Seite. Sie wechselt nur den Ort.
- Ein Agent kann die Person nicht aus ihrer Arbeit reißen. Die Glocke zeigt nur an.
- Text eines Agenten wird nie als HTML oder Adresse behandelt.

## Wege, die zur Wahl standen

- **A (gewählt): Liste und MCP im Brain.** Eine Wahrheit, jeder Agent erreicht sie, sie übersteht
  einen Neustart der App, die Hülle bleibt zu. Preis: Änderung am Brain (anderes Repo, andere
  Sitzung).
- **B: Liste und MCP in der Hülle.** Schnell gebaut, aber die Hülle bekäme eine Schnittstelle nach
  außen, Agenten auf dem Server müssten den PC erreichen, und das Brain wüsste nichts davon.
- **C: jeder Space liefert seine offenen Punkte selbst.** Kein neues Bauteil, aber je Space eine
  eigene Anbindung, und Rückfragen außerhalb eines Space hätten keinen Platz.

Die Wahl wurde dem Entwurf überlassen; A ist dessen Entscheidung.

## Das Anliegen

Ein Anliegen ist eine Meldung „die Person wird hier gebraucht".

| Feld | Inhalt |
|---|---|
| `id` | vom Brain vergeben |
| `agent` | wer meldet (Name aus der Registry) |
| `space` | Space-Id aus `config/space_agent_registry.yml` |
| `stelle` | optional: `{ pfad }` für eine Seite im Space, oder `{ bubble_id, node_id }` für Ideas |
| `grund` | eine Zeile reiner Text, höchstens 140 Zeichen |
| `art` | `freigabe`, `pruefen`, `frage` oder `hinweis` |
| `erstellt` | Zeitpunkt |
| `zustand` | `offen`, `erledigt`, `verfallen` |
| `gesehen` | Zeitpunkt, an dem die Tour dort war (setzt die Hülle) |

## Teil Brain (Vertrag; baut die Brain-Sitzung)

MCP-Werkzeuge (in `core/mcp_server.py`, damit auch über `mcp_stdio_proxy.py` erreichbar):

- `nutzer_brauchen(space, grund, art, stelle?)` → `{ id }`. Dieselbe Meldung desselben Agenten für
  dieselbe Stelle legt kein zweites Anliegen an.
- `nutzer_anliegen_schliessen(id, ergebnis?)`. Schließen darf, wer gemeldet hat, und der Space, in
  dem es liegt.
- `nutzer_anliegen(zustand?)` → Liste, zum Nachsehen.

HTTP für die Hülle:

- `GET /api/anliegen?zustand=offen` → Liste, älteste zuerst.
- Ereignisse `anliegen.neu` und `anliegen.geschlossen` auf einem Strom (Server-Sent Events), wie
  `/api/multihop/stream`. Welcher Strom, entscheidet die Brain-Sitzung.
- `POST /api/anliegen/{id}/gesehen`. Mehr schreibt die Hülle nicht.

Regeln im Brain:

- `space` muss in der Registry stehen, `grund` wird gekürzt und von Steuerzeichen befreit.
- Ein Anliegen verfällt nach einer Frist (Vorschlag: 24 Stunden), damit die Glocke nicht volläuft.
- Obergrenze je Agent (Vorschlag: 5 offene), damit ein Agent die Glocke nicht flutet.
- Die Liste liegt in der Datenbank, nicht im Speicher des Prozesses.

## Teil Hülle (dieses Repo)

**Hauptprozess, neu `electron-app/anliegen.js`**
- Hört auf den Strom, holt bei jedem Verbindungsaufbau die Liste neu (`GET`), hält sie im Speicher.
- Schickt `anliegen_stand` (die ganze Liste, schon geprüft) an die Oberfläche.
- Prüft jedes Anliegen: bekannter Space (über `SPACE_TO_APP` aus `task-navigation.js`), `pfad` nur,
  wenn `pathTarget` ihn für diesen Space zulässt (`external-spaces.js`), Ids nur nach Muster. Was
  nicht passt, verliert die `stelle` und führt nur in den Space.
- Meldet `gesehen` ans Brain.

**Oberfläche, neu `renderer/glocke.js`**
- Glocke in der Titelleiste, links neben den Fensterknöpfen. Ohne Anliegen blass und ohne Zahl.
  Mit Anliegen: Zahl; bei einem neuen ein kurzes Aufleuchten. Kein Sprung.
- Klick startet die Tour. Während der Tour tut ein Klick auf die Glocke nichts.
- Eine aufklappbare Liste aller Anliegen gibt es vorerst nicht: Die Seiten der Spaces verdecken
  alles unterhalb der Reiter, eine Liste unter der Glocke wäre dort nicht zu sehen. Sie wäre ein
  eigener späterer Schritt.

**Oberfläche, neu `renderer/tour.js`**
- Reiner Zustandsautomat (ohne DOM testbar): `start`, `weiter`, `spaeter`, `beenden`, `stand(liste)`.
- Reihenfolge: ältestes zuerst. „Später" stellt die Station für diese Tour ans Ende; das Anliegen
  bleibt offen.
- Merkt sich beim Start, wo die Person war (Space, Bubble). „Tour beenden" und Esc führen dorthin
  zurück. Wechselt die Person von Hand den Reiter, endet die Tour ohne Rückweg.
- Esc wirkt nur, solange die Hülle selbst die Tastatur hat. Tippt die Person in der Seite eines
  Space, kommt die Taste dort an; dann beendet der Knopf „Beenden" die Tour.
- Alle Ortswechsel der Tour laufen über denselben Weg wie `result-target.js`, damit ein noch
  laufender Sprung zu einer Karte die Person nicht zurückholt.
- Je Station: Space wechseln (`spaceNavigator.switchSpace`), dann die Stelle: `pfad` über
  `external-space-path`, Bubble und Karte über den Weg von `result-target.js` (mit Markierung).
- Wird ein Anliegen geschlossen, während die Person dort ist, sagt die Leiste „Erledigt" und bietet
  „Weiter" an. Kein Sprung von selbst.
- Nach der letzten Station: „Alles erledigt" und der Rückweg.

**Die Tour-Leiste** sitzt in der Titelleiste, nicht unter den Reitern: die Seiten der Spaces liegen
über allem unterhalb der Reiter (wie bei `jump-back.js`).

```
 VibeMind · Tour 1/3 · Sales: Antwort an einen Kontakt freigeben   [Weiter] [Später] [Beenden]   🔔 3   ─ □ ×
```

Der Grund wird mit `textContent` gesetzt und bei Platzmangel gekürzt.

**Im Prüfmodus** (Fernsteuerung offen) arbeiten Glocke und Tour normal; sie geben nichts frei.

## Wer meldet zuerst

Erster Anwender: Freigaben aus Sales (dort wartet heute schon Arbeit auf die Person). Danach
Entwürfe aus Marketing, Rückfragen des Coding-Wegs. Jeder Space schließt sein Anliegen selbst, wenn
die Sache in seiner Seite erledigt wurde.

## Reihenfolge des Baus

1. Hülle: `tour.js` und `glocke.js` mit Tests, gespeist aus einer festen Liste (erfundene Daten).
2. Brain: Vertrag oben (Tabelle, drei Werkzeuge, Liste, Strom, `gesehen`).
3. Hülle: `anliegen.js` an den echten Strom.
4. Erster Space meldet (Sales).

Schritt 1 und 2 hängen nicht voneinander ab.

## Tests

- `tour.js`: Reihenfolge, Später, Beenden mit Rückweg, Schließen während der Station, leere Liste.
- `anliegen.js`: unbekannter Space fällt weg, unerlaubter Pfad verliert die Stelle, Neuaufbau der
  Verbindung lädt die Liste, `gesehen` geht einmal je Anliegen hinaus.
- `glocke.js`: Zahl, Zustand ohne Anliegen, kein Sprung bei neuem Anliegen.
- Nur erfundene Daten (öffentliches Repo).

## Entscheidungen des Entwurfs (noch nicht bestätigt)

- Weg A.
- Die Tour-Leiste in der Titelleiste, Knöpfe Weiter, Später, Beenden.
- Reihenfolge ältestes zuerst.
- Kein Weiterspringen von selbst, wenn eine Station erledigt ist.
- Verfall nach 24 Stunden, höchstens 5 offene Anliegen je Agent.
- Vorerst nur Text; dass die Stimme die Tour begleitet, ist ein späterer Schritt.
- Die Hülle schreibt nur `gesehen` zurück.
- Keine Liste unter der Glocke (nach dem Schlussdurchgang gestrichen, siehe oben).
- Esc nur, solange die Hülle die Tastatur hat.
- Ids von Bubble und Karte nur in der Form, zu der die App springen kann (Buchstaben, Ziffern,
  Bindestrich, höchstens 64 Zeichen).

## Offen für den Bau

- Aussehen von Glocke und Leiste im Detail.
- Welcher Strom im Brain die Ereignisse trägt.
- Wie ein Space, der keine Pfade freigibt, eine Stelle markiert (bis dahin: nur der Sprung in den Space).
