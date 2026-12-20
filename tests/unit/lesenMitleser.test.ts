import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { KEIN_UMBAU } from '../../src/ink/lasso';
import { serializePage } from '../../src/ink/svg';
import type { Stroke } from '../../src/ink/types';
import { FAILURE_TEXT, type Usage } from '../../src/ki/claude';
import { costCents } from '../../src/ki/cost';
import type { LeseAntwort, leseZeile } from '../../src/lesen/anfrage';
import { sichtbareMarken, type Marke } from '../../src/lesen/marken';
import { ABLEHNUNG_TEXT, LESEN, Mitleser, stiftRuht, type SeitenQuelle } from '../../src/lesen/mitleser';
import { openLeseSpeicher, type GeleseneZeile, type LeseSpeicher } from '../../src/lesen/speicher';
import { WOERTERBUCH_PFAD } from '../../src/lesen/woerterbuch';
import { strichBox, type LeseFeld } from '../../src/lesen/zeilen';
import type { Rect } from '../../src/pages/layouts';

// Der Mitleser mit falscher Engine (Dateien in einer Map), falschem Lesen und falschem Bild. Alles erfunden. Die Datenbank liegt im
// Speicher (fake-indexeddb), pro Test eine frische. Falsch sind nur setTimeout und Date: fake-indexeddb arbeitet mit setImmediate
// weiter, `ruhig` und `bis` geben ihm echte Runden.

const KEY = 'sk-ant-test-0000';
const PFAD = '07 Anhänge/Notizbuch/2026/2026-11-28 Tag.svg';
/** 10:00 Uhr in Wien. */
const START = new Date('2026-11-28T09:00:00Z');
const FELD: LeseFeld = { id: 'notizen', rect: [0, 100, 600, 420], label: 'Notizen', linien: { start: 100, abstand: 42 } };
const USAGE: Usage = { input_tokens: 600, output_tokens: 90, cache_read_input_tokens: 2000 };

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
async function ruhig(runden = 60): Promise<void> {
  for (let i = 0; i < runden; i++) await tick();
}
async function bis(bedingung: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 5000; i++) {
    if (await bedingung()) return;
    await tick();
  }
  throw new Error('Die Bedingung wurde nie erfüllt.');
}

/** Ein Strich in Zeile `zeile` des Feldes, ab `x` 20 Einheiten breit. Er beginnt jetzt, außer `t` sagt anderes. */
function strich(id: string, zeile: number, x = 10, t = Date.now()): Stroke {
  const y = FELD.rect[1] + zeile * 42;
  return {
    id,
    tool: 'kugel',
    color: 'schwarz',
    widthMm: 0.2,
    t,
    w: 1,
    pts: [
      { x, y: y + 10, w: 1 },
      { x: x + 10, y: y + 30, w: 1 },
      { x: x + 20, y: y + 12, w: 1 },
    ],
  };
}

type Aufruf = Parameters<typeof leseZeile>[0];
/** Das falsche Bild enthält die `id`s der Striche seiner Zeile, so sagt jede Anfrage, welche Zeile sie schickt. */
const linie = (a: Aufruf): string => (a.body as any).messages[0].content[1].source.data;
const kontext = (a: Aufruf): string => (a.body as any).messages[0].content[0].text;
/** Liest jedes der `n` Kästchen sicher als „Wort<nr>“. */
const ok = (n: number, zeile = 'Text'): LeseAntwort => ({
  ok: true,
  lesung: { zeile, woerter: Array.from({ length: n }, (_, i) => ({ nr: i + 1, text: `Wort${i + 1}`, sicher: true })), zusammen: [] },
  usage: USAGE,
});

/** Eine falsche Engine ohne `read`: Der Mitleser liest nur mit `peek`, das die Seite dieses Fensters nicht bindet. */
function falscheEngine(dateien: Record<string, string> = {}) {
  const map = new Map(Object.entries(dateien));
  return {
    map,
    async peek(path: string) {
      return map.get(path) ?? null;
    },
    async lookupFresh(path: string) {
      return { text: map.get(path) ?? null, unknown: false };
    },
    async write(path: string, text: string) {
      map.set(path, text);
    },
  };
}

let speicher: LeseSpeicher;
const laufend: Mitleser[] = [];

beforeEach(async () => {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(START);
  speicher = await openLeseSpeicher();
});
afterEach(() => {
  for (const m of laufend.splice(0)) m.stop();
  vi.useRealTimers();
});

/**
 * Ein gestarteter Mitleser. `antwort` gibt die Antwort auf die `nr`-te Anfrage, ohne Angabe liest es jede Zeile. `bilder` sind die
 * Zeilen, deren Bild entstand (ihre Striche).
 */
async function mitleser(
  o: { an?: boolean; engine?: ReturnType<typeof falscheEngine>; antwort?: (a: Aufruf, nr: number) => LeseAntwort | Promise<LeseAntwort> } = {},
) {
  const aufrufe: Aufruf[] = [];
  const bilder: string[] = [];
  const engine = o.engine ?? falscheEngine();
  const antwort = o.antwort ?? ((a: Aufruf) => ok(a.n));
  const m = new Mitleser({
    engine,
    speicher,
    key: KEY,
    model: 'sonnet',
    an: o.an ?? true,
    lesen: async (a) => {
      aufrufe.push(a);
      return antwort(a, aufrufe.length);
    },
    bild: async (zeile) => {
      bilder.push(zeile.striche.join(' '));
      return zeile.striche.join(' ');
    },
  });
  laufend.push(m);
  await m.start();
  return { m, aufrufe, bilder, engine };
}

/**
 * Eine offene Tagesseite, angemeldet beim Mitleser. `schreibe` legt einen Strich auf die Seite und meldet ihn wie `onStrokeDone`.
 * `ruht` sagt, ob der Stift auf ihr ruht (ohne Angabe immer). `gelesen` zählt, wie oft der Mitleser ihre Striche holte.
 */
function seite(m: Mitleser, felder: LeseFeld[] = [FELD], ruht?: () => boolean) {
  const striche: Stroke[] = [];
  let gelesen = 0;
  const quelle: SeitenQuelle = {
    page: () => {
      gelesen++;
      return { kind: 'tag', key: '2026-11-28', meta: {}, strokes: [...striche] };
    },
    felder,
    kontext: () => ({ seite: 'tag', datum: '2026-11-28' }),
  };
  if (ruht) quelle.ruht = ruht;
  const abmelden = m.anmelden(PFAD, quelle);
  return {
    striche,
    abmelden,
    schreibe(s: Stroke) {
      striche.push(s);
      m.strich(PFAD, s);
    },
    get gelesen() {
      return gelesen;
    },
  };
}

/** Der Stift einer Seite für `ruht`: ob ein Strich im Gang ist und wann der letzte endete. */
function stift() {
  const st = { imGang: false, zuletzt: null as number | null };
  return {
    st,
    ruht: () => stiftRuht(st.imGang, st.zuletzt, Date.now()),
    /** Der Stift setzt auf. */
    auf() {
      st.imGang = true;
    },
    /** Der Stift hebt ab, sein Strich ist fertig. */
    ab() {
      st.imGang = false;
      st.zuletzt = Date.now();
    },
  };
}

const wartendIst = async (ids: string[]) => {
  const e = (await speicher.wartend()).get(PFAD);
  return JSON.stringify([...(e?.striche ?? [])].sort()) === JSON.stringify([...ids].sort());
};

test('schickt eine Zeile 4 s nach dem letzten Strich', async () => {
  expect(LESEN).toEqual({ andereZeileMs: 1000, ruheMs: 4000, nochmalMs: 60000, jeStunde: 200, stiftRuhtMs: 500, stiftWarteMs: 250, versuche: 5, ablehnungen: 5 });
  const { m, aufrufe } = await mitleser();
  const s = seite(m);
  s.schreibe(strich('a', 0, 10));
  await vi.advanceTimersByTimeAsync(1000);
  s.schreibe(strich('b', 0, 40));
  await vi.advanceTimersByTimeAsync(3999);
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  await bis(() => aufrufe.length === 1);
  expect(linie(aufrufe[0])).toBe('a b');
  expect(aufrufe[0].key).toBe(KEY);
  expect(aufrufe[0].n).toBe(1); // a und b liegen nah beieinander: ein Wort, ein Kästchen
  await bis(() => m.zeilen(PFAD).value.length === 1);
  expect(m.zeilen(PFAD).value[0]).toMatchObject({ schluessel: 'a b', feld: 'notizen', text: 'Text', striche: ['a', 'b'], woerter: ['a b'], marken: [] });
});

test('schickt die vorige Zeile 1 s nach einem Strich auf einer anderen Zeile', async () => {
  const { m, aufrufe } = await mitleser();
  const s = seite(m);
  s.schreibe(strich('a', 0));
  await vi.advanceTimersByTimeAsync(2000);
  s.schreibe(strich('b', 1));
  await vi.advanceTimersByTimeAsync(999);
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  await bis(() => aufrufe.length === 1);
  expect(linie(aufrufe[0])).toBe('a');
  // Die Zeile mit b geht erst nach 4 s Ruhe.
  await vi.advanceTimersByTimeAsync(2999);
  await ruhig();
  expect(aufrufe).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  await bis(() => aufrufe.length === 2);
  expect(linie(aufrufe[1])).toBe('b');
});

test('schickt beim Abmelden sofort', async () => {
  const { m, aufrufe, engine } = await mitleser();
  const s = seite(m);
  s.schreibe(strich('a', 0));
  s.schreibe(strich('b', 2));
  s.abmelden();
  // Was danach auf der Seite landet, gehört nicht mehr dazu.
  s.striche.push(strich('c', 0, 40));
  await bis(() => aufrufe.length === 2);
  expect(aufrufe.map(linie)).toEqual(['a', 'b']);
  expect(engine.map.has(PFAD)).toBe(false); // die Engine hat die Seite noch gar nicht
  // Die Zeitgeber der Seite sind weg, und nach dem Abmelden zählt kein Strich mehr.
  m.strich(PFAD, strich('d', 4));
  await vi.advanceTimersByTimeAsync(10_000);
  await ruhig();
  expect(aufrufe).toHaveLength(2);
  await bis(() => wartendIst([]));
});

test('schickt dieselben Striche nie zweimal', async () => {
  let freigeben!: () => void;
  const haengt = new Promise<void>((resolve) => (freigeben = resolve));
  const { m, aufrufe } = await mitleser({
    antwort: async (a) => {
      await haengt;
      return ok(a.n);
    },
  });
  const s = seite(m);
  const a = strich('a', 0);
  s.schreibe(a);
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 1);
  // Während die Antwort aussteht, wird derselbe Strich noch einmal gemeldet und fällig.
  m.strich(PFAD, a);
  await vi.advanceTimersByTimeAsync(4000);
  await ruhig();
  expect(aufrufe).toHaveLength(1);
  freigeben();
  await bis(async () => (await speicher.seite(PFAD)).zeilen.length === 1);
  // Und nach der Antwort noch einmal.
  m.strich(PFAD, a);
  await vi.advanceTimersByTimeAsync(4000);
  await ruhig();
  expect(aufrufe).toHaveLength(1);
  // Ein Neustart mit demselben Strich als vorgemerkt (die App ging zwischen Speichern und Aufräumen zu): Die Zeile ist gelesen.
  m.stop();
  await bis(() => wartendIst([]));
  await speicher.setzeWartend(PFAD, { striche: ['a'], felder: [FELD], kontext: { seite: 'tag', datum: '2026-11-28' } });
  const engine = falscheEngine({ [PFAD]: serializePage({ kind: 'tag', key: '2026-11-28', meta: {}, strokes: [a] }, [], '') });
  const zweite = await mitleser({ engine });
  await bis(() => wartendIst([]));
  await ruhig();
  expect(zweite.aufrufe).toHaveLength(0);
});

test('aus schickt nichts, nach dem Einschalten nichts von früher', async () => {
  const { m, aufrufe } = await mitleser();
  const s = seite(m);
  s.schreibe(strich('a', 0));
  await vi.advanceTimersByTimeAsync(500);
  m.setzeAn(false);
  expect(m.zustand.value).toEqual({ an: false, pause: null });
  await vi.advanceTimersByTimeAsync(500);
  s.schreibe(strich('b', 1)); // bei „Prüfen“ aus geschrieben
  await vi.advanceTimersByTimeAsync(10_000);
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  await bis(async () => (await speicher.wartend()).size === 0);
  m.setzeAn(true);
  expect(m.zustand.value.an).toBe(true);
  await vi.advanceTimersByTimeAsync(10_000);
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  // Neu Geschriebenes geht, die Zeile mit dem Strich von vorhin (b) nicht.
  s.schreibe(strich('c', 2));
  s.schreibe(strich('d', 1, 40));
  await vi.advanceTimersByTimeAsync(5000);
  await bis(() => aufrufe.length === 1);
  await ruhig();
  expect(aufrufe.map(linie)).toEqual(['c']);
});

test('ein Mitleser mit „Prüfen“ aus schickt nichts und vergisst Vorgemerktes', async () => {
  await speicher.setzeWartend(PFAD, { striche: ['a'], felder: [FELD], kontext: { seite: 'tag', datum: '2026-11-28' } });
  const engine = falscheEngine({ [PFAD]: serializePage({ kind: 'tag', key: '2026-11-28', meta: {}, strokes: [strich('a', 0)] }, [], '') });
  const { m, aufrufe } = await mitleser({ an: false, engine });
  const s = seite(m);
  s.schreibe(strich('b', 1));
  await vi.advanceTimersByTimeAsync(10_000);
  await bis(async () => (await speicher.wartend()).size === 0);
  await ruhig();
  expect(aufrufe).toHaveLength(0);
});

