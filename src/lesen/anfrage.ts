import { API_URL, failureOf, MODEL_IDS, THINKING, apiHeaders, type ApiMessage, type KiFailure, type Usage } from '../ki/claude';
import type { KiModel } from '../lib/settings';
import { LESE_REGELN, LESUNG_WERKZEUG, woerterbuchText } from './regeln';

// Die Anfrage an Claude für eine Zeile und die strenge Prüfung der Antwort. Nichts hier plant oder speichert.

/** Eine Zeile ist kurz, die Antwort auch: Mehr als das braucht keine Lesung. */
export const LESE_MAX_TOKENS = 1024;
/** So lange wartet eine Anfrage auf die ganze Antwort, dann bricht sie ab: Claude gilt als nicht erreichbar (`unavailable`). */
export const LESE_TIMEOUT_MS = 60_000;
/**
 * Fehler der Schnittstelle, die bei derselben Anfrage immer wiederkämen (sie ist so ungültig, zu groß oder geht ins Leere). Eine Zeile
 * mit einem davon gilt wie eine Antwort in falscher Form (`form`) und wird nie wieder geschickt. Ein Hinweis aufs Guthaben bleibt `credit`.
 */
const NIE_WIEDER = new Set([400, 404, 413, 422]);

/** Grenzen für die Antwort: Was darüber liegt, stammt nicht aus der festen Form und fällt weg. */
const WORT_MAX = 100;
const ZEILE_MAX = 500;
const ARTEN = ['Rechtschreibung', 'Grammatik'] as const;

export type Lesung = {
  zeile: string;
  woerter: { nr: number; text: string; sicher: boolean; fehler?: { vorschlag: string; art: 'Rechtschreibung' | 'Grammatik' } }[];
  zusammen: number[][];
};

const istObjekt = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Die Eingabe des Werkzeugs als `Lesung`, wenn sie ganz in der festen Form ist (`n` Kästchen), sonst `null`. Eine Gruppe in `zusammen`
 * hat mindestens zwei Nummern, die nebeneinander liegen (in beliebiger Reihenfolge), und keine Nummer steht in zwei Gruppen.
 */
export function pruefeLesung(input: unknown, n: number): Lesung | null {
  if (!istObjekt(input)) return null;
  const { zeile, woerter, zusammen } = input;
  if (typeof zeile !== 'string' || zeile.length > ZEILE_MAX || !Array.isArray(woerter)) return null;
  const nummern = new Set<number>();
  const geprueft: Lesung['woerter'] = [];
  for (const w of woerter) {
    if (!istObjekt(w)) return null;
    const { nr, text, sicher, fehler } = w;
    if (typeof nr !== 'number' || !Number.isInteger(nr) || nr < 1 || nr > n || nummern.has(nr)) return null;
    if (typeof text !== 'string' || text.length > WORT_MAX || typeof sicher !== 'boolean') return null;
    nummern.add(nr);
    const eintrag: Lesung['woerter'][number] = { nr, text, sicher };
    if (fehler !== undefined) {
      if (!istObjekt(fehler)) return null;
      const { vorschlag, art } = fehler;
      if (typeof vorschlag !== 'string' || vorschlag.length < 1 || vorschlag.length > WORT_MAX) return null;
      if (art !== ARTEN[0] && art !== ARTEN[1]) return null;
      eintrag.fehler = { vorschlag, art };
    }
    geprueft.push(eintrag);
  }
  const gruppen: number[][] = [];
  if (zusammen !== undefined) {
    if (!Array.isArray(zusammen)) return null;
    const vergeben = new Set<number>();
    for (const g of zusammen) {
      if (!Array.isArray(g) || g.length < 2) return null;
      for (const nr of g) {
        if (typeof nr !== 'number' || !nummern.has(nr) || vergeben.has(nr)) return null;
        vergeben.add(nr);
      }
      // Nur Kästchen nebeneinander: Sonst ginge die Marke auch über die Wörter dazwischen.
      const sortiert = [...g].sort((x, y) => x - y);
      if (sortiert.some((nr, i) => i > 0 && nr !== sortiert[i - 1] + 1)) return null;
      gruppen.push([...g]);
    }
  }
  return { zeile, woerter: geprueft, zusammen: gruppen };
}

/**
 * Der Körper der Anfrage. `thinking` ist wie bei jeder Frage gesetzt (ohne Angabe dächten die Modelle vorab), und das Werkzeug wird
 * nicht erzwungen, weil die Schnittstelle das mit Denken ablehnt: `tool_choice` ist `auto`, die Regeln verlangen das Werkzeug.
 * Nicht gestreamt: Die Antwort ist kurz und wird erst als Ganzes gebraucht. Regeln und Wörterbuch stehen im Zwischenspeicher.
 */
export function leseAnfrage(o: { model: KiModel; woerterbuch: readonly string[]; kontext: string; bild: string }): Record<string, unknown> {
  const messages: ApiMessage[] = [
    {
      role: 'user',
      content: [
        { type: 'text', text: o.kontext },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: o.bild } },
      ],
    },
  ];
  return {
    model: MODEL_IDS[o.model],
    max_tokens: LESE_MAX_TOKENS,
    thinking: THINKING[o.model],
    system: [
      { type: 'text', text: LESE_REGELN },
      { type: 'text', text: woerterbuchText(o.woerterbuch), cache_control: { type: 'ephemeral' } },
    ],
    tools: [LESUNG_WERKZEUG],
    tool_choice: { type: 'auto' },
    messages,
  };
}

