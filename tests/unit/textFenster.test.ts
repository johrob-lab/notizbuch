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

/** Zeigt das Fenster, das Lesen gibt `ergebnis` (oder ist selbst die Funktion `ergebnis`). */
async function zeige(ergebnis: LeseErgebnis | (() => Promise<LeseErgebnis>), filter = new GestureFilter()) {
  const zu = vi.fn();
  const kopiert = vi.fn();
  const lesen = typeof ergebnis === 'function' ? ergebnis : async () => ergebnis;
  await act(async () => {
    render(h(TextFenster, { lesen, filter, onSchliessen: zu, onKopiert: kopiert }), wurzel);
  });
  return { zu, kopiert };
}
const knopf = (name: string) => [...wurzel.querySelectorAll('button')].find((b) => b.textContent === name)!;
const feld = () => wurzel.querySelector('textarea')!;
const warte = (ms: number) => new Promise<void>((fertig) => setTimeout(fertig, ms));

// Zeiger wie in tests/unit/askWindow.test.ts: Die Zeit gibt der Test vor. happy-dom rechnet keine Größen aus, jedes Element liegt bei
// 0, 0, und dort tippen die Zeiger.
type Art = 'pen' | 'touch' | 'mouse';

function zeiger(el: Element, type: string, o: { art: Art; t: number; groesse?: number; id?: number }): void {
  const ev = new PointerEvent(type, {
    pointerId: o.id ?? 7,
    pointerType: o.art,
    clientX: 0,
    clientY: 0,
    width: o.groesse ?? 1,
    height: o.groesse ?? 1,
    button: 0,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(ev, 'timeStamp', { value: o.t });
  el.dispatchEvent(ev);
}

/** Ein Tipp: aufsetzen und 40 ms später abheben. */
function tippe(el: Element, art: Art, groesse?: number): void {
  const t = performance.now();
  zeiger(el, 'pointerdown', { art, t, groesse });
  zeiger(el, 'pointerup', { art, t: t + 40, groesse });
}

/**
 * Was Safari nach dem Abheben einer Berührung des Felds tut: Es meldet ihr Ende, dann Maustaste und Klick. Hält niemand das Ende oder
 * die Maustaste auf, bekommt das Feld den Fokus (am iPad geht die Tastatur auf). happy-dom setzt ihn nicht selbst, das tut hier der
 * Test. Gibt die drei Ereignisse zurück.
 */
function nachDerBeruehrung(el: HTMLElement): Event[] {
  const ende = new TouchEvent('touchend', { bubbles: true, cancelable: true, changedTouches: [new Touch({ identifier: 1, target: el, clientX: 0, clientY: 0 })] });
  el.dispatchEvent(ende);
  const taste = new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 0, clientY: 0, detail: 1 });
  el.dispatchEvent(taste);
  if (!ende.defaultPrevented && !taste.defaultPrevented) el.focus();
  const klick = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 0, clientY: 0, detail: 1 });
  el.dispatchEvent(klick);
  return [ende, taste, klick];
}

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

test('TextFenster says Claude is unavailable when reading fails unexpectedly', async () => {
  const { zu } = await zeige(() => Promise.reject(new Error('unerwartet')));
  expect(wurzel.textContent).toContain(FAILURE_TEXT.unavailable);
  expect(wurzel.textContent).not.toContain('Claude liest');
  await act(async () => knopf('Schließen').click());
  expect(zu).toHaveBeenCalled();
});

test('a resting hand does not put the focus into the field, a finger does', async () => {
  const filter = new GestureFilter();
  await zeige(OK, filter);
  // Der Stift schreibt auf der Seite: Das Tor lehnt den Finger auf dem Feld ab, er ist die Hand. Ihr Ende, die Maustaste und der Klick
  // daraus gehen nicht durch, das Feld bekommt keinen Fokus.
  filter.penDown(performance.now());
  tippe(feld(), 'touch', 10);
  expect(nachDerBeruehrung(feld()).map((e) => e.defaultPrevented)).toEqual([true, true, true]);
  expect(document.activeElement).not.toBe(feld());
  // Der Stift hebt ab. 300 ms später ist ein Finger wieder ein Finger, und sein Tipp setzt den Fokus ins Feld.
  filter.penUp(performance.now());
  await warte(300);
  tippe(feld(), 'touch', 10);
  expect(nachDerBeruehrung(feld()).map((e) => e.defaultPrevented)).toEqual([false, false, false]);
  expect(document.activeElement).toBe(feld());
});

