// Policen-Leser für die Finanzanalyse: nimmt EIN Foto oder PDF einer Versicherung entgegen,
// lässt Claude die Vertragsdaten auslesen und gibt sie als JSON zurück. Es wird nichts gespeichert.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = process.env.POLICE_MODEL || "claude-opus-5-5";
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const MAX_B64 = 4_200_000; // ~3 MB Datei – unter Vercels Grenze von 4,5 MB pro Anfrage
const ZAHLWEISEN = ["Monatlich", "Alle 2 Monate", "Vierteljährlich", "Halbjährlich", "Jährlich", "Einmalig"];

const SYSTEM = `Du liest Versicherungs- und Vorsorgeunterlagen deutscher Kunden aus (Police, Versicherungsschein, Beitragsrechnung, Nachtrag, Jahresmitteilung, Kontoauszug-Ausschnitt).
Gib nur Werte zurück, die im Dokument stehen. Erfinde nichts; was fehlt oder unleserlich ist, ist null.

Felder:
- lesbar: false, wenn das Dokument keine Versicherungs-/Vorsorgeunterlage ist oder nicht lesbar ist.
- versicherer: Name der Versicherungsgesellschaft bzw. des Anbieters, kurz und üblich geschrieben (z. B. "Allianz", "HUK-COBURG", "Debeka"). Nicht der Vermittler oder Makler.
- sparte: Art des Vertrags in eigenen Worten (z. B. "Privathaftpflicht", "Hausrat", "Kfz-Versicherung").
- passtZurErwartung: true, wenn das Dokument zur erwarteten Vertragsart passt, die der Nutzer nennt; sonst false.
- tarif: Tarif- oder Produktname, falls angegeben.
- vertragsnummer: Versicherungsschein- bzw. Vertragsnummer.
- beitrag: aktueller Zahlbetrag je Zahlungsperiode in Euro inklusive Versicherungsteuer, genau so wie er abgebucht wird (nicht auf den Monat umrechnen). Bei mehreren Beträgen den aktuellen Gesamtbeitrag des Vertrags.
- zahlweise: eine der vorgegebenen Zahlweisen.
- faelligkeitMonat: Monat der Hauptfälligkeit bzw. der nächsten Abbuchung als Zahl 1–12 (bei monatlicher Zahlweise null).
- vertragsbeginn: Beginn des Vertrags als JJJJ-MM-TT, falls angegeben.
- hinweis: höchstens ein kurzer Satz auf Deutsch, nur wenn etwas unsicher ist (z. B. mehrere Verträge im Dokument, Betrag schlecht lesbar); sonst null.`;

const nullable = (t) => ({ anyOf: [t, { type: "null" }] });
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["lesbar", "versicherer", "sparte", "passtZurErwartung", "tarif", "vertragsnummer", "beitrag", "zahlweise", "faelligkeitMonat", "vertragsbeginn", "hinweis"],
  properties: {
    lesbar: { type: "boolean" },
    versicherer: nullable({ type: "string" }),
    sparte: nullable({ type: "string" }),
    passtZurErwartung: { type: "boolean" },
    tarif: nullable({ type: "string" }),
    vertragsnummer: nullable({ type: "string" }),
    beitrag: nullable({ type: "number" }),
    zahlweise: nullable({ type: "string", enum: ZAHLWEISEN }),
    faelligkeitMonat: nullable({ type: "integer" }),
    vertragsbeginn: nullable({ type: "string" }),
    hinweis: nullable({ type: "string" }),
  },
};

let client;
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const cleanStr = (v, max) => { const s = str(v, max); return s || null; };

// Antwort des Modells prüfen und begrenzen, bevor sie zur Seite geht.
function sanitize(o) {
  const n = typeof o.beitrag === "number" && isFinite(o.beitrag) && o.beitrag > 0 && o.beitrag < 100000 ? Math.round(o.beitrag * 100) / 100 : null;
  const m = Number.isInteger(o.faelligkeitMonat) && o.faelligkeitMonat >= 1 && o.faelligkeitMonat <= 12 ? o.faelligkeitMonat : null;
  return {
    lesbar: !!o.lesbar,
    versicherer: cleanStr(o.versicherer, 80),
    sparte: cleanStr(o.sparte, 80),
    passtZurErwartung: o.passtZurErwartung !== false,
    tarif: cleanStr(o.tarif, 80),
    vertragsnummer: cleanStr(o.vertragsnummer, 60),
    beitrag: n,
    zahlweise: ZAHLWEISEN.includes(o.zahlweise) ? o.zahlweise : null,
    faelligkeitMonat: m,
    vertragsbeginn: /^\d{4}-\d{2}-\d{2}$/.test(o.vertragsbeginn || "") ? o.vertragsbeginn : null,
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

// Aufruf im Browser zeigt, ob der Server läuft und der Key gesetzt ist.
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
  const type = str(body?.file?.type, 40);
  const data = typeof body?.file?.data === "string" ? body.file.data : "";
  if (!data || !/^[A-Za-z0-9+/=]+$/.test(data.slice(0, 200))) return json(400, { error: "bad_request" });
  if (data.length > MAX_B64) return json(413, { error: "too_large" });
  let block;
  if (type === "application/pdf") block = { type: "document", source: { type: "base64", media_type: "application/pdf", data } };
  else if (IMAGE_TYPES.has(type)) block = { type: "image", source: { type: "base64", media_type: type, data } };
  else return json(415, { error: "unsupported" });

  const erwartet = str(body.erwartet, 100) || "unbekannt";
  const messages = [{ role: "user", content: [block, { type: "text", text: `Erwartete Vertragsart laut Kunde: ${erwartet}\nBitte lies die Vertragsdaten aus.` }] }];

  for (const fallback of [true, false]) {
    try {
      const res = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        system: SYSTEM,
        messages,
        output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
        ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
      }, { signal: request.signal, timeout: 110_000 });
      if (res.stop_reason === "refusal") return json(422, { error: "unreadable" });
      if (res.stop_reason === "max_tokens") return json(502, { error: "upstream" });
      const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      let parsed;
      try { parsed = JSON.parse(text); } catch { return json(502, { error: "upstream" }); }
      const out = sanitize(parsed);
      return json(out.lesbar ? 200 : 422, out.lesbar ? out : { error: "unreadable" });
    } catch (e) {
      if (fallback && retryable(e)) continue;
      console.error("police", e?.status, String(e?.message || e).slice(0, 200));
      return json(502, { error: errorCode(e) });
    }
  }
}