test('eine Zeile mit einem Strich von vorher geht nicht', async () => {
  const { m, aufrufe } = await mitleser();
  const s = seite(m);
  s.striche.push(strich('alt', 0, 10, START.getTime() - 60_000)); // aus der Datei, vor dem Einschalten geschrieben
  s.schreibe(strich('neu', 0, 40));
  await vi.advanceTimersByTimeAsync(5000);
  await bis(() => wartendIst([]));
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  expect(m.zeilen(PFAD).value).toEqual([]);
  expect((await speicher.seite(PFAD)).zeilen).toEqual([]);
});

test('ein Stück aus dem Teil-Radieren bleibt freigegeben', async () => {
  const { m, aufrufe } = await mitleser();
  const s = seite(m);
  const original = strich('a', 0, 10);
  s.schreibe(original);
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 1);
  // Teil-Radieren: Ein Stück mit neuer id und dem Beginn des Originals ersetzt es. Gemeldet wird es nicht.
  s.striche.splice(0, 1, { ...original, id: 'a-stueck', pts: original.pts.slice(0, 2) });
  await vi.advanceTimersByTimeAsync(10_000);
  s.schreibe(strich('b', 0, 60));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 2);
  expect(linie(aufrufe[1])).toBe('a-stueck b');
});

test('Zeiträume bleiben nach Neustart', async () => {
  const erste = await mitleser();
  const a = strich('a', 0, 10);
  seite(erste.m).schreibe(a);
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => erste.aufrufe.length === 1);
  await bis(() => wartendIst([]));
  erste.m.stop();
  // Zwischen den Zeiträumen (App zu oder „Prüfen“ aus) entsteht ein Strich in Zeile 1.
  await vi.advanceTimersByTimeAsync(600_000);
  const dazwischen = strich('c', 1, 10);
  await vi.advanceTimersByTimeAsync(600_000);
  const zweite = await mitleser();
  const s = seite(zweite.m);
  s.striche.push(a, dazwischen);
  s.schreibe(strich('b', 0, 40)); // zusammen mit a aus dem alten Zeitraum: geht
  s.schreibe(strich('d', 1, 40)); // zusammen mit c von dazwischen: geht nicht
  await vi.advanceTimersByTimeAsync(5000);
  await bis(() => zweite.aufrufe.length === 1);
  await bis(() => wartendIst([]));
  await ruhig();
  expect(zweite.aufrufe.map(linie)).toEqual(['a b']);
});

test('ohne Netz vorgemerkt und nach Neustart geschickt', async () => {
  const erste = await mitleser({ antwort: () => ({ ok: false, grund: 'offline', usage: null }) });
  const a = strich('a', 0);
  seite(erste.m).schreibe(a);
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => erste.aufrufe.length === 1);
  // Ohne Netz ist das keine Pause, die Zeile bleibt vorgemerkt.
  expect(erste.m.zustand.value.pause).toBeNull();
  await bis(() => wartendIst(['a']));
  erste.m.stop();
  // Neustart: Die Seite ist nicht offen, die Engine hat sie.
  const engine = falscheEngine({ [PFAD]: serializePage({ kind: 'tag', key: '2026-11-28', meta: {}, strokes: [a] }, [], '') });
  const zweite = await mitleser({ engine });
  zweite.m.online();
  await bis(() => zweite.aufrufe.length === 1);
  await bis(async () => (await speicher.seite(PFAD)).zeilen.length === 1);
  await bis(() => wartendIst([]));
  await ruhig();
  expect(zweite.aufrufe).toHaveLength(1);
  expect(linie(zweite.aufrufe[0])).toBe('a');
  // Felder und Angaben zur Seite kommen aus dem Speicher.
  expect(kontext(zweite.aufrufe[0])).toContain('Seite: Tagesseite');
  expect(kontext(zweite.aufrufe[0])).toContain('Feld: Notizen');
});

test('Überlastung: nach 60 s noch einmal', async () => {
  const { m, aufrufe } = await mitleser({ antwort: (a, nr) => (nr === 1 ? { ok: false, grund: 'unavailable', usage: null } : ok(a.n)) });
  seite(m).schreibe(strich('a', 0));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 1);
  m.online(); // am Netz liegt es nicht: Die Minute gilt trotzdem
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs - 1);
  await ruhig();
  expect(aufrufe).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  await bis(() => aufrufe.length === 2);
  expect(linie(aufrufe[1])).toBe('a');
  await bis(() => m.zeilen(PFAD).value.length === 1);
  expect(m.zustand.value.pause).toBeNull();
  // Gezählt wird nur die Antwort, nicht der Fehlversuch.
  await bis(() => wartendIst([]));
  await ruhig();
  expect(await speicher.zaehler('2026-11')).toEqual({ zeilen: 1, cents: costCents('sonnet', USAGE) });
});

test('nach einer Störung kommt die Zeile ans Ende der Schlange', async () => {
  const { m, aufrufe } = await mitleser({ antwort: (a, nr) => (nr === 1 ? { ok: false, grund: 'unavailable', usage: null } : ok(a.n)) });
  const s = seite(m);
  s.schreibe(strich('a', 0));
  s.schreibe(strich('b', 2));
  s.abmelden(); // beide Zeilen sind sofort fällig, a zuerst
  await bis(() => aufrufe.length === 1);
  expect(linie(aufrufe[0])).toBe('a');
  // Nach der Minute geht zuerst b, dann a noch einmal.
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs);
  await bis(() => aufrufe.length === 3);
  expect(aufrufe.map(linie)).toEqual(['a', 'b', 'a']);
  await bis(() => m.zeilen(PFAD).value.length === 2);
});

test('nach fünf Störungen derselben Zeile bleibt sie ungeprüft und kommt nicht wieder', async () => {
  const gestoert: LeseAntwort = { ok: false, grund: 'unavailable', usage: null };
  const { m, aufrufe } = await mitleser({ antwort: (a) => (linie(a) === 'a' ? gestoert : ok(a.n)) });
  const s = seite(m);
  s.schreibe(strich('a', 0));
  s.abmelden();
  for (let i = 1; i <= 5; i++) {
    await bis(() => aufrufe.length === i);
    await vi.advanceTimersByTimeAsync(LESEN.nochmalMs);
  }
  // Abgelegt wie eine Antwort in falscher Form: ohne Text und Marken, nicht mehr vorgemerkt. Gezählt wird sie nicht, gelesen ist sie nicht.
  await bis(() => m.zeilen(PFAD).value.length === 1);
  expect(m.zeilen(PFAD).value[0]).toMatchObject({ schluessel: 'a', text: '', woerter: ['a'], marken: [] });
  await bis(() => wartendIst([]));
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs * 10);
  await ruhig();
  expect(aufrufe.map(linie)).toEqual(['a', 'a', 'a', 'a', 'a']);
  expect(await speicher.zaehler('2026-11')).toEqual({ zeilen: 0, cents: 0 });
  // Eine neue Zeile geht wie sonst.
  const neu = seite(m);
  neu.schreibe(strich('b', 2));
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 6);
  expect(linie(aufrufe[5])).toBe('b');
});

test('Versuche ohne Netz zählen nicht zu den fünf Störungen', async () => {
  // Abwechselnd gestört und ohne Netz: vier Störungen, drei ohne Netz, dann die Lesung.
  const { m, aufrufe } = await mitleser({
    antwort: (a, nr) => (nr === 8 ? ok(a.n, 'Gelesen') : { ok: false, grund: nr % 2 ? 'unavailable' : 'offline', usage: null }),
  });
  const s = seite(m);
  s.schreibe(strich('a', 0));
  s.abmelden();
  for (let i = 1; i <= 7; i++) {
    await bis(() => aufrufe.length === i);
    await vi.advanceTimersByTimeAsync(LESEN.nochmalMs);
  }
  await bis(() => aufrufe.length === 8);
  await bis(() => m.zeilen(PFAD).value.length === 1);
  expect(m.zeilen(PFAD).value[0].text).toBe('Gelesen');
});

test('ohne Netz: noch einmal nach 60 s oder mit online(), was zuerst kommt, ohne Schleife', async () => {
  const { m, aufrufe } = await mitleser({ antwort: (a, nr) => (nr <= 2 ? { ok: false, grund: 'offline', usage: null } : ok(a.n)) });
  seite(m).schreibe(strich('a', 0));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 1);
  // Kein online() (Safari bricht im Hintergrund ab, ohne dass später online kommt): Nach 60 s geht der zweite Versuch.
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs - 1);
  await ruhig();
  expect(aufrufe).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  await bis(() => aufrufe.length === 2);
  // Auch der zweite ohne Netz: wieder 60 s, keine Schleife.
  await ruhig();
  expect(aufrufe).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs - 1);
  await ruhig();
  expect(aufrufe).toHaveLength(2);
  // online() wartet nicht auf den Rest der Minute.
  m.online();
  await bis(() => aufrufe.length === 3);
  await bis(() => m.zeilen(PFAD).value.length === 1);
  expect(aufrufe.map(linie)).toEqual(['a', 'a', 'a']);
  expect(m.zustand.value.pause).toBeNull();
});

test('Schlüssel falsch: Pause mit Text, kein zweiter Versuch', async () => {
  const { m, aufrufe } = await mitleser({ antwort: () => ({ ok: false, grund: 'key', usage: null }) });
  const s = seite(m);
  s.schreibe(strich('a', 0));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => m.zustand.value.pause !== null);
  expect(m.zustand.value).toEqual({ an: true, pause: { grund: 'key', text: FAILURE_TEXT.key } });
  s.schreibe(strich('b', 1));
  await vi.advanceTimersByTimeAsync(3_600_000);
  m.online();
  await ruhig();
  expect(aufrufe).toHaveLength(1);
  // Vorgemerkt bleibt alles, ein neuer Mitleser (mit neuem Schlüssel) schickt es.
  await bis(() => wartendIst(['a', 'b']));
});

test('höchstens 200 in der Stunde', async () => {
  // Ein Kästchen ohne Linien mit 201 Zeilen übereinander, alle auf einmal fällig.
  const kasten: LeseFeld = { id: 'kasten', rect: [0, 0, 600, 4100], label: 'Kasten', linien: null };
  const kastenStrich = (id: string, i: number): Stroke => ({
    ...strich(id, 0),
    pts: [
      { x: 10, y: 20 * i + 2, w: 1 },
      { x: 20, y: 20 * i + 12, w: 1 },
      { x: 30, y: 20 * i + 3, w: 1 },
    ],
  });
  const { m, aufrufe } = await mitleser();
  const s = seite(m, [kasten]);
  for (let i = 0; i <= LESEN.jeStunde; i++) s.schreibe(kastenStrich(`s${i}`, i));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => m.zustand.value.pause !== null);
  expect(aufrufe).toHaveLength(200);
  expect(m.zustand.value.pause).toEqual({ grund: 'stunde', text: 'Mehr als 200 Zeilen in dieser Stunde, weiter um 11:00' });
  // Die 201. Zeile wartet bis zur vollen Stunde (11:00 in Wien) und geht dann von selbst.
  await vi.advanceTimersByTimeAsync(new Date('2026-11-28T10:00:00Z').getTime() - Date.now() - 1);
  await ruhig();
  expect(aufrufe).toHaveLength(200);
  await vi.advanceTimersByTimeAsync(1);
  await bis(() => aufrufe.length === 201);
  expect(linie(aufrufe[200])).toBe('s200');
  expect(m.zustand.value.pause).toBeNull();
});

test('Versuche ohne Netz zählen nicht zur Grenze je Stunde', async () => {
  const kasten: LeseFeld = { id: 'kasten', rect: [0, 0, 600, 4100], label: 'Kasten', linien: null };
  const kastenStrich = (id: string, i: number): Stroke => ({
    ...strich(id, 0),
    pts: [
      { x: 10, y: 20 * i + 2, w: 1 },
      { x: 20, y: 20 * i + 12, w: 1 },
      { x: 30, y: 20 * i + 3, w: 1 },
    ],
  });
  let mm!: Mitleser;
  const { m, aufrufe } = await mitleser({
    antwort: (a, nr) => {
      if (nr <= 3) {
        setImmediate(() => mm.online());
        return { ok: false, grund: 'offline', usage: null };
      }
      return ok(a.n);
    },
  });
  mm = m;
  const s = seite(m, [kasten]);
  for (let i = 0; i <= LESEN.jeStunde; i++) s.schreibe(kastenStrich(`s${i}`, i));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => m.zustand.value.pause !== null);
  expect(aufrufe).toHaveLength(203);
  expect(m.zustand.value.pause?.grund).toBe('stunde');
});

test('nach 5 Ablehnungen in Folge pausiert das Prüfen, eine Lesung dazwischen setzt die Zählung zurück', async () => {
  const form = (): LeseAntwort => ({ ok: false, grund: 'form', usage: USAGE });
  const { m, aufrufe } = await mitleser({ antwort: (a, nr) => (nr === 5 ? ok(a.n) : form()) });
  const s = seite(m);
  for (let i = 0; i < 11; i++) s.schreibe(strich(`z${i}`, i));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => m.zustand.value.pause !== null);
  await ruhig();
  expect(aufrufe).toHaveLength(10);
  expect(m.zustand.value.pause).toEqual({ grund: 'ablehnung', text: ABLEHNUNG_TEXT });
  m.setzeAn(false);
  m.setzeAn(true);
  expect(m.zustand.value.pause).toBeNull();
});

test('eine ganz radierte Zeile geht nicht mehr als Zeile darüber mit und fällt aus dem Speicher', async () => {
  const { m, aufrufe } = await mitleser({ antwort: (a, nr) => ok(a.n, nr === 1 ? 'Erste' : 'Zweite') });
  const s = seite(m);
  s.schreibe(strich('e', 0));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 1);
  await bis(() => m.zeilen(PFAD).value.length === 1);
  s.striche.splice(0, 1); // radiert
  s.schreibe(strich('f', 1));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 2);
  expect(kontext(aufrufe[1])).not.toContain('Erste');
  expect(m.zeilen(PFAD).value.some((z) => z.text === 'Erste')).toBe(false);
});

