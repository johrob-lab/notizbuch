import { expect, test, vi } from 'vitest';
import { API_VERSION, MODEL_IDS, THINKING } from '../../src/ki/claude';
import { leseAnfrage, LESE_MAX_TOKENS, LESE_TIMEOUT_MS, leseZeile, pruefeLesung, type LeseAntwort } from '../../src/lesen/anfrage';

const KEY = 'sk-ant-test-0000';

const gueltig = () => ({
  zeile: 'Muster Beispiel Text',
  woerter: [
    { nr: 1, text: 'Muster', sicher: true },
    { nr: 2, text: 'Beispiel', sicher: false },
    { nr: 3, text: 'Texxt', sicher: true, fehler: { vorschlag: 'Text', art: 'Rechtschreibung' } },
  ],
  zusammen: [[2, 3]],
});

test('Form der Anfrage', () => {
  const b = leseAnfrage({ model: 'sonnet', woerterbuch: ['Muster'], kontext: 'Kontext', bild: 'QUJD' }) as any;
  expect(b.model).toBe(MODEL_IDS.sonnet);
  expect(b.max_tokens).toBe(1024);
  expect(LESE_MAX_TOKENS).toBe(1024);
  expect(b.thinking).toEqual(THINKING.sonnet);
  expect(b.tool_choice).toEqual({ type: 'auto' });
  expect('stream' in b).toBe(false);
  expect(b.tools).toHaveLength(1);
  expect(b.tools[0].name).toBe('lesung');
  expect(b.system).toHaveLength(2);
  expect(b.system[0].cache_control).toBeUndefined();
  expect(b.system[1].cache_control).toEqual({ type: 'ephemeral' });
  expect(b.system[1].text).toContain('- Muster');
  expect(b.messages).toHaveLength(1);
  const inhalt = b.messages[0].content;
  expect(inhalt).toContainEqual({ type: 'text', text: 'Kontext' });
  expect(inhalt).toContainEqual({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } });
  expect((leseAnfrage({ model: 'haiku', woerterbuch: [], kontext: 'k', bild: 'x' }) as any).thinking).toEqual(THINKING.haiku);
});

test('pruefeLesung nimmt eine gültige Lesung', () => {
  expect(pruefeLesung(gueltig(), 3)).toEqual(gueltig());
  const ohne: any = gueltig();
  delete ohne.zusammen;
  expect(pruefeLesung(ohne, 3)?.zusammen).toEqual([]);
});

test('pruefeLesung lehnt Ungültiges ab', () => {
  const mit = (f: (l: any) => void) => {
    const l: any = gueltig();
    f(l);
    return pruefeLesung(l, 3);
  };
  expect(pruefeLesung(null, 3)).toBeNull();
  expect(pruefeLesung('text', 3)).toBeNull();
  expect(mit((l) => (l.woerter[0].nr = 0))).toBeNull();
  expect(mit((l) => (l.woerter[0].nr = 4))).toBeNull();
  expect(mit((l) => (l.woerter[0].nr = 1.5))).toBeNull();
  expect(mit((l) => (l.woerter[1].nr = 1))).toBeNull();
  expect(mit((l) => (l.woerter[0].text = 'x'.repeat(101)))).toBeNull();
  expect(mit((l) => (l.woerter[0].text = 'x'.repeat(100)))).not.toBeNull();
  expect(mit((l) => (l.zeile = 'x'.repeat(501)))).toBeNull();
  expect(mit((l) => (l.zusammen = [[2, 9]]))).toBeNull();
  expect(mit((l) => (l.zusammen = [[1, 2], [2, 3]]))).toBeNull();
  expect(mit((l) => (l.zusammen = [[1]]))).toBeNull();
  expect(mit((l) => (l.woerter[0].sicher = 'ja'))).toBeNull();
  expect(mit((l) => (l.woerter[2].fehler.vorschlag = ''))).toBeNull();
  expect(mit((l) => (l.woerter[2].fehler.art = 'Stil'))).toBeNull();
});

test('pruefeLesung nimmt in zusammen nur Kästchen, die nebeneinander liegen', () => {
  const mit = (zusammen: number[][]) => pruefeLesung({ ...gueltig(), zusammen }, 3);
  // 1 und 3 liegen nicht nebeneinander: Die Marke ginge auch über das Wort dazwischen.
  expect(mit([[1, 3]])).toBeNull();
  expect(mit([[1, 2, 3]])?.zusammen).toEqual([[1, 2, 3]]);
  expect(mit([[3, 2]])?.zusammen).toEqual([[3, 2]]);
});

test('pruefeLesung nimmt einen Fehler bei einem unsicheren Wort an', () => {
  const l: any = gueltig();
  l.woerter[1].fehler = { vorschlag: 'Beispiel', art: 'Grammatik' };
  expect(pruefeLesung(l, 3)).not.toBeNull();
});

/** Ein falsches fetch mit einer festen Antwort. */
function fake(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}
const antwort = (input: unknown, name = 'lesung') => ({
  content: [{ type: 'tool_use', id: 't1', name, input }],
  usage: { input_tokens: 500, output_tokens: 90 },
});
const lies = (f: typeof fetch) => leseZeile({ key: KEY, body: { x: 1 }, n: 3, fetchImpl: f });

test('leseZeile: eine gültige Antwort gibt die Lesung und die Zahlen', async () => {
  const { f, calls } = fake(200, antwort(gueltig()));
  const r = await lies(f);
  expect(r).toEqual({ ok: true, lesung: gueltig(), usage: { input_tokens: 500, output_tokens: 90 } });
  expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
  expect(calls[0].init.method).toBe('POST');
  expect(calls[0].init.body).toBe(JSON.stringify({ x: 1 }));
  const h = calls[0].init.headers as Record<string, string>;
  expect(h['x-api-key']).toBe(KEY);
  expect(h['anthropic-version']).toBe(API_VERSION);
  expect(h['anthropic-dangerous-direct-browser-access']).toBe('true');
});