test('a pen on the window holds the gate for the hand', async () => {
  const filter = new GestureFilter();
  await zeige(OK, filter);
  // Der Stift setzt auf dem Feld auf (Kritzeln): Solange er liegt, ist ein Finger die Hand. Er hebt ab, wo auch immer: Das Tor hört es.
  zeiger(feld(), 'pointerdown', { art: 'pen', t: performance.now(), id: 3 });
  expect(filter.acceptTouch({ width: 1, height: 1 }, performance.now())).toBe(false);
  zeiger(document.body, 'pointerup', { art: 'pen', t: performance.now(), id: 3 });
  await warte(300);
  expect(filter.acceptTouch({ width: 1, height: 1 }, performance.now())).toBe(true);
});

test('the click after a tap that closes the window reaches nothing below it', async () => {
  vi.spyOn(zwischenablage, 'textKopieren').mockResolvedValue(true);
  // Unter dem Fenster liegt etwas, das auf Klicks hört (eine Karte, ein Tag).
  const darunter = document.createElement('a');
  document.body.append(darunter);
  const getroffen = vi.fn();
  darunter.addEventListener('click', getroffen);
  const klickDesBrowsers = () => darunter.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  try {
    // Abbrechen, Schließen und Kopieren mit Erfolg, je mit einem Tipp des Stifts: Den Klick, den der Browser nach dem Tipp an dieselbe
    // Stelle schickt, bekommt nicht, was unter dem Fenster liegt.
    const faelle: [LeseErgebnis, string][] = [
      [OK, 'Abbrechen'],
      [{ ok: false, grund: 'offline' }, 'Schließen'],
      [OK, 'Kopieren'],
    ];
    for (const [ergebnis, name] of faelle) {
      const { zu, kopiert } = await zeige(ergebnis);
      await act(async () => tippe(knopf(name), 'pen'));
      expect(zu.mock.calls.length + kopiert.mock.calls.length, name).toBe(1);
      klickDesBrowsers();
      expect(getroffen, name).not.toHaveBeenCalled();
      render(null, wurzel);
    }
    // Die Tastatur klickt ohne Zeiger (`detail` 0): Danach schickt der Browser nichts mehr, und der nächste Klick geht durch.
    const { zu } = await zeige(OK);
    await act(async () => knopf('Abbrechen').click());
    expect(zu).toHaveBeenCalled();
    klickDesBrowsers();
    expect(getroffen).toHaveBeenCalledTimes(1);
  } finally {
    darunter.remove();
  }
});

test('a cut-off reading says the selection is too large', async () => {
  await zeige({ ok: false, grund: 'zuGross' });
  expect(wurzel.querySelector('[role="alert"]')!.textContent).toBe('Die Auswahl ist zu groß. Bitte einen kleineren Teil auswählen.');
});

test('a second tap on Kopieren copies once', async () => {
  let fertig!: (ok: boolean) => void;
  const kopieren = vi.spyOn(zwischenablage, 'textKopieren').mockReturnValue(new Promise<boolean>((r) => (fertig = r)));
  const { zu } = await zeige(OK);
  await act(async () => {
    tippe(knopf('Kopieren'), 'mouse');
    tippe(knopf('Kopieren'), 'mouse');
  });
  expect(kopieren).toHaveBeenCalledTimes(1);
  await act(async () => fertig(true));
  expect(zu).not.toHaveBeenCalled();
  // Nach dem Klappen tut ein weiterer Tipp auch nichts.
  await act(async () => tippe(knopf('Kopieren'), 'mouse'));
  expect(kopieren).toHaveBeenCalledTimes(1);
});

test('after a failed copy Kopieren can be tapped again', async () => {
  const kopieren = vi.spyOn(zwischenablage, 'textKopieren').mockResolvedValue(false);
  await zeige(OK);
  await act(async () => tippe(knopf('Kopieren'), 'mouse'));
  await act(async () => tippe(knopf('Kopieren'), 'mouse'));
  expect(kopieren).toHaveBeenCalledTimes(2);
});

test('without a toolbar the text window keeps 69', async () => {
  await zeige(OK);
  expect(wurzel.querySelector<HTMLElement>('.text-fenster')!.style.getPropertyValue('--frag-oben')).toBe('');
});
