// Kontoauszug-Leser für die Finanzanalyse: nimmt einen Monatsauszug (1 PDF oder bis zu 6 Fotos) entgegen,
// lässt Claude Kontostand, Einnahmen und Ausgaben nach Kategorien summieren und gibt JSON zurück.
// Es wird nichts gespeichert.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = process.env.KONTO_MODEL || "claude-opus-5-5";
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_B64 = 4_200_000; // gesamt, unter Vercels Grenze von 4,5 MB pro Anfrage
const MAX_IMAGES = 6;
const ZAHLWEISEN = ["Monatlich", "Alle 2 Monate", "Vierteljährlich", "Halbjährlich", "Jährlich", "Einmalig"];

// Kategorien = Felder der Erfassungsseite (gleiche Schlüssel wie dort)
const KATEGORIEN = {
  gehalt: "Gehalts- oder Lohneingang (netto)",
  kindergeld: "Kindergeld (Familienkasse)",
  sonst_einnahme: "sonstige Einnahmen (Rente, Unterhalt, Erstattungen, Überweisungen von Dritten)",
  fx_miete: "Miete an Vermieter",
  fx_nk: "Nebenkosten / Hausgeld",
  fx_strom: "Strom",
  fx_gas: "Gas / Fernwärme / Heizung",
  fx_wasser: "Wasser / Abwasser",
  fx_internet: "Internet / Festnetz",
  fx_handy: "Mobilfunk / Handyvertrag",
  fx_rundfunk: "Rundfunkbeitrag (ARD ZDF Deutschlandradio Beitragsservice)",
  fx_konto: "Kontoführungs- und Kartengebühren der Bank",
  fx_haft: "Privathaftpflichtversicherung",
  fx_hausrat: "Hausratversicherung",
  fx_wohngeb: "Wohngebäudeversicherung",
  fx_bu: "Berufsunfähigkeitsversicherung",
  fx_rlv: "Risikolebensversicherung",
  fx_rs: "Rechtsschutzversicherung",
  fx_kv: "private Krankenversicherung, Krankenzusatz oder freiwillige gesetzliche KV per Lastschrift",
  fx_zahn: "Zahnzusatzversicherung",
  fx_unfall: "Unfallversicherung",
  fx_pflege: "Pflegezusatzversicherung",
  fx_kfz: "Kfz-Versicherung",
  versicherung_sonst: "sonstige oder nicht eindeutige Versicherung",
  fx_sparplan: "Sparplan / Depot-Einzahlung",
  fx_lv: "Lebens- oder Rentenversicherung",
  fx_bauspar: "Bausparvertrag",
  fx_riester: "Riester-Vertrag",
  fx_kfzst: "Kfz-Steuer (Hauptzollamt / Bundeskasse)",
  fx_leasing: "Leasingrate",
  fx_ticket: "Deutschlandticket / ÖPNV-Abo",
  fx_fitness: "Fitnessstudio / Sportverein",
  fx_verein: "Vereine, Verbände, Automobilclub, Zeitschriften",
  fx_kita: "Kita / Kindergarten",
  fx_schule: "Schulgeld / Nachhilfe / Musikschule",
  va_lm: "Lebensmittel / Supermärkte / Discounter / Bäcker",
  va_drog: "Drogerie (dm, Rossmann …)",
  va_tabak: "Tabak / Alkohol / Kiosk",
  va_tank: "Tanken, Parken, ÖPNV-Einzeltickets, Carsharing",
  va_rest: "Restaurants, Cafés, Lieferdienste, Kantine",
  va_frei: "Freizeit, Hobbys, Kino, Konzerte, Ausflüge",
  va_friseur: "Friseur, Kosmetik, Wellness",
  va_kleid: "Kleidung und Schuhe",
  va_online: "Online-Shopping (Amazon, Zalando, PayPal-Käufe ohne klare Kategorie …)",
  va_apps: "App Store, Google Play, In-App-Käufe",
  va_gaming: "Gaming (Steam, PlayStation, Xbox, Nintendo)",
  va_tier: "Haustier (Futter, Tierarzt)",
  va_bildung: "Bildung, Kurse, Bücher",
  va_spenden: "Spenden",
  st_netflix: "Netflix", st_disney: "Disney+", st_prime: "Amazon Prime", st_sky: "WOW / Sky", st_dazn: "DAZN",
  st_paramount: "Paramount+ / Apple TV+", st_rtl: "RTL+ / Joyn", st_spotify: "Spotify / Apple Music",
  st_youtube: "YouTube Premium", st_cloud: "iCloud / Google One", st_audible: "Audible / Kindle Unlimited",
  abo_sonst: "sonstige Abos und Mitgliedschaften",
  kr_bau: "Rate Baufinanzierung", kr_auto: "Rate Autokredit", kr_raten: "Rate Ratenkredit / Konsumkredit",
  kr_stud: "Studienkredit / BAföG-Rückzahlung", kr_privat: "Rückzahlung Privatdarlehen",
  kreditkarte: "Kreditkartenabrechnung (Sammelbetrag)",
  bargeld: "Bargeldabhebungen",
  umbuchung: "Übertrag auf eigene Konten (Tagesgeld, Sparkonto, Partnerkonto)",
  einmalig: "einmalige größere Ausgaben (Urlaub, Möbel, Geräte, Geschenke, Reparaturen)",
  sonstiges: "nicht zuordenbar",
};
const KEYS = Object.keys(KATEGORIEN);

