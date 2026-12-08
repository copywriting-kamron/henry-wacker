# Obi Objekt-Checker

Live-Version des Objekt-Checkers von Brot & Butter Immobilien.

- `public/index.html` – die Seite (ohne Vorschau-Code)
- `api/obi.js` – Server-Endpoint `/api/obi`: schickt Unterlagen an Claude (mit Websuche für Marktpreise und Mietspiegel) und streamt die Antwort
- `lib/rules.js` – Obis Prüfregeln (Systemprompt)

## Auf Vercel live stellen

1. Repo in Vercel importieren (Framework: „Other“, kein Build-Befehl).
2. Umgebungsvariablen setzen:
   - `ANTHROPIC_API_KEY` – API-Key aus der Claude Console (Pflicht)
   - `OBI_CODE` – optionaler Zugangscode für die Testphase. Gesetzt: Link mit `?code=…` öffnen.
   - `OBI_MODEL` – optional, Standard `claude-opus-5-5`
3. Deploy. Fertig.

Einbettung auf bub-immo.de: Seite mit `?embed=1` im iframe laden (blendet Kopf und Fuß aus).

---

# Finanzanalyse (Kunden-Erfassung zur Vorlage „Vorteilsregal“)

- `public/finanzcheck/index.html` – Seite im Linktree-Stil, erreichbar unter `/finanzcheck/`
- `public/finanzcheck/plz.json` – PLZ → Ort (lokal, ca. 8.250 PLZ; Quelle: npm-Paket `german-zip-codes`, MIT)

Zwei Versionen: **Schnell-Check** (~10 Min., 10 Schritte) und **Ausführliche Analyse** (~30–40 Min., 18 Schritte).
Erster Schritt: Stammdaten (Anrede, Name, PLZ → Ort automatisch, Straße, IBAN- und Steuer-ID-Prüfung).

- Daten bleiben im Browser (localStorage), nichts wird übertragen.
- Am Ende: JSON-Datei für den Berater, PDF/Druck, CSV „Excel-Übertrag“ (Blatt + Zelle der Vorlage V37.1).
- Optional: `?berater=Max%20Muster` zeigt „Vorbereitet von …“ an.
- Gehalt: Brutto, Steuerklasse, Kirchensteuer, GKV/PKV → Schätzung von Netto, Lohnsteuer, Soli, Kirchensteuer (8 % BY/BW, sonst 9 %) und Sozialabgaben (Tarif 2026). Füllt Netto, Kirchensteuer und KV-Anteil vor, wenn leer; eigene Angaben bleiben.
- Jeder Schritt hat ein optionales Notizfeld; Notizen erscheinen in Übersicht, JSON (`notizen`) und CSV (Hinweise).

## Policen hochladen (`api/police.js`)

Bei Versicherungen und Vorsorgeverträgen kann der Kunde je Vertrag ein Foto oder PDF hochladen.
Claude liest Versicherer, Beitrag, Zahlweise, Fälligkeit, Vertragsnummer und Tarif aus und trägt sie ein.
Fotos werden im Browser auf max. 2000 px verkleinert; PDFs höchstens 3 MB. Dokumente werden nicht gespeichert.

- `ANTHROPIC_API_KEY` – wie beim Objekt-Checker (Pflicht)
- `FINANZ_CODE` – optionaler Zugangscode. Gesetzt: Kundenlink mit `?code=…` verschicken, sonst ist der Upload gesperrt.
- `POLICE_MODEL` – optional, Standard `claude-opus-5-5`
- Status prüfen: `/api/police` im Browser öffnen.

## Kontoauszug hochladen (`api/konto.js`)

Optionaler Schritt nach „Haushalt“: 1 PDF (max. 3 MB) oder bis zu 6 Fotos des Monatsauszugs.
Claude summiert Kontostand, Gehaltseingang und Ausgaben je Kategorie (Lebensmittel, Abos, Versicherungen, Kredite …).
Die Werte werden nur in leere Felder eingetragen, mit „aus Kontoauszug“ markiert und sind frei korrigierbar; nicht zuordenbare Posten (Bargeld, Einmaliges) erscheinen als Info.
Gleiche Umgebungsvariablen wie oben (`KONTO_MODEL` optional). Status: `/api/konto` im Browser öffnen.