test('ein Stand, der keinen der fälligen Striche kennt, räumt keine Lesung weg', async () => {
  const { m, aufrufe } = await mitleser({ antwort: (a) => ok(a.n, 'Erste') });
  const s = seite(m);
  s.schreibe(strich('e', 0));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 1);
  await bis(async () => (await speicher.seite(PFAD)).zeilen.length === 1);
  s.schreibe(strich('f', 1));
  s.abmelden(); // die Zeile mit f ist sofort fällig
  // Die Seite meldet sich gleich wieder an, einen Moment lang noch mit der Fläche der vorigen Seite (kurz nach einem Seitenwechsel):
  // Die kennt keinen Strich dieser Seite.
  let geholt = 0;
  m.anmelden(PFAD, {
    page: () => {
      geholt++;
      return { kind: 'tag', key: '2026-11-27', meta: {}, strokes: [strich('vorige', 0)] };
    },
    felder: [FELD],
    kontext: () => ({ seite: 'tag', datum: '2026-11-28' }),
  });
  await bis(() => geholt > 0);
  await ruhig();
  expect(aufrufe).toHaveLength(1); // aus diesem Stand geht keine Anfrage
  expect(m.zeilen(PFAD).value.map((z) => z.text)).toEqual(['Erste']);
  expect((await speicher.seite(PFAD)).zeilen.map((z) => z.text)).toEqual(['Erste']);
});

test('eine Anfrage zur selben Zeit', async () => {
  let freigeben!: () => void;
  const ersteHaengt = new Promise<void>((resolve) => (freigeben = resolve));
  const { m, aufrufe } = await mitleser({
    antwort: async (a, nr) => {
      if (nr === 1) await ersteHaengt;
      return ok(a.n);
    },
  });
  const s = seite(m);
  s.schreibe(strich('a', 0));
  s.schreibe(strich('b', 2));
  s.abmelden(); // beide Zeilen sind sofort fällig
  await bis(() => aufrufe.length === 1);
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs);
  await ruhig();
  expect(aufrufe).toHaveLength(1);
  freigeben();
  await bis(() => aufrufe.length === 2);
  expect(aufrufe.map(linie)).toEqual(['a', 'b']);
});

test('der Stift ruht ohne Strich im Gang, wenn der letzte mindestens 500 ms her ist', () => {
  expect(stiftRuht(false, null, 0)).toBe(true);
  expect(stiftRuht(true, null, 0)).toBe(false);
  expect(stiftRuht(false, 1000, 1499)).toBe(false);
  expect(stiftRuht(false, 1000, 1500)).toBe(true);
  expect(stiftRuht(true, 1000, 9000)).toBe(false);
});

test('Zeilen entstehen erst, wenn der Stift auf der Seite ruht', async () => {
  const { m, aufrufe, bilder } = await mitleser();
  const p = stift();
  const s = seite(m, [FELD], p.ruht);
  s.schreibe(strich('a', 0));
  p.ab();
  // Der Stift setzt in der nächsten Zeile auf und schreibt lange: Die Zeile mit a wird fällig, aber aus ihren Strichen wird nichts.
  await vi.advanceTimersByTimeAsync(2000);
  p.auf();
  await vi.advanceTimersByTimeAsync(10_000);
  await ruhig();
  expect(s.gelesen).toBe(0);
  expect(bilder).toEqual([]);
  expect(aufrufe).toHaveLength(0);
  // Er hebt ab: Erst wenn er 500 ms ruht (und höchstens 250 ms danach), entstehen Zeile, Bild und Anfrage.
  s.schreibe(strich('b', 1));
  p.ab();
  await vi.advanceTimersByTimeAsync(LESEN.stiftRuhtMs - 1);
  await ruhig();
  expect(s.gelesen).toBe(0);
  expect(aufrufe).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(LESEN.stiftWarteMs);
  await bis(() => aufrufe.length === 1);
  expect(linie(aufrufe[0])).toBe('a');
  expect(bilder).toEqual(['a']);
  // Die Zeile mit b geht wie sonst 4 s nach ihrem Strich.
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 2);
  expect(linie(aufrufe[1])).toBe('b');
});

test('das Bild der nächsten Zeile entsteht erst, wenn der Stift ruht', async () => {
  let freigeben!: () => void;
  const ersteHaengt = new Promise<void>((resolve) => (freigeben = resolve));
  const { m, aufrufe, bilder } = await mitleser({
    antwort: async (a, nr) => {
      if (nr === 1) await ersteHaengt;
      return ok(a.n);
    },
  });
  const p = stift();
  const s = seite(m, [FELD], p.ruht);
  s.schreibe(strich('a', 0));
  s.schreibe(strich('b', 2));
  p.ab();
  // a geht 1 s nach b, b 4 s nach sich selbst: Beide Zeilen sind gebaut, während die erste Antwort aussteht.
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 1);
  await ruhig();
  expect(bilder).toEqual(['a']);
  // Der Stift setzt auf, dann kommt die erste Antwort: Das Bild von b wartet, bis der Stift wieder ruht.
  p.auf();
  freigeben();
  await bis(() => m.zeilen(PFAD).value.length >= 1);
  await vi.advanceTimersByTimeAsync(5000);
  await ruhig();
  expect(bilder).toEqual(['a']);
  expect(aufrufe).toHaveLength(1);
  p.ab();
  await vi.advanceTimersByTimeAsync(LESEN.stiftRuhtMs + LESEN.stiftWarteMs);
  await bis(() => aufrufe.length === 2);
  expect(bilder).toEqual(['a', 'b']);
  expect(linie(aufrufe[1])).toBe('b');
});

test('ruht der Stift auf einer angemeldeten Seite nicht, warten auch die Zeilen einer anderen', async () => {
  const { m, aufrufe } = await mitleser();
  const p = stift();
  // Auf einer anderen Seite schreibt der Stift gerade.
  const andere = '07 Anhänge/Notizbuch/2026/2026-11-29 Tag.svg';
  m.anmelden(andere, {
    page: () => ({ kind: 'tag', key: '2026-11-29', meta: {}, strokes: [] }),
    felder: [FELD],
    kontext: () => ({ seite: 'tag', datum: '2026-11-29' }),
    ruht: p.ruht,
  });
  p.auf();
  const s = seite(m);
  s.schreibe(strich('a', 0));
  s.abmelden(); // ihre Zeile ist sofort fällig
  await vi.advanceTimersByTimeAsync(5000);
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  p.ab();
  await vi.advanceTimersByTimeAsync(LESEN.stiftRuhtMs + LESEN.stiftWarteMs);
  await bis(() => aufrufe.length === 1);
  expect(linie(aufrufe[0])).toBe('a');
});

test('Antwort in falscher Form gibt keine Marken und kommt nicht wieder', async () => {
  const { m, aufrufe } = await mitleser({ antwort: () => ({ ok: false, grund: 'form', usage: USAGE }) });
  const a = strich('a', 0, 10);
  const s = seite(m);
  s.schreibe(a);
  s.schreibe(strich('b', 0, 60));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => m.zeilen(PFAD).value.length === 1);
  // Ohne Lesung: kein Text, keine Marken, die Wörter so, wie die App sie schneidet.
  expect(m.zeilen(PFAD).value[0]).toEqual({ schluessel: 'a b', feld: 'notizen', box: expect.any(Array), text: '', striche: ['a', 'b'], woerter: ['a', 'b'], marken: [] });
  m.strich(PFAD, a);
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs * 2);
  await ruhig();
  expect(aufrufe).toHaveLength(1);
  expect(m.zustand.value.pause).toBeNull();
  await bis(async () => (await speicher.zaehler('2026-11')).zeilen === 1);
});

test('neue Lesung einer geänderten Zeile ersetzt die alte', async () => {
  const { m, aufrufe } = await mitleser({
    antwort: (a, nr) => ({
      ok: true,
      lesung: { zeile: `Lesung ${nr}`, woerter: [{ nr: 1, text: 'Mustr', sicher: false }], zusammen: [] },
      usage: USAGE,
    }),
  });
  const s = seite(m);
  s.schreibe(strich('a', 0, 10));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => m.zeilen(PFAD).value.length === 1);
  expect(m.zeilen(PFAD).value[0].marken).toEqual([{ striche: ['a'], box: expect.any(Array), text: 'Mustr', art: 'unsicher' }]);
  s.schreibe(strich('c', 3));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 2);
  // Ein Strich kommt ins Wort: Die Zeile wird neu gelesen, die alte Lesung fällt weg, die andere Zeile bleibt.
  s.schreibe(strich('b', 0, 40));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 3);
  await bis(() => m.zeilen(PFAD).value.some((z) => z.schluessel === 'a b'));
  expect(m.zeilen(PFAD).value.map((z) => [z.schluessel, z.text])).toEqual([
    ['c', 'Lesung 2'],
    ['a b', 'Lesung 3'],
  ]);
  await bis(async () => (await speicher.seite(PFAD)).zeilen.length === 2 && (await speicher.seite(PFAD)).zeilen[1].schluessel === 'a b');
});

test('Zeilen darüber gehen als Text mit', async () => {
  const ziele: LeseFeld = { id: 'ziele', rect: [700, 100, 400, 420], label: 'Ziele', linien: { start: 100, abstand: 42 } };
  const { m, aufrufe } = await mitleser({ antwort: (a) => ok(a.n, `Text ${linie(a)}`) });
  const s = seite(m, [FELD, ziele]);
  // Zeile 2 zuerst: Gelesen wird in der Reihenfolge des Schreibens, mit geht der Text von oben nach unten.
  for (const zeile of [2, 0, 1, 3, 6]) s.schreibe(strich(`z${zeile}`, zeile));
  s.schreibe(strich('y3', 3, 710)); // im anderen Feld, auf der Höhe von z3
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 6);
  await bis(() => m.zeilen(PFAD).value.length === 6);
  expect(aufrufe.map(linie)).toEqual(['z2', 'z0', 'z1', 'z3', 'z6', 'y3']);
  expect(kontext(aufrufe[1])).not.toContain('Zeilen darüber');
  expect(kontext(aufrufe[2])).toContain('Zeilen darüber im selben Feld:\n„Text z0“\n');
  expect(kontext(aufrufe[5])).not.toContain('Zeilen darüber');
  s.schreibe(strich('z4', 4));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 7);
  // Höchstens drei, von oben nach unten, nur aus demselben Feld und nur von oben.
  const text = kontext(aufrufe[6]);
  expect(text).toContain('Feld: Notizen\nZeilen darüber im selben Feld:\n„Text z1“\n„Text z2“\n„Text z3“\n');
  expect(text).not.toContain('Text z0');
  expect(text).not.toContain('Text z6');
  expect(text).not.toContain('Text y3');
});

test('zählt Zeilen und Kosten je Monat', async () => {
  // 30.11. 23:30 UTC ist in Wien schon der 1. Dezember.
  vi.setSystemTime(new Date('2026-11-30T23:30:00Z'));
  const zweite: Usage = { input_tokens: 300, output_tokens: 40, cache_creation_input_tokens: 1500 };
  const { m, aufrufe } = await mitleser({
    antwort: (a, nr) => (nr === 1 ? ok(a.n) : { ok: false, grund: 'form', usage: zweite }),
  });
  const s = seite(m);
  s.schreibe(strich('a', 0));
  s.schreibe(strich('b', 1));
  s.abmelden();
  await bis(() => aufrufe.length === 2);
  await bis(async () => (await speicher.zaehler('2026-12')).zeilen === 2);
  expect(await speicher.zaehler('2026-12')).toEqual({ zeilen: 2, cents: costCents('sonnet', USAGE) + costCents('sonnet', zweite) });
  expect(await speicher.zaehler('2026-11')).toEqual({ zeilen: 0, cents: 0 });
});

test('Ignorieren bleibt nach Neustart', async () => {
  const erste = await mitleser({
    antwort: () => ({
      ok: true,
      lesung: { zeile: 'Begehunng', woerter: [{ nr: 1, text: 'Begehunng', sicher: true, fehler: { vorschlag: 'Begehung', art: 'Rechtschreibung' } }], zusammen: [] },
      usage: USAGE,
    }),
  });
  seite(erste.m).schreibe(strich('a', 0));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => erste.m.zeilen(PFAD).value.length === 1);
  const marke = erste.m.zeilen(PFAD).value[0].marken[0];
  expect(marke).toMatchObject({ art: 'fehler', text: 'Begehunng', vorschlag: 'Begehung', fehlerArt: 'Rechtschreibung' });
  const vorher = erste.m.ignoriert(PFAD); // die offene Seite hat das Signal schon
  await erste.m.ignorieren(PFAD, marke);
  expect(vorher.value).toEqual(new Set(['a']));
  erste.m.stop();
  const zweite = await mitleser();
  const ignoriert = zweite.m.ignoriert(PFAD);
  expect(ignoriert.value.size).toBe(0); // beginnt leer und füllt sich aus dem Speicher
  await bis(() => ignoriert.value.has('a'));
  expect(zweite.m.ignoriert(PFAD)).toBe(ignoriert);
  const zeilen = zweite.m.zeilen(PFAD);
  await bis(() => zeilen.value.length === 1);
  expect(zweite.m.zeilen(PFAD)).toBe(zeilen);
  expect(zeilen.value[0].marken).toEqual([marke]);
});