const SYSTEM = `Du wertest deutsche Girokonto-Auszüge für eine Haushaltsanalyse aus.
Lies alle Buchungen und fasse sie nach Kategorien zusammen. Gib nur zurück, was im Auszug steht; erfinde nichts.

Kategorien (Schlüssel: Bedeutung):
${KEYS.map((k) => `- ${k}: ${KATEGORIEN[k]}`).join("\n")}

Regeln:
- posten: je Kategorie höchstens ein Eintrag. betrag = Summe der Buchungen dieser Kategorie im Zeitraum in Euro, immer positiv (Einnahmen wie Ausgaben). anzahl = Zahl der Buchungen.
- Umfasst der Auszug mehr als einen Monat, gib Monatsdurchschnitte an und erwähne das im hinweis.
- zahlweise nur angeben, wenn eine Lastschrift erkennbar nicht monatlich ist (z. B. "Jahresbeitrag", "vierteljährlich", Zeitraum im Verwendungszweck); sonst null.
- beispiele: wenige Empfänger- bzw. Händlernamen, kommagetrennt, höchstens 60 Zeichen. Keine IBANs, Vertragsnummern oder Namen von Privatpersonen.
- Rückbuchungen und Erstattungen mindern die jeweilige Ausgabe. Umbuchungen zwischen eigenen Konten nur unter "umbuchung".
- kontostand: Endsaldo des Auszugs (negativ bei Überziehung); kontostandDatum als JJJJ-MM-TT.
- lesbar: false, wenn das Dokument kein Kontoauszug ist oder nicht lesbar ist.
- hinweis: höchstens ein kurzer Satz auf Deutsch, wenn etwas unsicher ist; sonst null.`;

const nullable = (t) => ({ anyOf: [t, { type: "null" }] });
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["lesbar", "bank", "zeitraumVon", "zeitraumBis", "kontostand", "kontostandDatum", "posten", "hinweis"],
  properties: {
    lesbar: { type: "boolean" },
    bank: nullable({ type: "string" }),
    zeitraumVon: nullable({ type: "string" }),
    zeitraumBis: nullable({ type: "string" }),
    kontostand: nullable({ type: "number" }),
    kontostandDatum: nullable({ type: "string" }),
    posten: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "betrag", "anzahl", "zahlweise", "beispiele"],
        properties: {
          key: { type: "string", enum: KEYS },
          betrag: { type: "number" },
          anzahl: { type: "integer" },
          zahlweise: nullable({ type: "string", enum: ZAHLWEISEN }),
          beispiele: nullable({ type: "string" }),
        },
      },
    },
    hinweis: nullable({ type: "string" }),
  },
};

let client;
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const cleanStr = (v, max) => str(v, max) || null;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
const money = (n, max = 1e7) => (typeof n === "number" && isFinite(n) && Math.abs(n) < max ? Math.round(n * 100) / 100 : null);

