# Technik und Prüfungen

Die Bedienung steht im [README](../README.md). Frühere Ausbaustände und ihre Prüfberichte stehen in den [Release-Notizen](releases.md) und im [Nachweisindex](evidence.md).

## Toolchain

React 19, TypeScript 5.7 und Vite 6 bilden die App. Inter, Lucide und `qrcode` werden mit dem Build ausgeliefert. `.nvmrc` verlangt Node 22. `package-lock.json` fixiert die Abhängigkeiten und die Playwright-Version. `src/version.ts` übernimmt die Anzeigeversion aus `package.json`.

## Speichervertrag

`src/lib/storageFormat.ts` definiert Speicherumschlag **5** und Datenschema **16**. Die neuen Schlüssel sind:

| Schlüssel | Inhalt |
| --- | --- |
| `riffrechnung-state-v5` | Bestätigter Stand mit Bestands-ID, Revision, Commit-ID, Abstammung und Daten |
| `riffrechnung-state-v5-previous` | Vorheriger validierter Speicherumschlag |
| `riffrechnung-v5-last-export-at` | Zeitpunkt des letzten lokalen Exports |
| `riffrechnung-v5-theme-hint` | Bestätigter Anzeigehinweis für den ersten Paint |

Fehlt der Hauptschlüssel, startet ein leerer Stand mit den Standardeinstellungen. Frühere Generationen behalten ihre eigenen Schlüssel. Der Bestands- und Resetpfad greift ausschließlich auf die neue Generation zu. Der Theme-Hinweis ist ein Cache für `light`, `system` oder `dark`. Nach dem Laden gilt der bestätigte Bestandswert.

`StorageSession` führt Schreibvorgänge über ihre Queue und den originweiten Web Lock `riffrechnung-write-v5` aus. Sie vergleicht die gelesenen Speicherbytes vor dem Schreiben, validiert den Zielstand und schützt bekannte Originale, Nummernreservierungen, Kennungen und Zahlungen. Schlägt ein Mehrschlüssel-Write fehl, setzt der Batch vorher geänderte Schlüssel zurück. Ein unterlegener Tab kann nach Reload mit dem bestätigten Stand weiterarbeiten. Ohne Web Locks stehen Lesen und Export zur Verfügung. Die Demo verwendet nur den Speicher der Sitzung.

`importState.ts` prüft native Sicherungen und lokale Umschläge. `ImportReview` zeigt Dateiname, Umfang und bei einem Umschlag die Revision. Die Vorschau ist lesend. Erst die ausdrückliche Bestätigung ruft den Restore innerhalb derselben Lock- und Validierungsgrenze auf. Der Restore bewahrt Originale, Zahlungsnachweise, Nummernreservierungen und höhere Zähler. Widersprüchliche Originale oder Kennungen führen zur Ablehnung. Der Import in ein frisches Profil stellt die Nutzdaten vollständig wieder her und protokolliert die Übernahme im Speicherumschlag.

Bei beschädigten Daten ist die Schreibgrenze gesperrt, bis eine Wiederherstellung bestätigt wurde. Rohdaten bleiben exportierbar. Der validierte Vorgänger schützt bei einer Wiederherstellung die bekannten Originale und Nummernstände. Ein Umschlag einer neueren Generation bleibt schreibgeschützt. Der bestätigte Vollreset entfernt die Schlüssel dieser Generation und der nächste Schreibvorgang erhält eine neue Bestands-ID. Die historischen Konverter, Berichte und Archivexporte wurden entfernt. Browserdaten und Backup-Dateien liegen im Klartext vor.

## Rechnung, Kopie und Zahlung

`commands.ts` verarbeitet UI-Aktionen und verwendet die Fachregeln aus `invoiceActions.ts` und `invoiceRules.ts`. `StorageSession` speichert nur bestätigte Zustände. `selectInvoice` projiziert dieselben gesicherten Belegdaten für Ansicht, Zahlungsstand und Druck. `DocumentVersion` hält Inhalt, Ausgabe-Snapshot, Zeitraum und Centbeträge. `safety.ts` prüft Originale und fortgeschriebene Nachweise an jeder normalen Schreibgrenze.