test('leseZeile: ohne Werkzeug oder mit ungültiger Eingabe gibt form', async () => {
  expect(await lies(fake(200, { content: [{ type: 'text', text: 'Hallo' }], usage: { input_tokens: 5, output_tokens: 2 } }).f)).toEqual({
    ok: false,
    grund: 'form',
    usage: { input_tokens: 5, output_tokens: 2 },
  });
  expect((await lies(fake(200, antwort(gueltig(), 'anderes')).f)).ok).toBe(false);
  const r = await lies(fake(200, antwort({ zeile: 1 })).f);
  expect(r).toMatchObject({ ok: false, grund: 'form' });
});

test('leseZeile: Fehler der Schnittstelle', async () => {
  expect(await lies(fake(401, { error: { type: 'authentication_error', message: 'x' } }).f)).toEqual({ ok: false, grund: 'key', usage: null });
  expect(await lies(fake(400, { error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } }).f)).toMatchObject({
    ok: false,
    grund: 'credit',
  });
  expect(await lies(fake(529, { error: { type: 'overloaded_error', message: 'busy' } }).f)).toMatchObject({ ok: false, grund: 'unavailable' });
  const kaputt = (async () => new Response('keine json', { status: 500 })) as unknown as typeof fetch;
  expect(await lies(kaputt)).toMatchObject({ ok: false, grund: 'unavailable' });
});

test('leseZeile: ein Netzfehler gibt offline', async () => {
  const netz = (async () => {
    throw new TypeError('Failed to fetch');
  }) as unknown as typeof fetch;
  expect(await lies(netz)).toEqual({ ok: false, grund: 'offline', usage: null });
});

test('leseZeile: 400, 404, 413 und 422 kommen immer wieder und gelten als form, das Guthaben bleibt credit', async () => {
  for (const status of [400, 404, 413, 422]) {
    expect(await lies(fake(status, { error: { type: 'invalid_request_error', message: 'So nicht' } }).f)).toEqual({ ok: false, grund: 'form', usage: null });
  }
  // Auch ohne lesbaren Körper, etwa von einem Zwischenrechner.
  const ohneJson = (async () => new Response('zu groß', { status: 413 })) as unknown as typeof fetch;
  expect(await lies(ohneJson)).toEqual({ ok: false, grund: 'form', usage: null });
  expect(await lies(fake(400, { error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } }).f)).toMatchObject({ grund: 'credit' });
  expect(await lies(fake(403, { error: { type: 'permission_error', message: 'x' } }).f)).toMatchObject({ grund: 'key' });
  expect(await lies(fake(429, { error: { type: 'rate_limit_error', message: 'langsamer' } }).f)).toMatchObject({ grund: 'unavailable' });
  expect(await lies(fake(500, { error: { type: 'api_error', message: 'x' } }).f)).toMatchObject({ grund: 'unavailable' });
});

/** Ein fetch, das nie antwortet, bis sein Signal abbricht: dann wie der Browser mit einem AbortError. `signale` sammelt die Signale. */
function haengt() {
  const signale: AbortSignal[] = [];
  const f = (async (_url: string, init: RequestInit) => {
    const signal = init.signal!;
    signale.push(signal);
    return new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Abgebrochen', 'AbortError'))));
  }) as unknown as typeof fetch;
  return { f, signale };
}

test('leseZeile: nach 60 s ohne Antwort bricht sie ab und meldet unavailable', async () => {
  expect(LESE_TIMEOUT_MS).toBe(60_000);
  vi.useFakeTimers();
  try {
    const { f, signale } = haengt();
    let ergebnis: LeseAntwort | undefined;
    void lies(f).then((r) => (ergebnis = r));
    await vi.advanceTimersByTimeAsync(LESE_TIMEOUT_MS - 1);
    expect(ergebnis).toBeUndefined();
    expect(signale[0].aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(ergebnis).toEqual({ ok: false, grund: 'unavailable', usage: null });
    expect(signale[0].aborted).toBe(true);
    // Mit einer Antwort bleibt kein Zeitgeber zurück.
    await lies(fake(200, antwort(gueltig())).f);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test('leseZeile: bleibt der Körper der Antwort aus, gilt das nach 60 s als unavailable, nicht als form', async () => {
  vi.useFakeTimers();
  try {
    const f = (async (_url: string, init: RequestInit) => {
      const signal = init.signal!;
      const json = () => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Abgebrochen', 'AbortError'))));
      return { ok: true, status: 200, json } as unknown as Response;
    }) as unknown as typeof fetch;
    let ergebnis: LeseAntwort | undefined;
    void lies(f).then((r) => (ergebnis = r));
    await vi.advanceTimersByTimeAsync(LESE_TIMEOUT_MS);
    expect(ergebnis).toEqual({ ok: false, grund: 'unavailable', usage: null });
  } finally {
    vi.useRealTimers();
  }
});

test('leseZeile: das Signal des Aufrufers bricht die Anfrage ab', async () => {
  const { f, signale } = haengt();
  const abbruch = new AbortController();
  const laeuft = leseZeile({ key: KEY, body: { x: 1 }, n: 3, signal: abbruch.signal, fetchImpl: f });
  await Promise.resolve();
  abbruch.abort();
  expect(await laeuft).toMatchObject({ ok: false });
  expect(signale[0].aborted).toBe(true);
});