test('eine wartende Zeile, die sich ändert, geht nur in der neuen Fassung', async () => {
  const { m, aufrufe } = await mitleser({ antwort: (a, nr) => (nr === 1 ? { ok: false, grund: 'offline', usage: null } : ok(a.n)) });
  const s = seite(m);
  s.schreibe(strich('a', 0, 10));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 1); // ohne Netz: Die Zeile wartet vorn in der Schlange.
  s.schreibe(strich('b', 0, 40));
  await vi.advanceTimersByTimeAsync(4000);
  await ruhig();
  m.online();
  await bis(() => m.zeilen(PFAD).value.length === 1);
  await ruhig();
  expect(aufrufe.map(linie)).toEqual(['a', 'a b']);
});

test('eine laufende Anfrage darf nach dem Ausschalten fertig werden', async () => {
  const antworten: ((a: LeseAntwort) => void)[] = [];
  const { m, aufrufe } = await mitleser({ antwort: () => new Promise((resolve) => antworten.push(resolve)) });
  const s = seite(m);
  s.schreibe(strich('a', 0));
  s.schreibe(strich('b', 2));
  await vi.advanceTimersByTimeAsync(1000);
  await bis(() => aufrufe.length === 1); // a ist unterwegs, b wartet noch
  m.setzeAn(false);
  antworten[0](ok(1));
  // Die Lesung zählt wie jede andere, b ist vergessen.
  await bis(() => m.zeilen(PFAD).value.length === 1);
  await bis(async () => (await speicher.zaehler('2026-11')).zeilen === 1);
  await bis(() => wartendIst([]));
  // Kommt nach dem Ausschalten „ohne Netz“ zurück, ist auch diese Zeile vergessen.
  m.setzeAn(true);
  s.schreibe(strich('c', 4));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 2);
  m.setzeAn(false);
  antworten[1]({ ok: false, grund: 'offline', usage: null });
  await ruhig();
  m.setzeAn(true);
  m.online();
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs);
  await ruhig();
  expect(aufrufe.map(linie)).toEqual(['a', 'c']);
  expect(await wartendIst([])).toBe(true);
});

test('„Ins Wörterbuch“, während das Wörterbuch für eine Anfrage gelesen wird: Das Wort bleibt in der Liste', async () => {
  const engine = falscheEngine({ [WOERTERBUCH_PFAD]: '- Musterweg\n' });
  const { m, aufrufe } = await mitleser({ engine });
  // Ab jetzt hängt das Lesen des Wörterbuchs mit dem alten Text, bis der Test es freigibt.
  let freigeben!: () => void;
  const haengt = new Promise<void>((resolve) => (freigeben = resolve));
  const lesen = engine.peek;
  engine.peek = async (path: string) => {
    const text = await lesen(path);
    if (path === WOERTERBUCH_PFAD) await haengt;
    return text;
  };
  seite(m).schreibe(strich('a', 0));
  await vi.advanceTimersByTimeAsync(4000);
  await ruhig();
  const marke: Marke = { striche: ['x'], box: [0, 0, 10, 10], text: 'Talblick', art: 'unsicher' };
  const fertig = m.insWoerterbuch(marke);
  freigeben();
  await fertig;
  await bis(() => aufrufe.length === 1);
  expect(m.woerterbuch.value).toEqual(['Musterweg', 'Talblick']);
  expect((aufrufe[0].body as any).system[1].text).toContain('- Talblick');
  expect(engine.map.get(WOERTERBUCH_PFAD)).toBe('- Musterweg\n- Talblick\n');
});

test('eine Anfrage während „Ins Wörterbuch“ liest das Wörterbuch erst nach dem Schreiben', async () => {
  const engine = falscheEngine({ [WOERTERBUCH_PFAD]: '- Musterweg\n' });
  const { m, aufrufe } = await mitleser({ engine });
  // Das Schreiben hängt vor dem Nachsehen bei GitHub, bis der Test es freigibt.
  let freigeben!: () => void;
  const haengt = new Promise<void>((resolve) => (freigeben = resolve));
  const nachsehen = engine.lookupFresh;
  engine.lookupFresh = async (path: string) => {
    await haengt;
    return nachsehen(path);
  };
  const fertig = m.insWoerterbuch({ striche: ['x'], box: [0, 0, 10, 10], text: 'Talblick', art: 'unsicher' });
  seite(m).schreibe(strich('a', 0));
  await vi.advanceTimersByTimeAsync(4000);
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  expect(m.woerterbuch.value).toEqual(['Musterweg', 'Talblick']);
  freigeben();
  await fertig;
  await bis(() => aufrufe.length === 1);
  expect((aufrufe[0].body as any).system[1].text).toContain('- Talblick');
  expect(m.woerterbuch.value).toEqual(['Musterweg', 'Talblick']);
});

test('stop bricht die laufende Anfrage ab und verwirft ihre Antwort', async () => {
  const { m, aufrufe } = await mitleser({
    antwort: (a) => new Promise((resolve) => a.signal!.addEventListener('abort', () => resolve(ok(a.n)))),
  });
  seite(m).schreibe(strich('a', 0));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 1);
  m.stop();
  expect(aufrufe[0].signal!.aborted).toBe(true);
  await ruhig();
  expect(m.zeilen(PFAD).value).toEqual([]);
  expect(await speicher.zaehler('2026-11')).toEqual({ zeilen: 0, cents: 0 });
  // Die Zeile bleibt vorgemerkt: Der nächste Mitleser schickt sie.
  expect(await wartendIst(['a'])).toBe(true);
});

test('„Ins Wörterbuch“ nimmt das Wort sofort auf, vor jeder Anfrage kommt das Wörterbuch frisch', async () => {
  const engine = falscheEngine({ [WOERTERBUCH_PFAD]: '# Wörterbuch\n\n- Musterweg\n' });
  const { m, aufrufe } = await mitleser({ engine });
  expect(m.woerterbuch.value).toEqual(['Musterweg']);
  const marke: Marke = { striche: ['x'], box: [0, 0, 10, 10], text: 'Talblick', art: 'fehler', vorschlag: 'Talblik', fehlerArt: 'Rechtschreibung' };
  const fertig = m.insWoerterbuch(marke);
  expect(m.woerterbuch.value).toEqual(['Musterweg', 'Talblick']);
  await fertig;
  expect(engine.map.get(WOERTERBUCH_PFAD)).toBe('# Wörterbuch\n\n- Musterweg\n- Talblick\n');
  // In Obsidian kommt ein Wort dazu: Die nächste Anfrage schickt es mit.
  engine.map.set(WOERTERBUCH_PFAD, `${engine.map.get(WOERTERBUCH_PFAD)}- Bergau\n`);
  seite(m).schreibe(strich('a', 0));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 1);
  expect((aufrufe[0].body as any).system[1].text).toBe('Wörterbuch (immer richtig geschrieben):\n- Musterweg\n- Talblick\n- Bergau');
  expect(m.woerterbuch.value).toEqual(['Musterweg', 'Talblick', 'Bergau']);
});

/** Eine Zeile, die schon im Speicher liegt, als wäre sie früher gelesen worden. Ihr Strich `alt` liegt in Zeile 2 des Feldes. */
const ALT: GeleseneZeile = { schluessel: 'alt', feld: 'notizen', box: [9.5, 193.5, 21, 21], text: 'Alte Zeile', striche: ['alt'], woerter: ['alt'], marken: [] };

test('lässt sich der Eintrag einer Seite nicht laden, überschreibt nichts und schickt nichts doppelt', async () => {
  await speicher.setzeSeite(PFAD, { zeilen: [ALT], ignoriert: ['x'] });
  vi.spyOn(speicher, 'seite').mockRejectedValueOnce(new Error('kaputt'));
  const { m, aufrufe } = await mitleser();
  const s = seite(m);
  s.schreibe(strich('alt', 2)); // gemeldet, obwohl die Zeile schon gelesen ist: Sie darf nicht noch einmal gehen
  s.schreibe(strich('neu', 0));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 1);
  await bis(async () => (await speicher.seite(PFAD)).zeilen.length === 2);
  await ruhig();
  expect(aufrufe.map(linie)).toEqual(['neu']);
  const gespeichert = await speicher.seite(PFAD);
  expect(gespeichert.zeilen.map((z) => z.schluessel)).toEqual(['alt', 'neu']);
  expect(gespeichert.ignoriert).toEqual(['x']);
});

test('ohne weiteren Anlass lädt der Mitleser den Eintrag nach 60 s noch einmal', async () => {
  vi.spyOn(speicher, 'seite').mockRejectedValueOnce(new Error('kaputt'));
  const { m, aufrufe } = await mitleser();
  seite(m).schreibe(strich('a', 0));
  await vi.advanceTimersByTimeAsync(4000);
  await ruhig();
  // Ohne geladenen Eintrag wird nichts verglichen und nichts geschickt, die Striche bleiben fällig und vorgemerkt.
  expect(aufrufe).toHaveLength(0);
  expect(await wartendIst(['a'])).toBe(true);
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs - 1);
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  await bis(() => aufrufe.length === 1);
  expect(linie(aufrufe[0])).toBe('a');
});

test('zeilen(), ignoriert() und ignorieren laden nach einem Fehler beim nächsten Zugriff noch einmal', async () => {
  await speicher.setzeSeite(PFAD, { zeilen: [ALT], ignoriert: ['x'] });
  const laden = vi.spyOn(speicher, 'seite').mockRejectedValueOnce(new Error('kaputt'));
  const { m } = await mitleser();
  const zeilen = m.zeilen(PFAD);
  await ruhig();
  expect(zeilen.value).toEqual([]);
  // Der nächste Zugriff lädt noch einmal und füllt dasselbe Signal.
  expect(m.zeilen(PFAD)).toBe(zeilen);
  await bis(() => zeilen.value.length === 1);
  expect(m.ignoriert(PFAD).value).toEqual(new Set(['x']));
  // „Ignorieren“ auf einer Seite, deren Eintrag sich nicht laden lässt, wirft und ändert nichts.
  const andere = '07 Anhänge/Notizbuch/2026/2026-11-29 Tag.svg';
  await speicher.setzeSeite(andere, { zeilen: [ALT], ignoriert: ['x'] });
  const marke: Marke = { striche: ['y'], box: [0, 0, 10, 10], text: 'Musterweg', art: 'unsicher' };
  laden.mockRejectedValueOnce(new Error('kaputt'));
  await expect(m.ignorieren(andere, marke)).rejects.toThrow('kaputt');
  expect(await speicher.seite(andere)).toEqual({ zeilen: [ALT], ignoriert: ['x'] });
  await m.ignorieren(andere, marke);
  expect(await speicher.seite(andere)).toEqual({ zeilen: [ALT], ignoriert: ['x', 'y'] });
});

test('lässt sich der Speicher beim Start nicht lesen, bleiben die alten Zeiträume, wie sie sind', async () => {
  await speicher.setzeZeitraeume([{ von: 1000, bis: 2000 }]);
  vi.spyOn(speicher, 'zeitraeume').mockRejectedValueOnce(new Error('kaputt'));
  const { m } = await mitleser();
  await vi.advanceTimersByTimeAsync(1000);
  seite(m).schreibe(strich('a', 0)); // verlängert den neuen Zeitraum, gespeichert wird er nicht
  await vi.advanceTimersByTimeAsync(4000);
  await ruhig();
  expect(await speicher.zeitraeume()).toEqual([{ von: 1000, bis: 2000 }]);
});

test('der Speicher öffnet neu, wenn Safari die Verbindung beendet', async () => {
  let verbindung: IDBDatabase | undefined;
  const echt = indexedDB.open.bind(indexedDB);
  const spy = vi.spyOn(indexedDB, 'open').mockImplementation((...args: Parameters<IDBFactory['open']>) => {
    const req = echt(...args);
    req.addEventListener('success', () => (verbindung = req.result));
    return req;
  });
  const eigener = await openLeseSpeicher('notizbuch-lesen-probe');
  spy.mockRestore();
  verbindung!.close();
  await eigener.zaehle('2026-11', 1.5);
  expect(await eigener.zaehler('2026-11')).toEqual({ zeilen: 1, cents: 1.5 });
});

// Das Lasso baut Striche um (neue Ids, verschoben, größer oder umgefärbt): Die Lesungen ziehen mit, ohne dass Claude noch einmal liest.

/** Ein Rahmen um `dy` Einheiten tiefer. */
const tiefer = ([x, y, w, h]: Rect, dy: number): Rect => [x, y + dy, w, h];

test('umziehen adds the moved line with new ids and boxes and keeps the old one', async () => {
  const { m, aufrufe } = await mitleser({
    antwort: () => ({
      ok: true,
      lesung: {
        zeile: 'Mustr Weg',
        woerter: [
          { nr: 1, text: 'Mustr', sicher: false },
          { nr: 2, text: 'Weg', sicher: true },
        ],
        zusammen: [],
      },
      usage: USAGE,
    }),
  });
  const s = seite(m);
  s.schreibe(strich('a', 0, 10));
  s.schreibe(strich('b', 0, 60));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => m.zeilen(PFAD).value.length === 1);
  const alt = m.zeilen(PFAD).value[0];
  expect(alt).toMatchObject({ schluessel: 'a b', striche: ['a', 'b'], woerter: ['a', 'b'], marken: [{ striche: ['a'], text: 'Mustr', art: 'unsicher' }] });
  await bis(async () => (await speicher.seite(PFAD)).zeilen.length === 1);

  // Das Lasso hat beide Striche 50 Einheiten tiefer gezogen, sie heißen jetzt x und y.
  m.umziehen(PFAD, { ids: new Map([['a', 'x'], ['b', 'y']]), umbau: { ...KEIN_UMBAU, dy: 50 } });
  const neu: GeleseneZeile = {
    ...alt,
    schluessel: 'x y',
    striche: ['x', 'y'],
    box: tiefer(alt.box, 50),
    woerter: ['x', 'y'],
    marken: [{ ...alt.marken[0], striche: ['x'], box: tiefer(alt.marken[0].box, 50) }],
  };
  await bis(() => m.zeilen(PFAD).value.length === 2);
  expect(m.zeilen(PFAD).value).toEqual([alt, neu]);
  await bis(async () => (await speicher.seite(PFAD)).zeilen.length === 2);
  expect((await speicher.seite(PFAD)).zeilen).toEqual([alt, neu]);
  expect(aufrufe).toHaveLength(1);
});