- `invoiceStudents.ts` hält bearbeitbare Positionen bei einer Änderung der Lernendenauswahl. Eindeutige Ersatzpersonen übernehmen betroffene Positionen. Mehrdeutige Fälle brauchen eine ausdrückliche Zuordnung. Gemeinsame Empfänger müssen für sämtliche ausgewählten Lernenden berechtigt sein.
- `invoiceNumbering.ts` verwaltet den jährlichen Zähler pro Person oder Kombination. Kennungen sind stabil. `a+b` ist eine Kombination, `ab` eine Kennung. Die Nummer entsteht beim Finalisieren.
- `money.ts` rechnet mit ganzen Cent und rundet jede neue Position kaufmännisch. Finale Beträge verwenden den gesicherten Ausgabewert. Korrekturen erhalten neue Dokumentversionen und Nummern. Ein Korrekturentwurf lässt den aktiven Originalanspruch bestehen.
- Offene Restbeträge folgen den Zahlungszuordnungen. Zuordnungen innerhalb einer Korrekturbeziehung und Berichtigungen des Zahlungstags sind ausdrücklich möglich. Zahlungseingang, Erfassungszeit und Zuordnungsverlauf bleiben erhalten.

`prepareInvoicePeriod` und `prepareInvoiceCopy` verwenden den gleichen Kopierentwurf mit neuen Positions-IDs und ohne Nummer, Zahlung oder Korrekturverknüpfung. Die normale Kopie behält ihre bisherige kalendarische Verschiebung. `invoicePeriod.ts` berechnet den Zielzeitraum stets aus der eingefrorenen Vorlage. Der erste Leistungsmonat bestimmt den Bezugspunkt, der Monat nach dem letzten Leistungsmonat den Vorschlag. Bei fehlendem Leistungsmonat dient das Rechnungsdatum als Bezugspunkt. `calendar.ts` rechnet gregorianisch mit Kalendertagen. Der n-te Wochentag bleibt bei `Std.` erhalten. Übrige Einheiten werden kalenderbezogen verschoben. Fehlende Positionsdaten und ein nicht vorhandener fünfter Wochentag sperren Speichern und Finalisieren bis zur Entscheidung.

Der Editor zeigt zusätzliche passende Termine und nutzt dabei Beschreibung, Lernenden-/Solo-/Duo-Zuordnung, Einheit, Menge und Preis der Ausgangsposition. Bei wöchentlich identischen Positionen wird der zusätzliche Termin vorgeschlagen. Änderungen eines bereits bearbeiteten Zielmonats verlangen die Bestätigung im Editor. Abbruch erzeugt keinen Schreibvorgang.

## Desktop, Dashboard und Undo

`WorkspaceShell` hält eine Hauptnavigation. Schmale Fenster benutzen dieselben Bedienelemente. `Invoices` gruppiert nach Rechnungsdatum und hält Suche, Jahr, Monat, Status und Listen-Scrollposition bei der normalen Rückkehr. `InvoiceDetail` bündelt Fortschreiben, Druck, Zahlung und Verlauf. `InvoiceItemRow` zeigt Leistungsdatum und Wochentag, Menge, Preis, Betrag und Zuordnung. Kontaktangaben und optionale Inhalte teilen sich die Aufklapp-Komponente. Vorhandene Inhalte und Fehler öffnen sie zunächst.

`dashboardStats` summiert aktive, nicht archivierte Restforderungen. Fälligkeit und der offene Rest bestimmen Überfälligkeit. Beide Kennzahlen öffnen die Rechnungsliste mit passendem Status und geben den Fokus an diesen Filter. `paid.currentMonth` enthält bestätigte Zahlungseingänge des laufenden lokalen Monats. `monthly` enthält die Monatsreihe des gewählten Diagrammjahrs. Zahlungen werden je Datensatz gezählt, unabhängig von Zuordnungswechseln. Unbestätigte Tage erscheinen separat. Aktive Selbstzahler zählen zusammen mit den übrigen aktiven Lernenden.

Die aktiven Seiten bleiben während des Wechsels direkt bedienbar. Rechnungsfilter, Scrollposition und der Einstellungen-Entwurf gehören zu dauerhaft gemounteten Seiten. Abgehende Seiten, Detailköpfe und Positionszusammenfassungen sind rein visuell. Die tatsächlich entfernten Positionseingaben verlassen das Formular im selben Update. Geschlossene optionale Felder behalten ihre Werte und sind aus der Tastatur- und Screenreader-Navigation entfernt.

Theme, Auswahl und Tastendruck verwenden die gemeinsamen Bewegungszeiten von 140, 220 und 320 ms. Die zuletzt bestätigte Theme-Auswahl bestimmt den Start nach Reload. `useMotionPresence` beendet den Ausgang beim eigenen Animationsereignis oder nach der berechneten Dauer. Dialoge geben den Fokus beim Freigeben des letzten Layers zurück. Nach einem erfolgreichen Reset erhält die Dashboard-Überschrift den Fokus. Kennzahlen und Diagrammwerte aktualisieren ihren Endwert sofort. Sowohl die Systemeinstellung als auch die gespeicherte Einstellung beenden laufende visuelle Effekte.

