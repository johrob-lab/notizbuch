import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';
import { BAU_PAUSE_MS, createSchrift, SCHRIFT_FEHLER, type Schrift } from '../../src/handschrift/schriftStand';
import type { Stroke } from '../../src/ink/types';
import { bogen, strich } from './handschriftStriche';

type Versprechen<T> = { erfuellen(wert: T): Promise<void>; scheitern(): Promise<void> };

// Jeder Aufruf gibt ein Versprechen, das der Test selbst erfüllt.
function handbetrieb<A extends unknown[], T>() {
  const offen: Versprechen<T>[] = [];
  const fn = vi.fn((..._args: A) => {
    let ja!: (wert: T) => void;
    let nein!: (grund: Error) => void;
    const p = new Promise<T>((resolve, reject) => {
      ja = resolve;
      nein = reject;
    });
    offen.push({
      erfuellen: async (wert) => {
        ja(wert);
        await vi.advanceTimersByTimeAsync(0);
      },
      scheitern: async () => {
        nein(new Error('erfunden'));
        await vi.advanceTimersByTimeAsync(0);
      },
    });
    return p;
  });
  const letztes = () => offen[offen.length - 1];
  return { fn, letztes };
}

const inKaestchen0 = bogen('a', 0);
const inKaestchen1 = bogen('b', 1);
const inKaestchen2 = bogen('c', 2);
const marker = strich('m', [[110, 218], [130, 218]], 'textmarker');
const datei = new ArrayBuffer(8);
const leer = { familie: null, anzahl: null, fehler: null };

let bauen: Mock<(striche: readonly Stroke[]) => Promise<ArrayBuffer>>;
let laden: Mock<(familie: string, datei: ArrayBuffer) => Promise<() => void>>;
let bau: () => Versprechen<ArrayBuffer>;
let lade: () => Versprechen<() => void>;
let s: Schrift;

beforeEach(() => {
  vi.useFakeTimers();
  const b = handbetrieb<[readonly Stroke[]], ArrayBuffer>();
  const l = handbetrieb<[string, ArrayBuffer], () => void>();
  bauen = b.fn;
  laden = l.fn;
  bau = b.letztes;
  lade = l.letztes;
  s = createSchrift({ bauen, laden });
});
afterEach(() => vi.useRealTimers());

const warte = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const gebaut = (i: number) => bauen.mock.calls[i][0].map((x) => x.id).sort();

/** Schaltet an, setzt das Blatt und lädt die Schrift. Gibt das Entfernen zurück. */
async function geladen(striche: Stroke[] = [inKaestchen0]) {
  const entfernen = vi.fn();
  s.setzeAn(true);
  s.setzeBlatt(striche);
  await warte(BAU_PAUSE_MS);
  await bau().erfuellen(datei);
  await lade().erfuellen(entfernen);
  return entfernen;
}

test('counts at once and builds 500 ms after the last change', async () => {
  const entfernen = vi.fn();
  expect(s.stand.value).toEqual(leer);
  s.setzeAn(true);
  s.setzeBlatt([inKaestchen0, inKaestchen1]);
  expect(s.stand.value).toEqual({ familie: null, anzahl: 2, fehler: null });
  await warte(499);
  expect(bauen).not.toHaveBeenCalled();
  await warte(1);
  expect(bauen).toHaveBeenCalledTimes(1);
  await bau().erfuellen(datei);
  expect(laden).toHaveBeenCalledWith('Eigene Handschrift 1', datei);
  await lade().erfuellen(entfernen);
  expect(s.stand.value).toEqual({ familie: 'Eigene Handschrift 1', anzahl: 2, fehler: null });
  expect(entfernen).not.toHaveBeenCalled();
});

test('a change in the pause starts the pause over', async () => {
  s.setzeAn(true);
  s.setzeBlatt([inKaestchen0]);
  await warte(300);
  s.setzeBlatt([inKaestchen0, inKaestchen1]);
  await warte(499);
  expect(bauen).not.toHaveBeenCalled();
  await warte(1);
  expect(bauen).toHaveBeenCalledTimes(1);
  expect(gebaut(0)).toEqual(['a', 'b']);
});

test('a change during a build drops its result and builds once more', async () => {
  s.setzeAn(true);
  s.setzeBlatt([inKaestchen0]);
  await warte(500);
  s.setzeBlatt([inKaestchen0, inKaestchen1]);
  await bau().erfuellen(datei);
  expect(laden).not.toHaveBeenCalled();
  await warte(499);
  expect(bauen).toHaveBeenCalledTimes(1);
  await warte(1);
  expect(bauen).toHaveBeenCalledTimes(2);
  expect(gebaut(1)).toEqual(['a', 'b']);
  await bau().erfuellen(datei);
  await lade().erfuellen(vi.fn());
  expect(s.stand.value.familie).toBe('Eigene Handschrift 1');
  await warte(1000);
  expect(bauen).toHaveBeenCalledTimes(2);
});

test('only one build at a time: a slow one is followed at once', async () => {
  s.setzeAn(true);
  s.setzeBlatt([inKaestchen0]);
  await warte(500);
  s.setzeBlatt([inKaestchen1]);
  await warte(2000);
  expect(bauen).toHaveBeenCalledTimes(1);
  await bau().erfuellen(datei);
  expect(bauen).toHaveBeenCalledTimes(2);
  expect(gebaut(1)).toEqual(['b']);
});