test('umziehen leaves a line alone when not all its strokes moved', async () => {
  const { m, aufrufe } = await mitleser();
  const s = seite(m);
  s.schreibe(strich('a', 0, 10));
  s.schreibe(strich('b', 0, 60));
  s.schreibe(strich('c', 2));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => m.zeilen(PFAD).value.length === 2);
  const vorher = m.zeilen(PFAD).value;
  expect(vorher.map((z) => z.schluessel)).toEqual(['a b', 'c']);

  // Von der ersten Zeile geht nur a mit, die zweite ganz.
  m.umziehen(PFAD, { ids: new Map([['a', 'x'], ['c', 'z']]), umbau: { ...KEIN_UMBAU, dx: 30 } });
  await bis(() => m.zeilen(PFAD).value.length === 3);
  expect(m.zeilen(PFAD).value.slice(0, 2)).toEqual(vorher);
  expect(m.zeilen(PFAD).value.map((z) => z.schluessel)).toEqual(['a b', 'c', 'z']);
  await bis(async () => (await speicher.seite(PFAD)).zeilen.length === 3);
  expect((await speicher.seite(PFAD)).zeilen.map((z) => z.schluessel)).toEqual(['a b', 'c', 'z']);
  expect(aufrufe).toHaveLength(2);
});

test('umziehen also moves ignored words', async () => {
  await speicher.setzeSeite(PFAD, { zeilen: [], ignoriert: ['a b', 'c d'] });
  const { m, aufrufe } = await mitleser();
  const ignoriert = m.ignoriert(PFAD);
  await bis(() => ignoriert.value.size === 2);

  // Ein Wort zieht mit, wenn alle seine Striche mitgehen, auch ohne gelesene Zeile: Aus „a b“ wird „x y“. Von „c d“ geht nur c mit.
  m.umziehen(PFAD, { ids: new Map([['a', 'x'], ['b', 'y'], ['c', 'z']]), umbau: { ...KEIN_UMBAU, dy: 50 } });
  await bis(() => ignoriert.value.size === 3);
  expect([...ignoriert.value]).toEqual(['a b', 'c d', 'x y']);
  await bis(async () => (await speicher.seite(PFAD)).ignoriert.length === 3);
  expect(await speicher.seite(PFAD)).toEqual({ zeilen: [], ignoriert: ['a b', 'c d', 'x y'] });
  expect(aufrufe).toHaveLength(0);
});

test('a line waiting to be read is read at its new place', async () => {
  const { m, aufrufe } = await mitleser();
  const s = seite(m);
  const a = strich('a', 0);
  s.schreibe(a);
  await vi.advanceTimersByTimeAsync(1000);

  // Das Lasso zieht a zwei Zeilen tiefer, im selben Feld mit derselben Zeit: Die Seite zeigt nur noch x.
  s.striche.splice(0, 1, strich('x', 2, 10, a.t));
  m.umziehen(PFAD, { ids: new Map([['a', 'x']]), umbau: { ...KEIN_UMBAU, dy: 84 } });
  await bis(() => wartendIst(['a', 'x']));
  // Die Zeile geht, wann sie ohnehin gegangen wäre, 4 s nach dem Strich.
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs - 1000 - 1);
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  await bis(() => aufrufe.length === 1);
  await ruhig();
  expect(aufrufe.map(linie)).toEqual(['x']);
  await bis(() => m.zeilen(PFAD).value.length === 1);
  expect(m.zeilen(PFAD).value[0]).toMatchObject({ schluessel: 'x', striche: ['x'] });
  await bis(() => wartendIst([]));
});

test('a line already due is read at its new place', async () => {
  const { m, aufrufe } = await mitleser();
  const p = stift();
  const s = seite(m, [FELD], p.ruht);
  const a = strich('a', 0);
  s.schreibe(a);
  p.ab();
  // Der Stift schreibt gleich woanders weiter: Die Zeile mit a wird fällig, gebaut wird sie erst, wenn er ruht.
  p.auf();
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await ruhig();
  expect(s.gelesen).toBe(0);

  s.striche.splice(0, 1, strich('x', 2, 10, a.t));
  m.umziehen(PFAD, { ids: new Map([['a', 'x']]), umbau: { ...KEIN_UMBAU, dy: 84 } });
  await bis(() => wartendIst(['a', 'x']));
  p.ab();
  await vi.advanceTimersByTimeAsync(LESEN.stiftRuhtMs + LESEN.stiftWarteMs);
  await bis(() => aufrufe.length === 1);
  await ruhig();
  expect(aufrufe.map(linie)).toEqual(['x']);
});

test('a line waiting in the queue is read at its new place', async () => {
  const { m, aufrufe } = await mitleser({ antwort: (a, nr) => (nr === 1 ? { ok: false, grund: 'offline', usage: null } : ok(a.n)) });
  const s = seite(m);
  const a = strich('a', 0);
  s.schreibe(a);
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 1); // ohne Netz: Die Zeile wartet vorn in der Schlange
  await ruhig();

  s.striche.splice(0, 1, strich('x', 2, 10, a.t));
  m.umziehen(PFAD, { ids: new Map([['a', 'x']]), umbau: { ...KEIN_UMBAU, dy: 84 } });
  // Sie wartet jetzt als Zeile am neuen Ort, gefragt wird erst, wenn das Netz zurück ist.
  await bis(() => wartendIst(['x']));
  expect(aufrufe).toHaveLength(1);
  m.online();
  await bis(() => m.zeilen(PFAD).value.length === 1);
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs * 2);
  await ruhig();
  expect(aufrufe.map(linie)).toEqual(['a', 'x']);
  expect(m.zeilen(PFAD).value.map((z) => z.schluessel)).toEqual(['x']);
  expect(await wartendIst([])).toBe(true);
});

test('a waiting line dragged into another field is read there', async () => {
  const ziele: LeseFeld = { id: 'ziele', rect: [700, 100, 400, 420], label: 'Ziele', linien: { start: 100, abstand: 42 } };
  const { m, aufrufe } = await mitleser();
  const s = seite(m, [FELD, ziele]);
  const a = strich('a', 0);
  s.schreibe(a);
  await vi.advanceTimersByTimeAsync(1000);

  // Im anderen Feld bekommt der Strich die Zeit der Aktion (Zeitregel des Lassos), sie liegt nach dem letzten Stiftstrich.
  s.striche.splice(0, 1, strich('x', 0, 710, Date.now()));
  m.umziehen(PFAD, { ids: new Map([['a', 'x']]), umbau: { ...KEIN_UMBAU, dx: 700 } });
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 1);
  await ruhig();
  expect(aufrufe.map(linie)).toEqual(['x']);
  expect(kontext(aufrufe[0])).toContain('Feld: Ziele');
});

test('writing on at the new place waits for that line as usual', async () => {
  const { m, aufrufe } = await mitleser();
  const s = seite(m);
  const a = strich('a', 0);
  s.schreibe(a);
  await vi.advanceTimersByTimeAsync(1000);
  s.striche.splice(0, 1, strich('x', 2, 10, a.t));
  m.umziehen(PFAD, { ids: new Map([['a', 'x']]), umbau: { ...KEIN_UMBAU, dy: 84 } });
  await vi.advanceTimersByTimeAsync(1000);

  // In der Zeile am neuen Ort wird weitergeschrieben: Sie geht 4 s nach dem letzten Strich, nicht nach der Regel für eine andere Zeile.
  s.schreibe(strich('b', 2, 40));
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs - 1);
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  await bis(() => aufrufe.length === 1);
  await ruhig();
  expect(aufrufe.map(linie)).toEqual(['x b']);
});

test('umziehen waits for the page entry to load and asks Claude nothing', async () => {
  await speicher.setzeSeite(PFAD, { zeilen: [ALT], ignoriert: [] });
  // Der Eintrag der Seite lädt erst, wenn der Test es freigibt.
  let freigeben!: () => void;
  const haengt = new Promise<void>((resolve) => (freigeben = resolve));
  const laden = speicher.seite.bind(speicher);
  vi.spyOn(speicher, 'seite').mockImplementationOnce(async (path) => {
    await haengt;
    return laden(path);
  });
  const { m, aufrufe } = await mitleser();
  const zeilen = m.zeilen(PFAD); // die offene Seite will ihre Lesungen, der Eintrag lädt noch
  m.umziehen(PFAD, { ids: new Map([['alt', 'neu']]), umbau: { ...KEIN_UMBAU, dx: 100 } });
  await ruhig();
  expect(zeilen.value).toEqual([]);

  freigeben();
  await bis(() => zeilen.value.length === 2);
  const neu: GeleseneZeile = { ...ALT, schluessel: 'neu', striche: ['neu'], box: [109.5, 193.5, 21, 21], woerter: ['neu'] };
  expect(zeilen.value).toEqual([ALT, neu]);
  await bis(async () => (await speicher.seite(PFAD)).zeilen.length === 2);
  expect(await speicher.seite(PFAD)).toEqual({ zeilen: [ALT, neu], ignoriert: [] });
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs);
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  expect(await wartendIst([])).toBe(true);
});

test('a stopped Mitleser moves nothing', async () => {
  await speicher.setzeSeite(PFAD, { zeilen: [ALT], ignoriert: ['alt'] });
  const { m } = await mitleser();
  seite(m).schreibe(strich('a', 0));
  await bis(() => wartendIst(['a']));
  // Gestoppt, während umziehen noch auf den Eintrag der Seite wartet, und danach noch einmal umgezogen.
  m.umziehen(PFAD, { ids: new Map([['alt', 'neu']]), umbau: KEIN_UMBAU });
  m.stop();
  m.umziehen(PFAD, { ids: new Map([['a', 'x']]), umbau: KEIN_UMBAU });
  await ruhig();
  expect(await speicher.seite(PFAD)).toEqual({ zeilen: [ALT], ignoriert: ['alt'] });
  expect(await wartendIst(['a'])).toBe(true);
});

// Umgefärbt wird nur, was die Farbe noch nicht hat. Die Striche der Auswahl, die gleich bleiben, zeigen im Umzug auf sich selbst.

test('a read line whose strokes partly point to themselves moves along, a line that only points to itself is not copied', async () => {
  await speicher.setzeSeite(PFAD, { zeilen: [], ignoriert: ['a b'] });
  const { m, aufrufe } = await mitleser();
  const s = seite(m);
  s.schreibe(strich('a', 0, 10));
  s.schreibe(strich('b', 0, 60));
  s.schreibe(strich('c', 2));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => m.zeilen(PFAD).value.length === 2);

  // a wurde blau und heißt jetzt x, b und c waren schon blau.
  m.umziehen(PFAD, { ids: new Map([['a', 'x'], ['b', 'b'], ['c', 'c']]), umbau: KEIN_UMBAU });
  await bis(() => m.zeilen(PFAD).value.length > 2);
  await ruhig();
  expect(m.zeilen(PFAD).value.map((z) => z.schluessel)).toEqual(['a b', 'c', 'b x']);
  expect(m.zeilen(PFAD).value[2].striche).toEqual(['x', 'b']);
  expect([...m.ignoriert(PFAD).value]).toEqual(['a b', 'b x']);
  await bis(async () => (await speicher.seite(PFAD)).zeilen.length === 3);
  expect(aufrufe).toHaveLength(2);
});

test('a line waiting in the queue whose strokes only point to themselves stays as it is', async () => {
  const { m, aufrufe } = await mitleser({ antwort: (a, nr) => (nr === 1 ? { ok: false, grund: 'offline', usage: null } : ok(a.n)) });
  const s = seite(m);
  s.schreibe(strich('a', 0));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 1); // ohne Netz: Die Zeile wartet vorn in der Schlange
  await ruhig();
  const gelesen = s.gelesen;

  // a hatte die Farbe schon: Die Zeile wird nicht neu gebaut.
  m.umziehen(PFAD, { ids: new Map([['a', 'a']]), umbau: KEIN_UMBAU });
  await ruhig();
  expect(s.gelesen).toBe(gelesen);
  m.online();
  await bis(() => aufrufe.length === 2);
  expect(aufrufe.map(linie)).toEqual(['a', 'a']);
});

// Nach dem Umfärben eines Teils einer gelesenen Zeile steht ihre Kopie neben dem Original, das für Rückgängig bleibt. Ein Wort, das die
// Farbe schon hatte, steht in beiden mit denselben Strichen: Seine Marke ist trotzdem nur einmal zu sehen, und der Text der Zeile geht
// nur einmal als Kontext mit.

/** Claude liest „Probe Muster“, beide Wörter unsicher. Danach jede Zeile als „Neu“. */
const probeMuster = (a: Aufruf, nr: number): LeseAntwort =>
  nr === 1
    ? {
        ok: true,
        lesung: {
          zeile: 'Probe Muster',
          woerter: [
            { nr: 1, text: 'Probe', sicher: false },
            { nr: 2, text: 'Muster', sicher: false },
          ],
          zusammen: [],
        },
        usage: USAGE,
      }
    : ok(a.n, 'Neu');

/** Zeile 0 mit a und b ist als „Probe Muster“ gelesen, dann wird sie blau: a hatte die Farbe schon, b heißt jetzt x. */
async function teilweiseUmgefaerbt() {
  const { m, aufrufe } = await mitleser({ antwort: probeMuster });
  const s = seite(m);
  s.schreibe(strich('a', 0, 10));
  s.schreibe(strich('b', 0, 60));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => m.zeilen(PFAD).value.length === 1);
  const b = s.striche[1];
  s.striche.splice(1, 1, { ...b, id: 'x', color: 'blau' });
  m.umziehen(PFAD, { ids: new Map([['a', 'a'], ['b', 'x']]), umbau: KEIN_UMBAU });
  await bis(() => m.zeilen(PFAD).value.length === 2);
  return { m, s, aufrufe, b };
}

