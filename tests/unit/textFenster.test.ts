import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, test, vi } from 'vitest';
import { GestureFilter } from '../../src/ink/gestures';
import { FAILURE_TEXT } from '../../src/ki/claude';
import { TextFenster, type LeseErgebnis } from '../../src/ui/TextFenster';
import * as zwischenablage from '../../src/ui/zwischenablage';

const wurzel = document.createElement('div');
document.body.append(wurzel);
afterEach(() => {
  render(null, wurzel);
  vi.restoreAllMocks();
});

async function zeige(ergebnis: LeseErgebnis) {
  const zu = vi.fn();
  const kopiert = vi.fn();
  await act(async () => {
    render(h(TextFenster, { lesen: async () => ergebnis, filter: new GestureFilter(), onSchliessen: zu, onKopiert: kopiert }), wurzel);
  });
  return { zu, kopiert };
}
const knopf = (name: string) => [...wurzel.querySelectorAll('button')].find((b) => b.textContent === name)!;
const feld = () => wurzel.querySelector('textarea')!;

const OK: LeseErgebnis = { ok: true, text: 'Probe eins\nProbe zwei', unsicher: ['zwei'], kosten: '≈ 0,5 Cent' };

test('TextFenster copies what is in the field', async () => {
  const kopieren = vi.spyOn(zwischenablage, 'textKopieren').mockResolvedValue(true);
  const { zu, kopiert } = await zeige(OK);
  expect(feld().value).toBe('Probe eins\nProbe zwei');
  expect(wurzel.textContent).toContain('Bitte prüfen: zwei');
  expect(feld().value).not.toContain('Bitte prüfen');
  expect(wurzel.textContent).toContain('≈ 0,5 Cent');
  feld().value = 'Probe eins\nProbe zwei, ausgebessert';
  await act(async () => knopf('Kopieren').click());
  expect(kopieren).toHaveBeenCalledWith('Probe eins\nProbe zwei, ausgebessert');
  expect(kopiert).toHaveBeenCalled();
  expect(zu).not.toHaveBeenCalled();
});

test('TextFenster copies nothing on Abbrechen', async () => {
  const kopieren = vi.spyOn(zwischenablage, 'textKopieren').mockResolvedValue(true);
  const { zu, kopiert } = await zeige(OK);
  await act(async () => knopf('Abbrechen').click());
  expect(kopieren).not.toHaveBeenCalled();
  expect(kopiert).not.toHaveBeenCalled();
  expect(zu).toHaveBeenCalled();
});

test('TextFenster stays open and says so when the copy fails', async () => {
  vi.spyOn(zwischenablage, 'textKopieren').mockResolvedValue(false);
  const { zu, kopiert } = await zeige(OK);
  await act(async () => knopf('Kopieren').click());
  expect(wurzel.textContent).toContain('Der Text ließ sich nicht kopieren.');
  expect(kopiert).not.toHaveBeenCalled();
  expect(zu).not.toHaveBeenCalled();
});

test('TextFenster shows the reason of a failure and offers only Schließen', async () => {
  const { zu } = await zeige({ ok: false, grund: 'offline' });
  expect(wurzel.textContent).toContain(FAILURE_TEXT.offline);
  expect(wurzel.querySelector('textarea')).toBeNull();
  await act(async () => knopf('Schließen').click());
  expect(zu).toHaveBeenCalled();
});

test('TextFenster says so when Claude found no text or the image failed', async () => {
  await zeige({ ok: false, grund: 'form' });
  expect(wurzel.textContent).toContain('Claude hat keinen Text gefunden.');
  render(null, wurzel);
  await zeige({ ok: false, grund: 'bild' });
  expect(wurzel.textContent).toContain('Das Bild der Auswahl ließ sich nicht erstellen.');
});

test('TextFenster says Claude is reading until the answer is there and aborts on Abbrechen', async () => {
  let signal!: AbortSignal;
  const zu = vi.fn();
  await act(async () => {
    render(
      h(TextFenster, {
        lesen: (s: AbortSignal) => {
          signal = s;
          return new Promise<LeseErgebnis>(() => {});
        },
        filter: new GestureFilter(),
        onSchliessen: zu,
        onKopiert() {},
      }),
      wurzel,
    );
  });
  expect(wurzel.textContent).toContain('Claude liest …');
  await act(async () => knopf('Abbrechen').click());
  expect(zu).toHaveBeenCalled();
  await act(async () => render(null, wurzel));
  expect(signal.aborted).toBe(true);
});