test('a change while the font loads removes it again', async () => {
  const entfernen = vi.fn();
  s.setzeAn(true);
  s.setzeBlatt([inKaestchen0]);
  await warte(500);
  await bau().erfuellen(datei);
  s.setzeBlatt([inKaestchen1]);
  await lade().erfuellen(entfernen);
  expect(entfernen).toHaveBeenCalledTimes(1);
  expect(s.stand.value.familie).toBeNull();
});

test('a new font replaces the old one', async () => {
  const alt = await geladen();
  s.setzeBlatt([inKaestchen0, inKaestchen2]);
  await warte(500);
  await bau().erfuellen(datei);
  expect(alt).not.toHaveBeenCalled();
  expect(s.stand.value).toEqual({ familie: 'Eigene Handschrift 1', anzahl: 2, fehler: null });
  await lade().erfuellen(vi.fn());
  expect(alt).toHaveBeenCalledTimes(1);
  expect(s.stand.value.familie).toBe('Eigene Handschrift 2');
});

test('the same strokes again build nothing', async () => {
  await geladen([inKaestchen0, inKaestchen1]);
  s.setzeBlatt([inKaestchen1, inKaestchen0, marker]);
  s.setzeAn(true);
  await warte(1000);
  expect(bauen).toHaveBeenCalledTimes(1);
});

test('switched off: no font, the count stays', async () => {
  const entfernen = await geladen();
  s.setzeAn(false);
  expect(entfernen).toHaveBeenCalledTimes(1);
  expect(s.stand.value).toEqual({ familie: null, anzahl: 1, fehler: null });
  s.setzeBlatt([inKaestchen0, inKaestchen1]);
  expect(s.stand.value.anzahl).toBe(2);
  await warte(1000);
  expect(bauen).toHaveBeenCalledTimes(1);
  s.setzeAn(true);
  await warte(499);
  expect(bauen).toHaveBeenCalledTimes(1);
  await warte(1);
  expect(bauen).toHaveBeenCalledTimes(2);
});

test('an empty sheet has no font', async () => {
  const entfernen = await geladen();
  s.setzeBlatt([marker]);
  expect(entfernen).toHaveBeenCalledTimes(1);
  expect(s.stand.value).toEqual({ familie: null, anzahl: 0, fehler: null });
  await warte(1000);
  expect(bauen).toHaveBeenCalledTimes(1);
});

for (const wo of ['bauen', 'laden'] as const) {
  test(`a failed ${wo} falls back and says so`, async () => {
    // Die Ursache steht in der Konsole, zum Nachsehen am iPad.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const alt = await geladen();
      s.setzeBlatt([inKaestchen1]);
      await warte(500);
      if (wo === 'bauen') await bau().scheitern();
      else {
        await bau().erfuellen(datei);
        await lade().scheitern();
      }
      expect(alt).toHaveBeenCalledTimes(1);
      expect(s.stand.value).toEqual({ familie: null, anzahl: 1, fehler: SCHRIFT_FEHLER });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(`Die eigene Schrift ließ sich nicht ${wo}.`, expect.objectContaining({ message: 'erfunden' }));
      // Kein neuer Versuch mit demselben Blatt.
      await warte(5000);
      expect(bauen).toHaveBeenCalledTimes(2);
      s.setzeBlatt([inKaestchen2]);
      await warte(500);
      await bau().erfuellen(datei);
      await lade().erfuellen(vi.fn());
      expect(s.stand.value.fehler).toBeNull();
      expect(s.stand.value.familie).toMatch(/^Eigene Handschrift \d$/);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
}

test('an unreadable sheet', async () => {
  const entfernen = await geladen();
  s.setzeBlatt('unlesbar');
  expect(entfernen).toHaveBeenCalledTimes(1);
  expect(s.stand.value).toEqual({ familie: null, anzahl: null, fehler: SCHRIFT_FEHLER });
  s.setzeAn(false);
  s.setzeAn(true);
  await warte(1000);
  expect(bauen).toHaveBeenCalledTimes(1);
  expect(s.stand.value.fehler).toBe(SCHRIFT_FEHLER);
});

test('reset removes the font and keeps the switch', async () => {
  const entfernen = await geladen();
  s.zuruecksetzen();
  expect(entfernen).toHaveBeenCalledTimes(1);
  expect(s.stand.value).toEqual(leer);
  // Der Schalter gilt weiter: Ein neues Blatt wird ohne erneutes Anschalten gebaut.
  s.setzeBlatt([inKaestchen0]);
  await warte(500);
  expect(bauen).toHaveBeenCalledTimes(2);
});

test('reset stops a waiting build', async () => {
  s.setzeAn(true);
  s.setzeBlatt([inKaestchen0]);
  s.zuruecksetzen();
  await warte(1000);
  expect(bauen).not.toHaveBeenCalled();
});

test('reset drops the result of a running build, also for the same sheet', async () => {
  s.setzeAn(true);
  s.setzeBlatt([inKaestchen0]);
  await warte(500);
  s.zuruecksetzen();
  s.setzeBlatt([inKaestchen0]);
  await bau().erfuellen(datei);
  expect(laden).not.toHaveBeenCalled();
  expect(s.stand.value.familie).toBeNull();
  await warte(500);
  expect(bauen).toHaveBeenCalledTimes(2);
});
