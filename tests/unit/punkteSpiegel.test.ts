import { expect, test, vi } from 'vitest';
import { PUNKTE_PATH } from '../../src/lib/filenames';
import { setzePunkt } from '../../src/lib/punkte';
import { onNoteWrite } from '../../src/ui/noteQueue';
import { setzeInListe, spiegleInsBriefing } from '../../src/ui/punkteSpiegel';
import { LISTE } from './punkteHelpers';
import { setupHarness } from './syncHelpers';

// Ein Haken gilt in der Liste der offenen Punkte und im Briefing. Hier die beiden Funktionen mit einer erfundenen Engine, die Dateien im
// Speicher hält, zuletzt einmal mit der echten. Den Weg aus der Karte prüft briefingCard.test.ts. Alles ist erfunden.

const TAG = '2027-01-04';
const NOTIZ_PFAD = '05 Daily Notes/2027-01-04.md';
/** Die ersten zwei Punkte teilen sich ihre Quelle, nur `punkt:` sagt, welcher gemeint ist. */
const NOTIZ = [
  '# 2027-01-04',
  '',
  '## Morgenbriefing (automatisch)',
  '',
  '**Fällig**',
  '- [ ] Dach messen (22.12., Beispielhaus) %%quelle:[[2026-12-22]] punkt:9c0d1e2f ob:ab12%%',
  '- [ ] Liste A einspielen (22.12., Musterplanung) %%quelle:[[2026-12-22]] punkt:5e6f7a8b%%',
  '- [ ] Muster anrufen %%ob:cd34%%',
  '',
].join('\n');

type Antwort = { text: string | null; unknown: boolean };

/** Eine Engine, die nur kann, was der Spiegel braucht. `gemeldet` sammelt die Pfade, die `announceNoteWrite` meldet. */
function falscheEngine() {
  const dateien: Record<string, string> = { [PUNKTE_PATH]: LISTE, [NOTIZ_PFAD]: NOTIZ };
  const engine = {
    readOnly: false,
    lookupFresh: vi.fn(async (path: string): Promise<Antwort> => ({ text: dateien[path] ?? null, unknown: false })),
    write: vi.fn(async (path: string, text: string, _kind: 'md' | 'svg'): Promise<void> => {
      dateien[path] = text;
    }),
  };
  const gemeldet: string[] = [];
  onNoteWrite(engine, (path) => gemeldet.push(path));
  return { engine, dateien, gemeldet };
}

test('setzeInListe changes only that point in the list, back and forth, and the app hears of every write', async () => {
  const { engine, dateien, gemeldet } = falscheEngine();
  expect(await setzeInListe(engine, '5e6f7a8b', { erledigt: true })).toBe('geschrieben');
  expect(dateien).toEqual({ [NOTIZ_PFAD]: NOTIZ, [PUNKTE_PATH]: LISTE.replace('- [ ] Liste A', '- [x] Liste A') });
  expect(await setzeInListe(engine, '5e6f7a8b', { erledigt: false })).toBe('geschrieben');
  expect(dateien[PUNKTE_PATH]).toBe(LISTE);
  expect(await setzeInListe(engine, '1a2b3c4d', { bleibt: true })).toBe('geschrieben');
  expect(dateien[PUNKTE_PATH]).toBe(LISTE.replace('frist:2026-12-14%%', 'frist:2026-12-14 bleibt%%'));
  expect(engine.write.mock.calls.map(([, , kind]) => kind)).toEqual(['md', 'md', 'md']);
  expect(gemeldet).toEqual([PUNKTE_PATH, PUNKTE_PATH, PUNKTE_PATH]);
});

test('spiegleInsBriefing changes only the line with the id in the note of that day, and the app hears of the note', async () => {
  const { engine, dateien, gemeldet } = falscheEngine();
  await spiegleInsBriefing(engine, TAG, '5e6f7a8b', true);
  expect(dateien).toEqual({ [PUNKTE_PATH]: LISTE, [NOTIZ_PFAD]: NOTIZ.replace('- [ ] Liste A', '- [x] Liste A') });
  await spiegleInsBriefing(engine, TAG, '5e6f7a8b', false);
  expect(dateien[NOTIZ_PFAD]).toBe(NOTIZ);
  expect(gemeldet).toEqual([NOTIZ_PFAD, NOTIZ_PFAD]);
});

test('a point that already stands like that is not written again', async () => {
  const { engine, gemeldet } = falscheEngine();
  expect(await setzeInListe(engine, '5e6f7a8b', { erledigt: false })).toBe('nichts');
  await spiegleInsBriefing(engine, TAG, '5e6f7a8b', false);
  expect(engine.write).not.toHaveBeenCalled();
  expect(gemeldet).toEqual([]);
});

