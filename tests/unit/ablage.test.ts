import { afterEach, beforeEach, expect, test } from 'vitest';
import type { AblageInhalt } from '../../src/ink/lasso';
import { ablageAus, ablageText } from '../../src/lib/ablage';
import { SyncEngine } from '../../src/sync/engine';
import { ablage, ladeAblage, merkeAblage } from '../../src/ui/lassoAblage';
import { setupHarness, type Harness } from './syncHelpers';

// Alles hier ist erfunden. Die Engines sind echt (fake-indexeddb) oder kleine Fakes mit Zählern.

const INHALT: AblageInhalt = {
  pfad: '07 Anhänge/Notizbuch/2026/2026-10-29 Tag.svg',
  striche: [
    { id: 's1', tool: 'kugel', color: 'blau', widthMm: 0.2, t: 1000, w: 1.2, pts: [{ x: 1, y: 2, w: 1.2 }, { x: 3, y: 4, w: 1.2 }] },
    { id: 's2', tool: 'fueller', color: 'schwarz', widthMm: 0.4, t: 1001, w: 1.9, pts: [{ x: 5, y: 6, w: 0.4 }, { x: 7, y: 8, w: 2.6 }] },
  ],
  felder: ['notizen', 'frei'],
  bestaetigt: [{ wort: 'Probe', zeile: 'Probe Muster', striche: ['s1'] }],
};

let h: Harness;

beforeEach(async () => {
  h = await setupHarness();
  ablage.value = null;
});
afterEach(() => h.dispose());

test('ablageText and ablageAus give back the same content', () => {
  expect(ablageAus(ablageText(INHALT))).toEqual(INHALT);
});

test('ablageAus gives null for anything broken or foreign', () => {
  const gut = JSON.parse(ablageText(INHALT));
  const kaputt = [null, undefined, '', 'kein json', '[]', JSON.stringify({ ...gut, v: 2 }), JSON.stringify({ ...gut, pfad: '' }),
    JSON.stringify({ ...gut, striche: [] }), JSON.stringify({ ...gut, felder: ['notizen'] }),
    JSON.stringify({ ...gut, striche: [{ ...gut.striche[0], tool: 'pinsel' }, gut.striche[1]] }),
    JSON.stringify({ ...gut, striche: [{ ...gut.striche[0], color: 'lila' }, gut.striche[1]] }),
    JSON.stringify({ ...gut, striche: [{ ...gut.striche[0], t: null }, gut.striche[1]] }),
    JSON.stringify({ ...gut, striche: [{ ...gut.striche[0], pts: [] }, gut.striche[1]] }),
    JSON.stringify({ ...gut, striche: [gut.striche[0], { ...gut.striche[1], id: 's1' }] }),
    JSON.stringify({ ...gut, bestaetigt: [{ wort: 'Probe', zeile: 'Probe', striche: [] }] })];
  for (const text of kaputt) expect(ablageAus(text as string | null | undefined), String(text)).toBeNull();
});

test('ablageAus takes a copy of any size: 6000 strokes come back', () => {
  const striche = Array.from({ length: 6000 }, (_, i) => ({ ...INHALT.striche[0], id: `g${i}` }));
  const gross: AblageInhalt = { ...INHALT, striche, felder: striche.map(() => 'notizen'), bestaetigt: [] };
  expect(ablageAus(ablageText(gross))).toEqual(gross);
});

test('ablageAus keeps only the known fields', () => {
  const gut = JSON.parse(ablageText(INHALT));
  gut.extra = 1;
  gut.striche[0].extra = 2;
  gut.striche[0].pts[0].extra = 3;
  gut.bestaetigt[0].extra = 4;
  expect(ablageAus(JSON.stringify(gut))).toEqual(INHALT);
});

test('readAblage is null until writeAblage, then gives the text back', async () => {
  expect(await h.e.readAblage()).toBeNull();
  await h.e.writeAblage('x');
  expect(await h.e.readAblage()).toBe('x');
});

