# RiffRechnung

RiffRechnung erstellt Privatrechnungen für Solo- und Duo-Gitarrenunterricht. Der Arbeitsbereich ist für einen großen PC-Monitor mit Maus und Tastatur ausgelegt. Die App speichert lokal im Browser. **Mit Beispieldaten testen** öffnet eine separate Sitzung.

## Mit leerem Bestand beginnen

Diese Speicher-Generation startet leer. Übertrage deine Stammdaten von Hand. **JSON importieren** akzeptiert Sicherungen der neuen Generation. Bestehende Daten früherer Generationen bleiben unter ihren bisherigen Speicherschlüsseln erhalten.

1. Unter **Einstellungen** Rechnungsstellername, Kontoinhaber und gültige deutsche IBAN eintragen. Anschrift, Kontakt, Bank und BIC sind optional. Standardpreise und Zahlungsziel nach Bedarf setzen. Mit **Jetzt speichern** bestätigen.
2. Unter **Personen** Erziehungsberechtigte anlegen und Lernende zuordnen. Erwachsene Selbstzahler wählen **Zahlt selbst**. Unter **Kontakt & Anschrift** lassen sich Angaben ergänzen.
3. Unter **Rechnungen → Neue Rechnung** Lernende und Empfänger auswählen. Jeder Empfänger einer gemeinsamen Rechnung muss für alle ausgewählten Lernenden berechtigt sein. Pro Position Datum, Beschreibung, Menge, Einheit und Preis prüfen. **Art** wählt Solo oder Duo. **Rechnungshinweis** öffnet das optionale Textfeld.

App-Daten und JSON-Backups liegen im Klartext vor. Schütze Browserprofil und Sicherungen. Der lokale Bestand ist an das Browserprofil und die Webadresse gebunden.

## Rechnungen bearbeiten und fortschreiben

Unter **Rechnungen** helfen Suche, Rechnungsjahr, Rechnungsmonat und Status bei der Auswahl. Auf dem Desktop stehen Liste und Beleg nebeneinander. **Für nächsten Zeitraum**, **PDF / Drucken** und die zum Zahlungsstand passende Aktion sind direkt am Beleg erreichbar. **Escape** schließt die Detailansicht und gibt den Fokus an die Liste zurück.

1. Beleg auswählen und **Für nächsten Zeitraum** öffnen. Der Zielmonat richtet sich nach dem letzten Leistungsmonat. Der Editor setzt das heutige Rechnungsdatum und berechnet die Fälligkeit aus dem gespeicherten Zahlungsziel.
2. Zielmonat und Wochentage kontrollieren. Der erste und dritte Montag bleiben der erste und dritte Montag im Zielmonat. Bei mehreren Leistungsmonaten bleiben ihre Abstände erhalten. Pauschalen und Stückpositionen werden einmal je Zeile übernommen und kalendarisch verschoben.
3. Fehlende Termine ausdrücklich zuordnen oder **Position weglassen** wählen. Einen passenden fünften Termin kannst du über **Termin ergänzen** hinzufügen. Bei verschiedenen Vorlagenpreisen oder Lernenden wählst du die Ausgangsposition. Prüfe tatsächliche Termine, Mengen und Beträge.
4. **Als Entwurf speichern** hält die geprüften Eingaben fest. Ein erneuter Zielmonatswechsel nach manuellen Änderungen verlangt eine Bestätigung. **Finalisieren** prüft den Entwurf, vergibt die Nummer und friert Beträge, Empfänger, Adressen, Konto und Leistungsdaten ein.

**Duplizieren** bleibt im Rechnungsmenü verfügbar. Neue Positionsbeträge werden einzeln kaufmännisch auf Cent gerundet und anschließend summiert. Nummern folgen dem jährlichen Schema **Jahr–Folge–Personenkennung**. `2026-0001-a` gehört zum Kreis von Person a, `2026-0001-a+b` zum gemeinsamen Kreis von a und b. `ab` bezeichnet eine einzelne Person.

## Dashboard, Zahlung und PDF

**Offen** und **Überfällig** summieren aktive, nicht archivierte Restforderungen und öffnen die passende Liste. Ein Korrekturentwurf lässt die Ursprungsforderung bestehen. Die Monatskarte zeigt die bestätigten Zahlungseingänge des laufenden Monats. Teilzahlungen zählen am jeweiligen Banktag, eine Umbuchung zählt denselben Eingang einmal. Das **Diagrammjahr** steuert Monatsdiagramm und Jahressumme. **Aktive Lernende** zählt auch Erwachsene.

Trage den **Tatsächlichen Zahlungstag** ein und bestätige **Vollzahlung erfassen** oder **Restzahlung erfassen**. Eine einzelne vollständige Zahlung lässt sich über **Zahlungstag korrigieren** berichtigen. Zahlungszuordnungen findest du unter **Details**. Für Änderungen am finalen Beleg **Korrigieren** wählen, begründen und den Korrekturentwurf finalisieren. Original und Nummer bleiben erhalten. Die Korrektur erhält eine eigene Nummer. Zahlungen lassen sich innerhalb der Korrekturbeziehung ausdrücklich zuordnen.

**PDF / Drucken** öffnet den Browserdruck für eine helle A4-Ausgabe. Dort kannst du als PDF speichern. Entwürfe tragen ein Wasserzeichen. Bei mehreren Leistungsmonaten erscheinen Zwischensummen. Gemeinsame Empfänger erscheinen mit ihren eigenen Anschriften. GiroCode und Druck greifen auf eingefrorene Belegdaten zurück. Bei einem QR-Fehler lässt sich die Ausgabe ohne GiroCode bestätigen.

**Rückgängig** steht nach Entwurfs-/Personenlöschung und Archivwechsel zehn Sekunden bereit. Mauszeiger und Tastaturfokus können die Frist pausieren. Spätere unabhängige Änderungen bleiben erhalten. **Hell · System · Dunkel** und **Bewegungen reduzieren** findest du unter **Einstellungen → Darstellung**.

## Backup und Reset

- **Einstellungen → Backup & Import → JSON exportieren** lädt den bestätigten Stand mit Personen, Belegen, Einstellungen, Zahlungen, Nummernständen und Verlauf herunter. Bewahre die Datei außerhalb des Browserprofils auf. Bei vorhandenen Rechnungen erinnert das Dashboard, wenn ein Export fehlt oder mehr als 30 Tage zurückliegt.
- **JSON importieren** zeigt vor dem Schreiben eine Vorschau. Prüfe den Umfang und bestätige **Wiederherstellen** ausdrücklich. Zum Rückspielen in einem frischen Profil verwende dieselbe App-Generation. Abgelehnte Importe verändern den Bestand nicht.
- Bei einem beschädigten Stand lassen sich Rohdaten exportieren und ein früherer lokaler Stand prüfen. Ein neueres Format bleibt bis zur Verwendung einer passenden App-Version schreibgeschützt. **Daten zurücksetzen** löscht nach Bestätigung die Daten dieser Speicher-Generation.

[Technik und Prüfungen](docs/technical.md) · [Historische Nachweise](docs/evidence.md) · [Release-Notizen](docs/releases.md)

## Mitwirkende

[<img src="https://avatars.githubusercontent.com/u/267193182?s=64&v=4" width="32" height="32" alt="Codex-Profilbild">](https://github.com/codex)

[Codex](https://github.com/codex) hat zu diesem Projekt beigetragen.