/** Was im Weg stehen kann, und was `setzeInListe` dann sagt. */
const HINDERNISSE: [string, 'nichts' | 'fehler', (f: ReturnType<typeof falscheEngine>, path: string) => void][] = [
  ['the file is missing', 'nichts', (f, path) => void delete f.dateien[path]],
  ['the point is not in it', 'nichts', (f, path) => void (f.dateien[path] = f.dateien[path].replace('punkt:5e6f7a8b', 'punkt:ffffffff'))],
  ['there is no network and no copy', 'fehler', (f) => void f.engine.lookupFresh.mockResolvedValue({ text: null, unknown: true })],
  ['it can not be read', 'fehler', (f) => void f.engine.lookupFresh.mockRejectedValue(new TypeError('kein UTF-8'))],
  ['it can not be written', 'fehler', (f) => void f.engine.write.mockRejectedValue(new Error('nicht zu vereinen'))],
  ['the window only reads', 'fehler', (f) => void (f.engine.readOnly = true)],
];

test.each(HINDERNISSE)('when %s the answer is %s, nothing changes, nobody hears of it, and nothing is thrown', async (_fall, ergebnis, stelle) => {
  const f = falscheEngine();
  for (const path of [PUNKTE_PATH, NOTIZ_PFAD]) stelle(f, path);
  const vorher = { ...f.dateien };
  expect(await setzeInListe(f.engine, '5e6f7a8b', { erledigt: true })).toBe(ergebnis);
  expect(await spiegleInsBriefing(f.engine, TAG, '5e6f7a8b', true)).toBeUndefined();
  expect(f.dateien).toEqual(vorher);
  expect(f.gemeldet).toEqual([]);
});

test('changes right after each other reach the list in their order, each from the result of the one before', async () => {
  const { engine, dateien } = falscheEngine();
  let weiter!: () => void;
  const gate = new Promise<void>((resolve) => (weiter = resolve));
  // Das erste Lesen dauert. Überholten die anderen es, bliebe der zurückgenommene Haken stehen, und der dritte ginge verloren.
  engine.lookupFresh.mockImplementationOnce(async (path) => {
    const text = dateien[path];
    await gate;
    return { text, unknown: false };
  });
  const alle = [
    setzeInListe(engine, '5e6f7a8b', { erledigt: true }),
    setzeInListe(engine, '5e6f7a8b', { erledigt: false }),
    setzeInListe(engine, '3a4b5c6d', { erledigt: true }),
  ];
  setTimeout(weiter);
  expect(await Promise.all(alle)).toEqual(['geschrieben', 'geschrieben', 'geschrieben']);
  expect(dateien[PUNKTE_PATH]).toBe(LISTE.replace('- [ ] Plan B', '- [x] Plan B'));
});

test('the write follows the read at once, nobody else gets a turn in between', async () => {
  const dateien: Record<string, string> = { [PUNKTE_PATH]: LISTE, [NOTIZ_PFAD]: NOTIZ };
  // Liest jemand anderes die Datei neu, bevor geschrieben ist, gilt für die Engine dessen Stand als Ausgangspunkt, und was die Routine
  // inzwischen geändert hat, würde überschrieben. `dazwischen` ist wahr, sobald nach der Antwort etwas anderes an der Reihe war.
  let dazwischen = false;
  const beimSchreiben: boolean[] = [];
  const engine = {
    readOnly: false,
    lookupFresh(path: string): Promise<Antwort> {
      dazwischen = false;
      const antwort = Promise.resolve({ text: dateien[path], unknown: false });
      void antwort.then(() => queueMicrotask(() => (dazwischen = true)));
      return antwort;
    },
    async write(path: string, text: string): Promise<void> {
      beimSchreiben.push(dazwischen);
      dateien[path] = text;
    },
  };
  expect(await setzeInListe(engine, '5e6f7a8b', { erledigt: true })).toBe('geschrieben');
  await spiegleInsBriefing(engine, TAG, '5e6f7a8b', true);
  expect(beimSchreiben).toEqual([false, false]);
});

test('with the real engine a tick made offline goes up later, and a file that is not there never appears', async () => {
  const h = await setupHarness();
  try {
    expect(await setzeInListe(h.e, '5e6f7a8b', { erledigt: true })).toBe('nichts'); // die Routine hat noch keine Liste geschrieben
    h.fake.files[PUNKTE_PATH] = { text: LISTE, sha: 's1' };
    await h.e.read(PUNKTE_PATH);
    h.fake.offline = true;
    expect(await setzeInListe(h.e, '5e6f7a8b', { erledigt: true })).toBe('geschrieben');
    await spiegleInsBriefing(h.e, TAG, '5e6f7a8b', true); // die Notiz liegt nicht auf dem Gerät, und das Netz fehlt
    h.fake.offline = false;
    await spiegleInsBriefing(h.e, TAG, '5e6f7a8b', true); // auf GitHub gibt es sie auch nicht
    await h.e.flush();
    expect(Object.keys(h.fake.files)).toEqual([PUNKTE_PATH]);
    expect(h.fake.files[PUNKTE_PATH].text).toBe(setzePunkt(LISTE, '5e6f7a8b', { erledigt: true }));
    h.e.close(); // die App hat die Engine ersetzt
    expect(await setzeInListe(h.e, '5e6f7a8b', { erledigt: false })).toBe('fehler');
  } finally {
    await h.dispose();
  }
});