/** Die Marken, die die Seite zeigt, wenn diese Striche auf ihr sind: Wort und Striche. */
const zuSehen = (m: Mitleser, striche: readonly Stroke[]) =>
  sichtbareMarken(m.zeilen(PFAD).value, { striche: new Set(striche.map((s) => s.id)), bestaetigt: [], ignoriert: new Set(), woerterbuch: [] }).map((x) => [x.text, x.striche.join(' ')]);

test('each mark shows once after a partial recolor', async () => {
  const { m, s } = await teilweiseUmgefaerbt();
  expect(zuSehen(m, s.striche)).toEqual([
    ['Probe', 'a'],
    ['Muster', 'x'],
  ]);
});

test('undo after a partial recolor shows each mark once', async () => {
  const { m, s, b } = await teilweiseUmgefaerbt();
  s.striche.splice(1, 1, b); // Rückgängig: wieder b statt x
  expect(zuSehen(m, s.striche)).toEqual([
    ['Probe', 'a'],
    ['Muster', 'b'],
  ]);
});

test('the line goes once as context after a partial recolor', async () => {
  const { s, aufrufe } = await teilweiseUmgefaerbt();
  s.schreibe(strich('c', 1)); // die Zeile darunter im selben Feld
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 2);
  expect(linie(aufrufe[1])).toBe('c');
  expect(kontext(aufrufe[1])).toContain('Zeilen darüber im selben Feld:\n„Probe Muster“\nLies');
});

test('a line above goes as context only with all its strokes on the page, the same text only once', async () => {
  const texte: Record<string, string> = { a: 'Probe', b: 'Probe', 'c d': 'Muster Weg' };
  const { m, aufrufe } = await mitleser({ antwort: (a) => ok(a.n, texte[linie(a)] ?? 'Neu') });
  const s = seite(m);
  s.schreibe(strich('a', 0));
  s.schreibe(strich('b', 1));
  s.schreibe(strich('c', 2, 10));
  s.schreibe(strich('d', 2, 60));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => m.zeilen(PFAD).value.length === 3);
  // d ist radiert: Der Text seiner Zeile stimmt nicht mehr. Zwei Zeilen heißen gleich.
  s.striche.splice(3, 1);
  s.schreibe(strich('e', 3));
  await vi.advanceTimersByTimeAsync(4000);
  await bis(() => aufrufe.length === 4);
  expect(linie(aufrufe[3])).toBe('e');
  expect(kontext(aufrufe[3])).toContain('Zeilen darüber im selben Feld:\n„Probe“\nLies');
});

test('a line above read anew after the line below was built goes as context', async () => {
  let freigeben!: () => void;
  const haengt = new Promise<void>((resolve) => (freigeben = resolve));
  const texte: Record<string, string> = { a: 'Probe', 'a b': 'Probe Weg' };
  const { m, aufrufe } = await mitleser({
    antwort: async (a, nr) => {
      if (nr !== 2) return ok(a.n, texte[linie(a)] ?? 'Neu');
      await haengt;
      return { ok: false, grund: 'unavailable', usage: null };
    },
  });
  const s = seite(m);
  s.schreibe(strich('a', 0, 10));
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => m.zeilen(PFAD).value.length === 1);
  // Die Zeile darunter entsteht und geht an Claude, die Antwort steht aus.
  s.schreibe(strich('c', 1));
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 2);
  // In der Zeile darüber kommt ein Wort dazu: Ihre neue Fassung wartet hinter der laufenden Anfrage.
  s.schreibe(strich('b', 0, 60));
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await ruhig();
  // Claude ist gestört: Die Zeile darunter kommt ans Ende der Schlange, die Zeile darüber wird zuerst neu gelesen.
  freigeben();
  await ruhig();
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs);
  await bis(() => aufrufe.length === 4);
  expect(aufrufe.map(linie)).toEqual(['a', 'c', 'a b', 'c']);
  // Ihr Strich b kam erst nach dem Bau der Zeile darunter, beim Senden ist er auf der Seite.
  expect(kontext(aufrufe[3])).toContain('Zeilen darüber im selben Feld:\n„Probe Weg“\nLies');
});

// Alte Schrift geht nie an Claude, auch nicht, wenn das Lasso sie in ein anderes Feld oder auf eine andere Seite bringt: Dort hat sie die
// Zeit der Aktion, und die Seite sperrt diese Zeit.

/** Ein Feld rechts neben den Notizen. */
const ZIELE: LeseFeld = { id: 'ziele', rect: [700, 100, 400, 420], label: 'Ziele', linien: { start: 100, abstand: 42 } };
const QUELLE = '07 Anhänge/Notizbuch/2026/2026-11-27 Tag.svg';
/** Eine Zeit in einem Zeitraum von früher, in dem „Prüfen“ an war (siehe `frueherAn`). */
const FRUEHER = START.getTime() - 30_000;
const frueherAn = () => speicher.setzeZeitraeume([{ von: FRUEHER - 1000, bis: FRUEHER + 1000 }]);
/** Ein Strich von vor dem Einschalten, außerhalb jedes Zeitraums. */
const alterStrich = () => strich('alt', 0, 10, START.getTime() - 60_000);

/**
 * Das Lasso zieht `alt` ins Feld Ziele (Zeile 0): Der Strich heißt jetzt `id` und hat die Zeit der Aktion, gemeldet mit seiner Herkunft
 * wie von der Fläche.
 */
function insFeldZiele(m: Mitleser, s: ReturnType<typeof seite>, alt: Stroke, id: string): Stroke {
  const neu = strich(id, 0, 710, Date.now());
  s.striche.splice(s.striche.indexOf(alt), 1, neu);
  m.umziehen(PFAD, { ids: new Map([[alt.id, id]]), umbau: { ...KEIN_UMBAU, dx: 700 }, herkunft: new Map([[id, { id: alt.id, t: alt.t, pfad: PFAD, neuT: neu.t }]]) });
  return neu;
}

/** Schreibt in Zeile 0 des Felds Ziele neben den gezogenen Strich und wartet, bis alles Wartende verarbeitet ist. */
async function danebenGeschrieben(s: ReturnType<typeof seite>, id = 'b'): Promise<void> {
  await vi.advanceTimersByTimeAsync(1000);
  s.schreibe(strich(id, 0, 760));
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs + 1000);
  await bis(() => wartendIst([]));
  await ruhig();
}

test('(a) old writing dragged into another field gets a locked time: writing next to it asks nothing', async () => {
  const { m, aufrufe } = await mitleser();
  const s = seite(m, [FELD, ZIELE]);
  const alt = alterStrich();
  s.striche.push(alt);
  const x = insFeldZiele(m, s, alt, 'x');
  await danebenGeschrieben(s);
  expect(aufrufe).toHaveLength(0);
  expect((await speicher.seite(PFAD)).gesperrt).toEqual([x.t]);
});

test('(b) a released stroke dragged into another field is read there as before', async () => {
  const { m, aufrufe } = await mitleser();
  const s = seite(m, [FELD, ZIELE]);
  const a = strich('a', 0);
  s.schreibe(a);
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 1);
  insFeldZiele(m, s, a, 'x');
  await danebenGeschrieben(s);
  expect(aufrufe.map(linie)).toEqual(['a', 'x b']);
  expect((await speicher.seite(PFAD)).gesperrt).toBeUndefined();
});

test('(c) pasted strokes lock their time when the old one was not released or is locked on the source page', async () => {
  await frueherAn();
  await speicher.setzeSeite(QUELLE, { zeilen: [], ignoriert: [], gesperrt: [FRUEHER] });
  const { m, aufrufe } = await mitleser();
  const s = seite(m);
  // Kopien von der Seite QUELLE in den Zeilen 0, 2 und 4, mit neuen Ids und der Zeit des Einfügens. Lesungen gehen nicht mit (`ids` leer).
  const jetzt = Date.now();
  s.striche.push(strich('x', 0, 10, jetzt), strich('y', 2, 10, jetzt + 1), strich('z', 4, 10, jetzt + 2));
  m.umziehen(PFAD, {
    ids: new Map(),
    umbau: KEIN_UMBAU,
    herkunft: new Map([
      ['x', { id: 'alt', t: START.getTime() - 60_000, pfad: QUELLE, neuT: jetzt }], // nie freigegeben
      ['y', { id: 'gesperrt', t: FRUEHER, pfad: QUELLE, neuT: jetzt + 1 }], // freigegeben, aber dort gesperrt
      ['z', { id: 'frei', t: FRUEHER + 500, pfad: QUELLE, neuT: jetzt + 2 }], // freigegeben
    ]),
  });
  await vi.advanceTimersByTimeAsync(1000);
  s.schreibe(strich('b', 0, 60));
  s.schreibe(strich('c', 2, 60));
  s.schreibe(strich('d', 4, 60));
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs + 1000);
  await bis(() => wartendIst([]));
  await ruhig();
  expect(aufrufe.map(linie)).toEqual(['z d']);
  expect((await speicher.seite(PFAD)).gesperrt).toEqual([jetzt, jetzt + 1]);
});

test('(d) the locked time is stored and holds for the next Mitleser', async () => {
  const erste = await mitleser();
  const s = seite(erste.m, [FELD, ZIELE]);
  const alt = alterStrich();
  s.striche.push(alt);
  const x = insFeldZiele(erste.m, s, alt, 'x');
  await bis(async () => (await speicher.seite(PFAD)).gesperrt !== undefined);
  erste.m.stop();

  const zweite = await mitleser();
  const neu = seite(zweite.m, [FELD, ZIELE]);
  neu.striche.push(x);
  await danebenGeschrieben(neu);
  expect(zweite.aufrufe).toHaveLength(0);
});

test('a locked stroke recoloured (new id, same time) and then written next to stays locked', async () => {
  const { m, aufrufe } = await mitleser();
  const s = seite(m, [FELD, ZIELE]);
  const alt = alterStrich();
  s.striche.push(alt);
  const x = insFeldZiele(m, s, alt, 'x');
  // Umgefärbt: neue Id, dieselbe Zeit, ohne Herkunft (die Zeit änderte sich nicht).
  s.striche.splice(s.striche.indexOf(x), 1, { ...x, id: 'x-blau', color: 'blau' });
  m.umziehen(PFAD, { ids: new Map([['x', 'x-blau']]), umbau: KEIN_UMBAU });
  await danebenGeschrieben(s);
  expect(aufrufe).toHaveLength(0);
});

test('a piece of a locked stroke from partial erasing stays locked', async () => {
  const { m, aufrufe } = await mitleser();
  const s = seite(m, [FELD, ZIELE]);
  const alt = alterStrich();
  s.striche.push(alt);
  const x = insFeldZiele(m, s, alt, 'x');
  // Teil-Radieren: Ein Stück mit neuer Id und der Zeit des Originals ersetzt es. Gemeldet wird es nicht.
  s.striche.splice(s.striche.indexOf(x), 1, { ...x, id: 'x-stueck', pts: x.pts.slice(0, 2) });
  await danebenGeschrieben(s);
  expect(aufrufe).toHaveLength(0);
});

test('a line with a pasted stroke waits until the source page tells whether the old time is locked', async () => {
  await frueherAn();
  await speicher.setzeSeite(QUELLE, { zeilen: [], ignoriert: [], gesperrt: [FRUEHER] });
  // Der Eintrag der Quellseite lädt erst, wenn der Test es freigibt.
  let freigeben!: () => void;
  const haengt = new Promise<void>((resolve) => (freigeben = resolve));
  const laden = speicher.seite.bind(speicher);
  vi.spyOn(speicher, 'seite').mockImplementation(async (path) => {
    if (path === QUELLE) await haengt;
    return laden(path);
  });
  const { m, aufrufe } = await mitleser();
  const s = seite(m);
  const x = strich('x', 0, 10, Date.now());
  s.striche.push(x);
  m.umziehen(PFAD, { ids: new Map(), umbau: KEIN_UMBAU, herkunft: new Map([['x', { id: 'q', t: FRUEHER, pfad: QUELLE, neuT: x.t }]]) });
  await vi.advanceTimersByTimeAsync(1000);
  s.schreibe(strich('b', 0, 60));
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs + 1000);
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  freigeben();
  await bis(() => wartendIst([]));
  await ruhig();
  expect(aufrufe).toHaveLength(0);
});

test('a lasso step while the page comes from the engine still locks before the line is built', async () => {
  await frueherAn();
  await speicher.setzeSeite(QUELLE, { zeilen: [], ignoriert: [], gesperrt: [FRUEHER] });
  // Der Eintrag der Quellseite lädt erst, wenn der Test es freigibt.
  let quelleFrei!: () => void;
  const quelleHaengt = new Promise<void>((resolve) => (quelleFrei = resolve));
  const laden = speicher.seite.bind(speicher);
  vi.spyOn(speicher, 'seite').mockImplementation(async (path) => {
    if (path === QUELLE) await quelleHaengt;
    return laden(path);
  });
  // Nach dem Neustart wartet die Zeile mit a. Ihre Seite ist beim Mitleser nicht angemeldet und kommt aus der Engine, erst wenn der Test
  // sie freigibt.
  await speicher.setzeWartend(PFAD, { striche: ['a'], felder: [FELD], kontext: { seite: 'tag', datum: '2026-11-28' } });
  const engine = falscheEngine();
  let seiteLesen: ((text: string) => void) | undefined;
  const peek = engine.peek.bind(engine);
  engine.peek = (path: string) => (path === PFAD ? new Promise<string>((resolve) => (seiteLesen = resolve)) : peek(path));
  const { m, aufrufe } = await mitleser({ engine });
  await bis(() => seiteLesen !== undefined);

  // Während die Engine liest, fügt das Lasso neben a eine Kopie alter Schrift ein: Auf der Quellseite ist ihre Zeit gesperrt.
  await vi.advanceTimersByTimeAsync(1000);
  const a = strich('a', 0, 10, START.getTime());
  const x = strich('x', 0, 60, Date.now());
  m.umziehen(PFAD, { ids: new Map(), umbau: KEIN_UMBAU, herkunft: new Map([['x', { id: 'q', t: FRUEHER, pfad: QUELLE, neuT: x.t }]]) });
  seiteLesen!(serializePage({ kind: 'tag', key: '2026-11-28', meta: {}, strokes: [a, x] }, [], ''));
  await ruhig();
  quelleFrei();
  await bis(() => wartendIst([]));
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  expect((await speicher.seite(PFAD)).gesperrt).toEqual([x.t]);
});