test('an engine that only reads keeps no Ablage', async () => {
  const nurLesen = new SyncEngine({ client: h.fake, store: h.store, device: 'iPad', readOnly: true });
  await nurLesen.writeAblage('x');
  expect(await h.store.getAll('meta')).toEqual([]);
  expect(await nurLesen.readAblage()).toBeNull();
});

function falsche(text: string | null) {
  const e = { gelesen: 0, geschrieben: [] as string[], async readAblage() { e.gelesen++; return text; }, async writeAblage(t: string) { e.geschrieben.push(t); } };
  return e;
}

test('ladeAblage reads once per engine and again for another engine', async () => {
  const a = falsche(ablageText(INHALT));
  const andere = { ...INHALT, pfad: 'andere.svg' };
  const b = falsche(ablageText(andere));
  await ladeAblage(a);
  await ladeAblage(a);
  expect(a.gelesen).toBe(1);
  expect(ablage.value).toEqual(INHALT);
  await ladeAblage(b);
  expect(b.gelesen).toBe(1);
  expect(ablage.value).toEqual(andere);
});

test('merkeAblage shows the copy at once and stores it', async () => {
  const e = falsche(null);
  const fertig = merkeAblage(e, INHALT);
  expect(ablage.value).toEqual(INHALT);
  await fertig;
  expect(e.geschrieben).toEqual([ablageText(INHALT)]);
});

test('a failing write keeps the copy in the signal', async () => {
  const e = { async writeAblage() { throw new Error('voll'); } };
  await merkeAblage(e, INHALT);
  expect(ablage.value).toEqual(INHALT);
});

test('a late answer does not overwrite what merkeAblage set meanwhile', async () => {
  let antwort: (t: string | null) => void = () => undefined;
  const spaet = { readAblage: () => new Promise<string | null>((r) => { antwort = r; }) };
  const laden = ladeAblage(spaet);
  await merkeAblage(falsche(null), INHALT);
  antwort(null);
  await laden;
  expect(ablage.value).toEqual(INHALT);
});

test('a broken stored Ablage counts as none', async () => {
  await ladeAblage(falsche('kaputt'));
  expect(ablage.value).toBeNull();
});

test('a copied highlight survives the store, a highlight in ink colour does not', async () => {
  const marker = { id: 'm1', tool: 'textmarker' as const, color: 'rosa' as const, widthMm: 4.5, t: 1002, w: 27, pts: [{ x: 1, y: 2, w: 27 }, { x: 30, y: 2, w: 27 }] };
  const mitMarker: AblageInhalt = { ...INHALT, striche: [...INHALT.striche, marker], felder: ['notizen', 'frei', 'notizen'] };
  await merkeAblage(h.e, mitMarker);
  ablage.value = null;
  await ladeAblage(h.e);
  const geladen = ((): AblageInhalt | null => ablage.value)();
  expect(geladen).toEqual(mitMarker);
  expect(geladen?.striche[2]).toMatchObject({ tool: 'textmarker', color: 'rosa' });

  const gut = JSON.parse(ablageText(mitMarker));
  const kaputt = [
    { ...gut.striche[2], color: 'schwarz' }, // Textmarker in Tintenfarbe
    { ...gut.striche[0], color: 'gelb' }, // Kugelschreiber in Markerfarbe
    { ...gut.striche[1], tool: 'bleistift', color: 'blau' }, // Bleistift nur grau
  ];
  for (const s of kaputt) {
    const text = JSON.stringify({ ...gut, striche: [gut.striche[0], gut.striche[1], s] });
    expect(ablageAus(text), JSON.stringify(s)).toBeNull();
  }
  expect(ablageAus(JSON.stringify({ ...gut, striche: [{ ...gut.striche[0], tool: 'bleistift', color: 'grau' }, gut.striche[1], gut.striche[2]] }))).not.toBeNull();
});