`undo.ts` prüft die erwarteten Felder und Berechtigungen atomar. Spätere unabhängige Änderungen bleiben bestehen. Die Undo-Meldung läuft zehn Sekunden mit separaten Hover- und Fokuspausen. Ein zweiter Aufruf desselben Undo-Pakets wird abgelehnt. Restore, Reset und Moduswechsel beenden alte Undo-Aktionen.

## A4-Ausgabe

`InvoicePrint` nutzt helle Druck-Tokens und eine native Tabelle, die den Tabellenkopf wiederholt und Positionszeilen zusammenhält. Monatsflächen folgen dem Leistungsdatum. Mehrere Monate erhalten Zwischensummen. Zeilen ohne gültiges Datum bilden die letzte Gruppe. Bei nicht sicher zerlegbaren Ausgabebeträgen bleibt die Originalreihenfolge mit den gesicherten Beträgen erhalten. Summe, Privatrechnungshinweis und Zahlteil bilden einen Block. Seitenränder enthalten Referenz und Seitenzahl. Beide Empfänger erhalten ihre jeweilige im Beleg erfasste Anschrift. GiroCode und Kontoangaben stammen aus den gesicherten Belegdaten.

`useInvoicePrint` bindet Ergebnisse für Schrift und QR an den konkreten Druckauftrag. Ein QR-Fehler ermöglicht nach Bestätigung denselben Druckauftrag ohne Code. Die Aktion öffnet den Browserdruck und stellt danach Titel und Druckwurzel zurück. Die Druckwurzel setzt Animationen, Transitions und Transforms einschließlich Pseudoelementen zurück. Der diagonal gesetzte SVG-Stempel enthält echten Text und erscheint auf jeder Entwurfsseite. PDF-Prüfungen vergleichen Text, Layout und Raster sowie GiroCode unter Hell/Dunkel und beiden Bewegungspräferenzen. Die automatisierte PDF-Erzeugung verwendet Chromium.

## Lokale Prüfung und CI

Python 3 stellt die Decimal-Referenz bereit. Installiere Poppler mit `pdfinfo`, `pdftotext` und `pdftoppm` im Pfad. Auf Ubuntu stellt `poppler-utils` diese Programme bereit.

```sh
npm ci
npx playwright install --with-deps chromium firefox webkit
npm run typecheck
npm run lint
npm test
npm run format:check
npm run build
npm run test:smoke
RIFF_REDUCED_MOTION=reduce npm run test:browser
RIFF_REDUCED_MOTION=no-preference npm run test:browser
```

`npm run dev` startet die Entwicklungsansicht. `npm run preview` öffnet den gebauten Stand. Die Entwicklungssuite nutzt Port 4173 (`RIFF_TEST_PORT`), der Produktions-Smoke Port 4174 (`RIFF_SMOKE_PORT`). Beide starten eigene Localhost-Server. Browserprofile enthalten ausschließlich synthetische Testdaten.

`test:smoke` prüft den normalen Einstieg aus `dist`. Der Test legt Personen an, finalisiert Solo und Duo, erzeugt A4-PDFs, speichert einen veränderten Folgeentwurf und prüft ihn nach Reload. Er exportiert die Sicherung und übernimmt sie nach Vorschau in einem leeren Profil. Dort vergleicht er Belege, Zahlungen und Einstellungen und finalisiert die nächste Nummer. `test:browser` ergänzt Chromium-Fach- und PDF-Fälle, helle/dunkle Accessibility und Theme-, Bewegungs- und Fallback-Fälle in Chromium, Firefox und WebKit. `design-evidence.spec.ts` erfasst 1440 × 900 und 1920 × 1080 sowie ein kleineres Fenster in Hell und Dunkel.

Die Quality-Matrix prüft `reduce` und `no-preference` auf Ubuntu mit Node 22 und behält synthetische Ergebnisse für sieben Tage unter `test-results`. Der Smoke-Lauf schreibt `smoke-results.json` und `smoke/`, die Entwicklungssuite `browser-results.json` und `browser/`. Pages verwendet weiterhin den wiederverwendbaren Quality-Job als Voraussetzung. Die Release-Historie dokumentiert frühere Prüfpfade.

## Manuelle Prüfung

Rechnungsliste und Editor bei 1440 × 900 und 1920 × 1080 mit langen Namen, fünfstelligen Beträgen, Fokus und beiden Farbschemata ansehen. Im PDF mindestens einen kurzen Beleg und Anfang, Mitte und Ende eines Mehrseitenbelegs kontrollieren. Für eine Druckerfreigabe den verwendeten Browserdruckdialog und Papierausdruck separat prüfen.
