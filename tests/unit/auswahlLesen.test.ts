import { expect, test } from 'vitest';
import { MODEL_IDS } from '../../src/ki/claude';
import { AUSWAHL_REGELN, AUSWAHL_WERKZEUG, auswahlLeseAnfrage, leseAuswahl, pruefeAuswahlText } from '../../src/lesen/auswahlLesen';
import { woerterbuchText } from '../../src/lesen/regeln';

const KEY = 'sk-ant-test-0000';

test('auswahlLeseAnfrage sends only the selection image with rules and dictionary', () => {
  const b = auswahlLeseAnfrage({ model: 'sonnet', woerterbuch: ['Erfundenname'], bild: 'QUJD' }) as any;
  expect(b.model).toBe(MODEL_IDS.sonnet);
  expect(b.max_tokens).toBe(2048);
  expect(b.tools).toEqual([AUSWAHL_WERKZEUG]);
  expect(AUSWAHL_WERKZEUG.name).toBe('auswahl_text');
  expect(b.tool_choice).toEqual({ type: 'auto' });
  expect(b.system[0].text).toBe(AUSWAHL_REGELN);
  expect(b.system[1].text).toBe(woerterbuchText(['Erfundenname']));
  expect(b.system[1].cache_control).toEqual({ type: 'ephemeral' });
  expect(b.messages).toHaveLength(1);
  expect(b.messages[0].content).toEqual([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } }]);
});

test('pruefeAuswahlText accepts text and unsure words and rejects the rest', () => {
  expect(pruefeAuswahlText({ text: 'Zeile eins\nZeile zwei', unsicher: ['zwei'] })).toEqual({ text: 'Zeile eins\nZeile zwei', unsicher: ['zwei'] });
  expect(pruefeAuswahlText({ text: 'Nur Text', unsicher: [] })).toEqual({ text: 'Nur Text', unsicher: [] });
  expect(pruefeAuswahlText(null)).toBeNull();
  expect(pruefeAuswahlText('text')).toBeNull();
  expect(pruefeAuswahlText({ unsicher: [] })).toBeNull();
  expect(pruefeAuswahlText({ text: '', unsicher: [] })).toBeNull();
  expect(pruefeAuswahlText({ text: '  \n ', unsicher: [] })).toBeNull();
  expect(pruefeAuswahlText({ text: 5, unsicher: [] })).toBeNull();
  expect(pruefeAuswahlText({ text: 'x' })).toBeNull();
  expect(pruefeAuswahlText({ text: 'x', unsicher: 'zwei' })).toBeNull();
  expect(pruefeAuswahlText({ text: 'x', unsicher: [1] })).toBeNull();
});

/** Ein falsches fetch mit einer festen Antwort. */
function fake(status: number, body: unknown): typeof fetch {
  return (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}
const lies = (fetchImpl: typeof fetch) => leseAuswahl({ key: KEY, model: 'sonnet', woerterbuch: [], bild: 'QUJD', fetchImpl });

test('leseAuswahl returns text, unsure words and the cost line', async () => {
  const antwort = {
    content: [{ type: 'tool_use', id: 't1', name: 'auswahl_text', input: { text: 'Probe eins', unsicher: ['eins'] } }],
    usage: { input_tokens: 1000, output_tokens: 100 },
  };
  const r = await lies(fake(200, antwort));
  expect(r).toMatchObject({ ok: true, text: 'Probe eins', unsicher: ['eins'] });
  expect(r.ok && r.kosten).toMatch(/Cent/);
  const ohneZahlen = await lies(fake(200, { content: antwort.content }));
  expect(ohneZahlen).toEqual({ ok: true, text: 'Probe eins', unsicher: ['eins'], kosten: null });
});

test('leseAuswahl maps failures like Mitlesen', async () => {
  const netz = (async () => {
    throw new TypeError('Failed to fetch');
  }) as unknown as typeof fetch;
  expect(await lies(netz)).toEqual({ ok: false, grund: 'offline' });
  expect(await lies(fake(401, { error: { type: 'authentication_error', message: 'x' } }))).toEqual({ ok: false, grund: 'key' });
  const ohneWerkzeug = { content: [{ type: 'text', text: 'Hallo' }], usage: { input_tokens: 5, output_tokens: 2 } };
  expect(await lies(fake(200, ohneWerkzeug))).toEqual({ ok: false, grund: 'form' });
  const leer = { content: [{ type: 'tool_use', id: 't', name: 'auswahl_text', input: { text: '', unsicher: [] } }] };
  expect(await lies(fake(200, leer))).toEqual({ ok: false, grund: 'form' });
});

test('a cut-off reading says the selection is too large', async () => {
  // Die Antwort endet mit max_tokens: Auch eine Eingabe, die gerade noch passt, gilt nicht als ganze Abschrift.
  const abgeschnitten = {
    content: [{ type: 'tool_use', id: 't1', name: 'auswahl_text', input: { text: 'Probe eins', unsicher: [] } }],
    stop_reason: 'max_tokens',
    usage: { input_tokens: 1000, output_tokens: 2048 },
  };
  expect(await lies(fake(200, abgeschnitten))).toEqual({ ok: false, grund: 'zuGross' });
  // Ohne ganze Eingabe, aber auch mit max_tokens.
  const ohneEingabe = { content: [{ type: 'text', text: 'Hal' }], stop_reason: 'max_tokens', usage: { input_tokens: 1000, output_tokens: 2048 } };
  expect(await lies(fake(200, ohneEingabe))).toEqual({ ok: false, grund: 'zuGross' });
});