function sanitize(o) {
  const seen = new Map();
  for (const p of Array.isArray(o.posten) ? o.posten : []) {
    if (!KEYS.includes(p?.key)) continue;
    const b = money(Math.abs(p.betrag), 1e6);
    if (!b) continue;
    const prev = seen.get(p.key);
    seen.set(p.key, {
      key: p.key,
      betrag: Math.round(((prev?.betrag || 0) + b) * 100) / 100,
      anzahl: (prev?.anzahl || 0) + (Number.isInteger(p.anzahl) && p.anzahl > 0 ? Math.min(p.anzahl, 999) : 1),
      zahlweise: ZAHLWEISEN.includes(p.zahlweise) ? p.zahlweise : prev?.zahlweise || null,
      beispiele: cleanStr(p.beispiele, 80) || prev?.beispiele || null,
    });
  }
  return {
    lesbar: !!o.lesbar,
    bank: cleanStr(o.bank, 60),
    zeitraumVon: isDate(o.zeitraumVon) ? o.zeitraumVon : null,
    zeitraumBis: isDate(o.zeitraumBis) ? o.zeitraumBis : null,
    kontostand: money(o.kontostand),
    kontostandDatum: isDate(o.kontostandDatum) ? o.kontostandDatum : null,
    posten: [...seen.values()],
    hinweis: cleanStr(o.hinweis, 240),
  };
}

function errorCode(e) {
  if (e instanceof Anthropic.AuthenticationError) return "bad_key";
  if (e instanceof Anthropic.RateLimitError) return "rate_limited";
  if (e instanceof Anthropic.APIError) {
    if (e.status === 529) return "overloaded";
    if (e.status === 400 && /credit balance/i.test(e.message)) return "bad_key";
    if (e.status === 413 || (e.status === 400 && /too long|too large|exceed|image/i.test(e.message))) return "unreadable";
  }
  return "upstream";
}
const retryable = (e) => e instanceof Anthropic.APIError && [400, 403, 404].includes(e.status) && !/credit balance|too long|too large/i.test(e.message);

export function GET() {
  return json(200, { ok: true, key: !!process.env.ANTHROPIC_API_KEY, model: MODEL, code: !!process.env.FINANZ_CODE });
}

export async function POST(request) {
  if (!process.env.ANTHROPIC_API_KEY) return json(500, { error: "no_key" });
  const code = process.env.FINANZ_CODE;
  if (code && request.headers.get("x-finanz-code") !== code) return json(401, { error: "unauthorized" });
  client ??= new Anthropic();

  let body;
  try { body = await request.json(); } catch { return json(400, { error: "bad_request" }); }
  const files = Array.isArray(body?.files) ? body.files : [];
  if (!files.length) return json(400, { error: "bad_request" });
  const blocks = [];
  let total = 0, pdfs = 0;
  for (const f of files) {
    const type = str(f?.type, 40), data = typeof f?.data === "string" ? f.data : "";
    if (!data || !/^[A-Za-z0-9+/=]+$/.test(data.slice(0, 200))) return json(400, { error: "bad_request" });
    total += data.length;
    if (type === "application/pdf") { pdfs++; blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data } }); }
    else if (IMAGE_TYPES.has(type)) blocks.push({ type: "image", source: { type: "base64", media_type: type, data } });
    else return json(415, { error: "unsupported" });
  }
  if (total > MAX_B64) return json(413, { error: "too_large" });
  if (pdfs > 1 || blocks.length > MAX_IMAGES || (pdfs && blocks.length > 1)) return json(400, { error: "bad_request" });

  const text = blocks.length > 1 ? `Die ${blocks.length} Bilder sind Seiten desselben Kontoauszugs. Bitte auswerten.` : "Bitte den Kontoauszug auswerten.";
  const messages = [{ role: "user", content: [...blocks, { type: "text", text }] }];

  for (const fallback of [true, false]) {
    try {
      const stream = client.beta.messages.stream({
        model: MODEL,
        max_tokens: 32000,
        system: SYSTEM,
        messages,
        output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
        ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
      }, { signal: request.signal, timeout: 280_000 });
      const res = await stream.finalMessage();
      if (res.stop_reason === "refusal") return json(422, { error: "unreadable" });
      if (res.stop_reason === "max_tokens") return json(502, { error: "upstream" });
      const out = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      let parsed;
      try { parsed = JSON.parse(out); } catch { return json(502, { error: "upstream" }); }
      const clean = sanitize(parsed);
      return clean.lesbar ? json(200, clean) : json(422, { error: "unreadable" });
    } catch (e) {
      if (fallback && retryable(e)) continue;
      console.error("konto", e?.status, String(e?.message || e).slice(0, 200));
      return json(502, { error: errorCode(e) });
    }
  }
}