test('a lock that could not be stored holds anyway and comes into the entry once it loads', async () => {
  let kaputt = true;
  const laden = speicher.seite.bind(speicher);
  vi.spyOn(speicher, 'seite').mockImplementation(async (path) => {
    if (kaputt) throw new Error('kaputt');
    return laden(path);
  });
  const { m, aufrufe } = await mitleser();
  const s = seite(m, [FELD, ZIELE]);
  const alt = alterStrich();
  s.striche.push(alt);
  const x = insFeldZiele(m, s, alt, 'x');
  await ruhig();
  kaputt = false;
  await danebenGeschrieben(s);
  expect(aufrufe).toHaveLength(0);
  await bis(async () => (await laden(PFAD)).gesperrt !== undefined);
  expect((await laden(PFAD)).gesperrt).toEqual([x.t]);
});

// Seiten ohne Mitlesen (Sperren- und Tabellenseiten) melden sich nie beim Mitleser an. Ein Schritt des Lassos dort kommt trotzdem bei
// ihm an, mit der neuen Zeit jedes Strichs in der Herkunft: So bleibt alte Schrift auch über zwei Schritte gesperrt.

/** Die Sperrenseite IB für Jänner und Februar 2027. */
const SPERREN = '07 Anhänge/Notizbuch/2027/2027-01 Sperren IB.svg';

test('a move locks old writing on a page that never registered', async () => {
  const { m } = await mitleser();
  // Auf der Sperrenseite zieht das Lasso alte Schrift in ein anderes Feld: Der Strich heißt jetzt x und hat die Zeit der Aktion.
  const jetzt = Date.now();
  m.umziehen(SPERREN, {
    ids: new Map([['alt', 'x']]),
    umbau: { ...KEIN_UMBAU, dx: 300 },
    herkunft: new Map([['x', { id: 'alt', t: START.getTime() - 60_000, pfad: SPERREN, neuT: jetzt }]]),
  });
  await bis(async () => (await speicher.seite(SPERREN)).gesperrt !== undefined);
  expect((await speicher.seite(SPERREN)).gesperrt).toEqual([jetzt]);
});

test('locks that could not be saved are saved on the next load', async () => {
  // Der Eintrag der Sperrenseite lässt sich beim ersten Mal nicht laden, danach schon.
  let kaputt = true;
  const laden = speicher.seite.bind(speicher);
  vi.spyOn(speicher, 'seite').mockImplementation(async (path) => {
    if (path === SPERREN && kaputt) {
      kaputt = false;
      throw new Error('kaputt');
    }
    return laden(path);
  });
  const { m } = await mitleser();
  // Alte Schrift vom Tag, auf der Sperrenseite eingefügt.
  const jetzt = Date.now();
  m.umziehen(SPERREN, { ids: new Map(), umbau: KEIN_UMBAU, herkunft: new Map([['x', { id: 'alt', t: START.getTime() - 60_000, pfad: PFAD, neuT: jetzt }]]) });
  await ruhig();
  expect(kaputt).toBe(false);
  expect((await laden(SPERREN)).gesperrt).toBeUndefined();

  // Niemand öffnet die Seite: Der Mitleser lädt ihren Eintrag später noch einmal, die Sperre kommt hinein und wird gespeichert.
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs);
  await bis(async () => (await laden(SPERREN)).gesperrt !== undefined);
  expect((await laden(SPERREN)).gesperrt).toEqual([jetzt]);
});

test('while locks cannot be saved, one timer loads again each interval until stop()', async () => {
  // Die Einträge der Sperrenseiten lassen sich nie laden. Solange `haengt` steht, wartet jeder Versuch darauf, bevor er scheitert.
  const lehne = '07 Anhänge/Notizbuch/2027/2027-01 Sperren Lehne.svg';
  const laden = speicher.seite.bind(speicher);
  let haengt: Promise<void> | null = null;
  const versuche = vi.spyOn(speicher, 'seite').mockImplementation(async (path) => {
    if (path !== SPERREN && path !== lehne) return laden(path);
    if (haengt) await haengt;
    throw new Error('kaputt');
  });
  /** Wie oft die Einträge der beiden Seiten geladen werden sollten. */
  const zahl = () => [SPERREN, lehne].map((path) => versuche.mock.calls.filter(([p]) => p === path).length);
  /** Alte Schrift vom Tag, auf der Seite `path` eingefügt: Die Sperre lässt sich nicht speichern und will den Zeitgeber spannen. */
  const sperre = (m: Mitleser, path: string, id: string) =>
    m.umziehen(path, { ids: new Map(), umbau: KEIN_UMBAU, herkunft: new Map([[id, { id: 'alt', t: START.getTime() - 60_000, pfad: PFAD, neuT: Date.now() }]]) });
  const { m } = await mitleser();
  sperre(m, SPERREN, 'x');
  sperre(m, lehne, 'y');
  await ruhig();
  sperre(m, SPERREN, 'z');
  await ruhig();
  const [s0, l0] = zahl();
  expect(vi.getTimerCount()).toBe(1);

  // Ein Zeitgeber für beide Seiten: je Abstand ein Versuch je Seite, danach wieder genau ein Zeitgeber.
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs - 1);
  await ruhig();
  expect(zahl()).toEqual([s0, l0]);
  for (let runde = 1; runde <= 3; runde++) {
    await vi.advanceTimersByTimeAsync(runde === 1 ? 1 : LESEN.nochmalMs);
    await ruhig();
    expect(zahl()).toEqual([s0 + runde, l0 + runde]);
    expect(vi.getTimerCount()).toBe(1);
  }

  // stop() hält den gespannten Zeitgeber an: Danach lädt nichts mehr.
  m.stop();
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs * 5);
  await ruhig();
  expect(zahl()).toEqual([s0 + 3, l0 + 3]);

  // Ein zweiter Mitleser stoppt, während sein Zeitgeber gerade lädt: Das Scheitern danach spannt keinen neuen.
  const zweiter = await mitleser();
  sperre(zweiter.m, SPERREN, 'w');
  await ruhig();
  let scheitern!: () => void;
  haengt = new Promise<void>((resolve) => (scheitern = resolve));
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs);
  await ruhig();
  const [s1, l1] = zahl();
  zweiter.m.stop();
  scheitern();
  await ruhig();
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs * 5);
  await ruhig();
  expect(zahl()).toEqual([s1, l1]);
});

test('switching Prüfen off ends the running period now', async () => {
  const { m, aufrufe } = await mitleser();
  const s = seite(m);
  const jetzt = Date.now();
  // Das Lasso hat drei Striche in ein anderes Feld gezogen, sie haben die Zeiten jetzt bis jetzt + 2. Gleich danach „Prüfen“ aus.
  m.umziehen(PFAD, { ids: new Map([['a', 'x'], ['b', 'y'], ['c', 'z']]), umbau: KEIN_UMBAU });
  m.setzeAn(false);
  // Ein Strich, der 2 ms danach beginnt, ist bei „Prüfen“ aus geschrieben: Wird wieder eingeschaltet, geht er nicht an Claude.
  s.striche.push(strich('aus', 0, 10, jetzt + 2));
  await vi.advanceTimersByTimeAsync(1000);
  m.setzeAn(true);
  s.schreibe(strich('neu', 0, 60));
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => wartendIst([]));
  await ruhig();
  expect(aufrufe).toHaveLength(0);
});

// Ziehen und Rückgängig: Eine gezogene gelesene Zeile bekommt das Feld, in dem sie landet. Eine Zeile aus der Warteschlange geht nur
// mit den Strichen, die beim Senden auf der Seite sind, und ohne einen davon gar nicht.

/** Ein Feld rechts neben den Notizen. */
const AUFGABEN: LeseFeld = { id: 'aufgaben', rect: [700, 100, 400, 420], label: 'Aufgaben', linien: { start: 100, abstand: 42 } };
const OHNE_NETZ: LeseAntwort = { ok: false, grund: 'offline', usage: null };

test('a dragged read line takes the field it lands in', async () => {
  const { m, aufrufe } = await mitleser({ antwort: (a) => ok(a.n, linie(a) === 'a' ? 'Probe' : 'Neu') });
  const s = seite(m, [FELD, AUFGABEN]);
  const a = strich('a', 0);
  s.schreibe(a);
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => m.zeilen(PFAD).value.length === 1);
  // Das Lasso zieht die gelesene Zeile ins Feld Aufgaben: Der Strich heißt jetzt x und hat die Zeit der Aktion.
  const x = strich('x', 0, 710, Date.now());
  s.striche.splice(0, 1, x);
  m.umziehen(PFAD, { ids: new Map([['a', 'x']]), umbau: { ...KEIN_UMBAU, dx: 700 }, herkunft: new Map([['x', { id: 'a', t: a.t, pfad: PFAD, neuT: x.t }]]) });
  await bis(() => m.zeilen(PFAD).value.length === 2);
  expect(m.zeilen(PFAD).value[1]).toMatchObject({ schluessel: 'x', feld: 'aufgaben', text: 'Probe' });
  // Die nächste Anfrage dort nimmt sie als Zeile darüber im selben Feld mit.
  s.schreibe(strich('c', 1, 710));
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 2);
  expect(linie(aufrufe[1])).toBe('c');
  expect(kontext(aufrufe[1])).toContain('Feld: Aufgaben\nZeilen darüber im selben Feld:\n„Probe“\nLies');
});

test('undo after dragging a waiting line asks with the strokes that are there', async () => {
  // Bei jeder Anfrage: ihre Striche und die Striche, die in diesem Moment auf der Seite sind.
  const gesendet: { ids: string[]; da: Set<string> }[] = [];
  let s!: ReturnType<typeof seite>;
  const { m, aufrufe } = await mitleser({
    antwort: (a, nr) => {
      gesendet.push({ ids: linie(a).split(' '), da: new Set(s.striche.map((x) => x.id)) });
      return nr === 1 ? OHNE_NETZ : ok(a.n);
    },
  });
  s = seite(m);
  const a = strich('a', 0, 10);
  const b = strich('b', 0, 60);
  s.schreibe(a);
  s.schreibe(b);
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 1); // ohne Netz: Die Zeile wartet vorn in der Schlange

  // Das Lasso zieht die Zeile zwei Zeilen tiefer: Mit den neuen Ids x und y wartet sie wieder in der Schlange.
  s.striche.splice(0, 2, strich('x', 2, 10, a.t), strich('y', 2, 60, b.t));
  m.umziehen(PFAD, { ids: new Map([['a', 'x'], ['b', 'y']]), umbau: { ...KEIN_UMBAU, dy: 84 } });
  await bis(() => wartendIst(['x', 'y']));
  // Rückgängig: Die Seite hat wieder a und b. Gemeldet wird das nicht.
  s.striche.splice(0, 2, a, b);
  m.online();
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs);
  await bis(() => wartendIst([]));
  await ruhig();
  // Keine Anfrage nach dem Rückgängig hat einen Strich, der beim Senden nicht auf der Seite war.
  expect(gesendet.slice(1).flatMap((g) => g.ids.filter((id) => !g.da.has(id)))).toEqual([]);
});

/**
 * Wie oben, aber nach dem Rückgängig wird die Seite verlassen, bevor die Zeile geht. Mit `gespeichert` hat die Engine die Seite wie nach
 * dem Rückgängig, sonst gar nicht. Auf der Seite sind dann a und b: Gibt die Striche der Anfragen nach dem Rückgängig zurück, die nicht
 * a oder b sind.
 */
async function gezogenZurueckVerlassen(gespeichert: boolean): Promise<string[]> {
  const engine = falscheEngine();
  const { m, aufrufe } = await mitleser({ engine, antwort: (x, nr) => (nr === 1 ? OHNE_NETZ : ok(x.n)) });
  const s = seite(m);
  const a = strich('a', 0, 10);
  const b = strich('b', 0, 60);
  s.schreibe(a);
  s.schreibe(b);
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 1); // ohne Netz: Die Zeile wartet vorn in der Schlange
  s.striche.splice(0, 2, strich('x', 2, 10, a.t), strich('y', 2, 60, b.t));
  m.umziehen(PFAD, { ids: new Map([['a', 'x'], ['b', 'y']]), umbau: { ...KEIN_UMBAU, dy: 84 } });
  await bis(() => wartendIst(['x', 'y']));
  s.striche.splice(0, 2, a, b);
  if (gespeichert) engine.map.set(PFAD, serializePage({ kind: 'tag', key: '2026-11-28', meta: {}, strokes: [a, b] }, [], ''));
  s.abmelden();
  m.online();
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs);
  await bis(() => wartendIst([]));
  await ruhig();
  return aufrufe
    .slice(1)
    .flatMap((x) => linie(x).split(' '))
    .filter((id) => id !== 'a' && id !== 'b');
}

test('undo after dragging a waiting line, then leaving the saved page, sends no stroke that is gone', async () => {
  expect(await gezogenZurueckVerlassen(true)).toEqual([]);
});