export type LeseAntwort =
  | { ok: true; lesung: Lesung; usage: Usage | null }
  | { ok: false; grund: KiFailure | 'form'; usage: Usage | null };

const zahl = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Die Zahlen für die Kosten aus der Antwort, `null` ohne brauchbare Angaben. */
function usageVon(v: unknown): Usage | null {
  if (!istObjekt(v) || !zahl(v.input_tokens) || !zahl(v.output_tokens)) return null;
  const usage: Usage = { input_tokens: v.input_tokens, output_tokens: v.output_tokens };
  if (zahl(v.cache_creation_input_tokens)) usage.cache_creation_input_tokens = v.cache_creation_input_tokens;
  if (zahl(v.cache_read_input_tokens)) usage.cache_read_input_tokens = v.cache_read_input_tokens;
  return usage;
}

/** `stop` ist der `stop_reason` der Antwort, `null` ohne (Fehler, Abbruch, kein Netz). */
export type WerkzeugAntwort<T> =
  | { ok: true; wert: T; usage: Usage | null; stop: string | null }
  | { ok: false; grund: KiFailure | 'form'; usage: Usage | null; stop: string | null };

/**
 * Schickt die Anfrage und holt die Eingabe des Werkzeugs `werkzeug` aus der Antwort. Der Schlüssel geht nur in den Kopf. Kein Netz
 * (`TypeError`) gibt `offline`, ein HTTP-Fehler den Grund von `failureOf` (400, 404, 413 und 422 ohne Hinweis aufs Guthaben aber `form`),
 * jede andere Störung `unavailable`, auch eine Antwort, die nach `timeoutMs` noch nicht ganz da ist. Eine Antwort ohne das Werkzeug oder
 * mit einer Eingabe, die `pruefe` nicht annimmt (`null`), gibt `form`. Bricht der Aufrufer über `signal` ab, bricht auch die Anfrage ab.
 */
export async function sendeWerkzeug<T>(o: {
  key: string;
  body: Record<string, unknown>;
  werkzeug: string;
  pruefe: (input: unknown) => T | null;
  timeoutMs: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<WerkzeugAntwort<T>> {
  // Ein eigener Abbruch für die Zeitgrenze, und der Abbruch des Aufrufers geht an ihn weiter.
  const abbruch = new AbortController();
  const timer = setTimeout(() => abbruch.abort(), o.timeoutMs);
  const weiter = () => abbruch.abort();
  if (o.signal?.aborted) abbruch.abort();
  else o.signal?.addEventListener('abort', weiter, { once: true });
  try {
    // Das globale fetch erst hier lesen: Tests ersetzen es.
    const send = o.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
    const res = await send(API_URL, { method: 'POST', headers: apiHeaders(o.key), body: JSON.stringify(o.body), signal: abbruch.signal });
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    // Abgebrochen, während der Körper kam: Das ist keine Antwort, auch keine in falscher Form.
    if (abbruch.signal.aborted) return { ok: false, grund: 'unavailable', usage: null, stop: null };
    if (!res.ok) {
      const e = istObjekt(json) && istObjekt(json.error) ? json.error : {};
      const grund = failureOf(res.status, typeof e.type === 'string' ? e.type : undefined, typeof e.message === 'string' ? e.message : undefined);
      return { ok: false, grund: grund === 'unavailable' && NIE_WIEDER.has(res.status) ? 'form' : grund, usage: null, stop: null };
    }
    const usage = istObjekt(json) ? usageVon(json.usage) : null;
    const inhalt = istObjekt(json) && Array.isArray(json.content) ? json.content : [];
    const aufruf = inhalt.find((b) => istObjekt(b) && b.type === 'tool_use' && b.name === o.werkzeug);
    const wert = istObjekt(aufruf) ? o.pruefe(aufruf.input) : null;
    const stop = istObjekt(json) && typeof json.stop_reason === 'string' ? json.stop_reason : null;
    return wert !== null ? { ok: true, wert, usage, stop } : { ok: false, grund: 'form', usage, stop };
  } catch (e) {
    // Nach einem Abbruch ist Claude nicht erreichbar, auch wenn der Browser dabei einen Netzfehler meldet.
    return { ok: false, grund: e instanceof TypeError && !abbruch.signal.aborted ? 'offline' : 'unavailable', usage: null, stop: null };
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', weiter);
  }
}

/**
 * Schickt die Anfrage einer Zeile und prüft die Antwort (Versand und Fehler wie bei `sendeWerkzeug`, Zeitgrenze `LESE_TIMEOUT_MS`).
 * Eine Antwort ohne das Werkzeug `lesung` oder mit ungültiger Eingabe gibt `form`: Sie hat keine Markierungen und wird nicht wiederholt.
 */
export async function leseZeile(o: {
  key: string;
  body: Record<string, unknown>;
  n: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<LeseAntwort> {
  const r = await sendeWerkzeug({
    key: o.key,
    body: o.body,
    werkzeug: LESUNG_WERKZEUG.name,
    pruefe: (input) => pruefeLesung(input, o.n),
    timeoutMs: LESE_TIMEOUT_MS,
    signal: o.signal,
    fetchImpl: o.fetchImpl,
  });
  return r.ok ? { ok: true, lesung: r.wert, usage: r.usage } : { ok: false, grund: r.grund, usage: r.usage };
}