test('undo after dragging a waiting line, then leaving a page the engine does not have, sends no stroke that is gone', async () => {
  expect(await gezogenZurueckVerlassen(false)).toEqual([]);
});

test('a waiting line without strokes on the page sends nothing', async () => {
  const { m, aufrufe } = await mitleser({ antwort: (a, nr) => (nr === 1 ? OHNE_NETZ : ok(a.n)) });
  const s = seite(m);
  s.schreibe(strich('a', 0, 10));
  s.schreibe(strich('b', 0, 60));
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 1); // ohne Netz: Die Zeile wartet vorn in der Schlange
  s.striche.splice(0, 2); // beide radiert, gemeldet wird das nicht
  m.online();
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs);
  await bis(() => wartendIst([]));
  await ruhig();
  expect(aufrufe).toHaveLength(1);
  expect(await speicher.zaehler('2026-11')).toEqual({ zeilen: 0, cents: 0 });
});

test('a waiting line goes with the strokes still on the page, its words and box cut to them', async () => {
  const { m, aufrufe, bilder } = await mitleser({ antwort: (a, nr) => (nr === 1 ? OHNE_NETZ : ok(a.n)) });
  const s = seite(m);
  const a = strich('a', 0, 10);
  s.schreibe(a);
  s.schreibe(strich('b', 0, 60)); // ein eigenes Wort
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 1); // ohne Netz: Die Zeile wartet vorn in der Schlange
  expect(aufrufe[0].n).toBe(2);
  s.striche.splice(1, 1); // b radiert
  m.online();
  await bis(() => m.zeilen(PFAD).value.length === 1);
  expect(bilder).toEqual(['a b', 'a']);
  expect(aufrufe[1].n).toBe(1);
  expect(m.zeilen(PFAD).value[0]).toMatchObject({ schluessel: 'a', striche: ['a'], box: strichBox(a), woerter: ['a'] });
  await bis(() => wartendIst([]));
});

test('a waiting line from before a restart goes with the strokes the engine has', async () => {
  // Nach einem Neustart wartet die Zeile a b. Ihre Seite ist nicht offen und kommt aus der Engine.
  const a = strich('a', 0, 10);
  const b = strich('b', 0, 60);
  const datei = (strokes: Stroke[]) => serializePage({ kind: 'tag', key: '2026-11-28', meta: {}, strokes }, [], '');
  await speicher.setzeWartend(PFAD, { striche: ['a', 'b'], felder: [FELD], kontext: { seite: 'tag', datum: '2026-11-28' } });
  const engine = falscheEngine({ [PFAD]: datei([a, b]) });
  const { m, aufrufe } = await mitleser({ engine, antwort: (x, nr) => (nr === 1 ? OHNE_NETZ : ok(x.n)) });
  await bis(() => aufrufe.length === 1); // ohne Netz: Die Zeile wartet vorn in der Schlange
  expect(linie(aufrufe[0])).toBe('a b');
  // Auf einem anderen Gerät wurde b radiert: Die Engine hat die Seite jetzt ohne b.
  engine.map.set(PFAD, datei([a]));
  m.online();
  await bis(() => aufrufe.length === 2);
  expect(linie(aufrufe[1])).toBe('a');
});

/**
 * Auf der Seite steht z von früher, in Zeile 0 kommen a und b dazu, 100 ms danach wird die Seite verlassen. Die Engine hat von ihr noch
 * eine ältere Fassung, z und dazu `dabei`: Das Neueste ist noch nicht gespeichert. Gibt die Anfragen zurück, wenn nichts mehr wartet.
 */
async function gleichVerlassen(dabei: (a: Stroke) => Stroke[]): Promise<Aufruf[]> {
  const z = strich('z', 3, 10, START.getTime() - 60_000);
  const a = strich('a', 0, 10);
  const engine = falscheEngine({ [PFAD]: serializePage({ kind: 'tag', key: '2026-11-28', meta: {}, strokes: [z, ...dabei(a)] }, [], '') });
  const { m, aufrufe } = await mitleser({ engine });
  const s = seite(m);
  s.striche.push(z);
  s.schreibe(a);
  s.schreibe(strich('b', 0, 60));
  await bis(() => wartendIst(['a', 'b']));
  await vi.advanceTimersByTimeAsync(100);
  s.abmelden();
  await bis(() => wartendIst([]));
  await ruhig();
  return aufrufe;
}

test('right after leaving its page a line goes whole while the engine has an older copy without it', async () => {
  expect((await gleichVerlassen(() => [])).map(linie)).toEqual(['a b']);
});

test('right after leaving its page a line goes whole while the engine has only part of it', async () => {
  expect((await gleichVerlassen((a) => [a])).map(linie)).toEqual(['a b']);
});

test('a page left again before it showed its strokes keeps its waiting line whole', async () => {
  const engine = falscheEngine();
  const { m, aufrufe } = await mitleser({ engine, antwort: (x, nr) => (nr === 1 ? OHNE_NETZ : ok(x.n)) });
  const s = seite(m);
  const a = strich('a', 0, 10);
  const b = strich('b', 0, 60);
  s.schreibe(a);
  s.schreibe(b);
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 1); // ohne Netz: Die Zeile wartet vorn in der Schlange
  engine.map.set(PFAD, serializePage({ kind: 'tag', key: '2026-11-28', meta: {}, strokes: [a, b] }, [], ''));
  s.abmelden();
  // Die Seite öffnet wieder und wird verlassen, bevor ihre Fläche die Striche aus der Datei zeigt: Beim Abmelden ist sie leer.
  const leer: SeitenQuelle = {
    page: () => ({ kind: 'tag', key: '2026-11-28', meta: {}, strokes: [] }),
    felder: [FELD],
    kontext: () => ({ seite: 'tag', datum: '2026-11-28' }),
  };
  m.anmelden(PFAD, leer)();
  m.online();
  await bis(() => wartendIst([]));
  await ruhig();
  expect(aufrufe.map(linie)).toEqual(['a b', 'a b']);
});

// Fehlt einer wartenden Zeile beim Senden ein Strich, kann an seiner Stelle etwas anderes stehen: Beim Teil-Radieren zerfällt er in Stücke
// mit neuen Ids und seiner Zeit. Auf einer offenen Seite geht die Zeile darum nicht gekürzt, sie wird von der Seite neu gebaut. Auf einer
// Seite, die nicht offen ist, wird sie gekürzt wie bisher. Eine Zeile, die dabei eine schon gelesene wird, geht nicht noch einmal.

test('a waiting line whose stroke fell into a piece goes with the piece', async () => {
  const { m, aufrufe } = await mitleser({ antwort: (x, nr) => (nr === 1 ? OHNE_NETZ : ok(x.n)) });
  const s = seite(m);
  const b = strich('b', 0, 60); // ein eigenes Wort
  s.schreibe(strich('a', 0, 10));
  s.schreibe(b);
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 1); // ohne Netz: Die Zeile wartet vorn in der Schlange
  // Teil-Radieren: Von b bleibt ein Stück mit neuer Id und der Zeit von b. Gemeldet wird das nicht.
  s.striche.splice(1, 1, { ...b, id: 'b1', pts: b.pts.slice(0, 2) });
  m.online();
  await bis(() => m.zeilen(PFAD).value.length === 1);
  expect(aufrufe.map(linie)).toEqual(['a b', 'a b1']);
  expect(aufrufe[1].n).toBe(2);
  expect(m.zeilen(PFAD).value[0]).toMatchObject({ schluessel: 'a b1', striche: ['a', 'b1'], woerter: ['a', 'b1'] });
  await bis(() => wartendIst([]));
});

/**
 * Zeile 0 mit a ist gelesen, dann kommt c dazu, und a c wartet ohne Netz vorn in der Schlange. c wird radiert, mit `verlassen` danach
 * die Seite verlassen (die Engine hat sie nicht), dann ist das Netz wieder da. Gibt Mitleser und Anfragen zurück, wenn nichts mehr wartet.
 */
async function gelesenDazuRadiert(verlassen: boolean) {
  const { m, aufrufe } = await mitleser({ antwort: (x, nr) => (nr === 2 ? OHNE_NETZ : ok(x.n)) });
  const s = seite(m);
  s.schreibe(strich('a', 0, 10));
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(async () => (await speicher.zaehler('2026-11')).zeilen === 1);
  s.schreibe(strich('c', 0, 60));
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 2);
  s.striche.splice(1, 1); // c radiert, gemeldet wird das nicht
  if (verlassen) s.abmelden();
  m.online();
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs);
  await bis(() => wartendIst([]));
  await ruhig();
  return { m, aufrufe };
}

test('a waiting line that becomes a line already read is not read again', async () => {
  const { m, aufrufe } = await gelesenDazuRadiert(false);
  expect(aufrufe.map(linie)).toEqual(['a', 'a c']);
  expect(await speicher.zaehler('2026-11')).toEqual({ zeilen: 1, cents: costCents('sonnet', USAGE) });
  expect(m.zeilen(PFAD).value.map((z) => z.schluessel)).toEqual(['a']);
});

test('a waiting line of a page that is not open, cut back to a line already read, is not read again', async () => {
  const { m, aufrufe } = await gelesenDazuRadiert(true);
  expect(aufrufe.map(linie)).toEqual(['a', 'a c']);
  expect(await speicher.zaehler('2026-11')).toEqual({ zeilen: 1, cents: costCents('sonnet', USAGE) });
  expect(m.zeilen(PFAD).value.map((z) => z.schluessel)).toEqual(['a']);
});

test('a waiting line of a page that is not open goes cut to the strokes still there, its words and box with it', async () => {
  const { m, aufrufe, bilder } = await mitleser({ antwort: (x, nr) => (nr === 1 ? OHNE_NETZ : ok(x.n)) });
  const s = seite(m);
  const a = strich('a', 0, 10);
  s.schreibe(a);
  s.schreibe(strich('b', 0, 60)); // ein eigenes Wort
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 1); // ohne Netz: Die Zeile wartet vorn in der Schlange
  s.striche.splice(1, 1); // b radiert
  s.abmelden(); // die Engine hat die Seite nicht: Es zählt, was sie beim Abmelden hatte
  m.online();
  await bis(() => m.zeilen(PFAD).value.length === 1);
  expect(bilder).toEqual(['a b', 'a']);
  expect(aufrufe[1].n).toBe(1);
  expect(m.zeilen(PFAD).value[0]).toMatchObject({ schluessel: 'a', striche: ['a'], box: strichBox(a), woerter: ['a'] });
  await bis(() => wartendIst([]));
});

test('a line built anew from the open page goes once while the engine lags behind', async () => {
  // Die Engine hat von der Seite nur a: b und sein Stück sind noch nicht gespeichert. Zählte für die offene Seite, was die Engine hat,
  // fehlte der neu gebauten Zeile immer ein Strich, und sie würde ohne Ende neu gebaut. Darum hängt das Lesen dieser Seite aus der
  // Engine nach 50 Mal: So endet auch eine Schleife, und der Test scheitert, statt hängen zu bleiben.
  const a = strich('a', 0, 10);
  const engine = falscheEngine({ [PFAD]: serializePage({ kind: 'tag', key: '2026-11-28', meta: {}, strokes: [a] }, [], '') });
  const peek = engine.peek.bind(engine);
  let gelesen = 0;
  engine.peek = (path: string) => (path === PFAD && ++gelesen > 50 ? new Promise<string | null>(() => undefined) : peek(path));
  const { m, aufrufe, bilder } = await mitleser({ engine, antwort: (x, nr) => (nr === 1 ? OHNE_NETZ : ok(x.n)) });
  const s = seite(m);
  const b = strich('b', 0, 60);
  s.schreibe(a);
  s.schreibe(b);
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 1); // ohne Netz: Die Zeile wartet vorn in der Schlange
  s.striche.splice(1, 1, { ...b, id: 'b1', pts: b.pts.slice(0, 2) }); // Teil-Radieren
  m.online();
  await bis(() => aufrufe.length === 2);
  await vi.advanceTimersByTimeAsync(LESEN.nochmalMs * 3);
  await bis(() => wartendIst([]));
  await ruhig();
  expect(aufrufe.map(linie)).toEqual(['a b', 'a b1']);
  expect(bilder).toEqual(['a b', 'a b1']);
  expect(m.zeilen(PFAD).value.map((z) => z.schluessel)).toEqual(['a b1']);
});

test('a highlight starts no reading and stays out of the line image', async () => {
  const { m, aufrufe, bilder } = await mitleser();
  const s = seite(m);
  await vi.advanceTimersByTimeAsync(1000);
  // Gelb, mittel (4,5 mm, 27 breit) quer über Zeile 0, dort, wo gleich „a“ entsteht.
  const marker: Stroke = { ...strich('m', 0), tool: 'textmarker', color: 'gelb', widthMm: 4.5, w: 27, pts: [{ x: 0, y: 121, w: 27 }, { x: 60, y: 121, w: 27 }] };
  s.schreibe(marker);
  await vi.advanceTimersByTimeAsync(10_000);
  await ruhig();
  expect(aufrufe).toHaveLength(0);
  // Eine Markierung ist keine Schrift: Sie verlängert auch den Zeitraum nicht, in dem „Prüfen“ an war.
  expect(await speicher.zeitraeume()).toEqual([{ von: START.getTime(), bis: START.getTime() }]);
  const a = strich('a', 0);
  s.schreibe(a);
  await vi.advanceTimersByTimeAsync(LESEN.ruheMs);
  await bis(() => aufrufe.length === 1);
  expect(linie(aufrufe[0])).toBe('a');
  expect(bilder).toEqual(['a']);
  await bis(() => m.zeilen(PFAD).value.length === 1);
  expect(m.zeilen(PFAD).value[0]).toMatchObject({ schluessel: 'a', striche: ['a'], box: strichBox(a), woerter: ['a'] });
});
