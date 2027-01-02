import { h, render, type ComponentChild } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { appendErgaenzung } from '../../src/lib/dailyNote';
import { PUNKTE_PATH } from '../../src/lib/filenames';
import { setzePunkt } from '../../src/lib/punkte';
import type { SyncEngine } from '../../src/sync/engine';
import { BriefingCard } from '../../src/ui/BriefingCard';
import { onNoteWrite } from '../../src/ui/noteQueue';
import { setzeInListe, spiegleInsBriefing } from '../../src/ui/punkteSpiegel';
import { useVaultText } from '../../src/ui/useVaultText';
import { LISTE, NEU_GESCHRIEBEN } from './punkteHelpers';
import { setupHarness, until, type FakeClient, type Harness } from './syncHelpers';

// Ein Haken gilt in der Liste der offenen Punkte und im Briefing. Hier die beiden Funktionen mit einer erfundenen Engine, die Dateien im
// Speicher hält, danach mit der echten und offenen Ansichten. Den Weg aus der Karte prüft briefingCard.test.ts. Alles ist erfunden.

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
    peek: vi.fn(async (path: string): Promise<string | null> => dateien[path] ?? null),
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
  [
    'there is no network and no copy',
    'fehler',
    (f) => {
      f.engine.peek.mockResolvedValue(null);
      f.engine.lookupFresh.mockResolvedValue({ text: null, unknown: true });
    },
  ],
  [
    'it can not be read',
    'fehler',
    (f) => {
      f.engine.peek.mockRejectedValue(new TypeError('kein UTF-8'));
      f.engine.lookupFresh.mockRejectedValue(new TypeError('kein UTF-8'));
    },
  ],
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

// Einen neueren Stand, den `lookupFresh` von GitHub holt, meldet die Engine nicht: Eine offene Ansicht erfährt ihn nur von hier.
test.each([
  ['geschrieben', '5e6f7a8b', false],
  ['nichts', 'ffffffff', false],
  ['fehler', '5e6f7a8b', true],
] as const)('something new that came with the read is told once, also when the answer is %s', async (ergebnis, id, schreibenScheitert) => {
  const { engine, gemeldet } = falscheEngine(); // auf dem Gerät liegt noch LISTE
  engine.lookupFresh.mockResolvedValue({ text: NEU_GESCHRIEBEN, unknown: false });
  if (schreibenScheitert) engine.write.mockRejectedValue(new Error('nicht zu vereinen'));
  expect(await setzeInListe(engine, id, { erledigt: true })).toBe(ergebnis);
  expect(gemeldet).toEqual([PUNKTE_PATH]);
});

test('the same tick twice right after each other is told once: the second starts from what the first wrote', async () => {
  const { engine, gemeldet } = falscheEngine();
  const beide = [setzeInListe(engine, '5e6f7a8b', { erledigt: true }), setzeInListe(engine, '5e6f7a8b', { erledigt: true })];
  expect(await Promise.all(beide)).toEqual(['geschrieben', 'nichts']);
  expect(gemeldet).toEqual([PUNKTE_PATH]);
});

// Nur die Kennung im Marker zählt: Eine längere, die gleich beginnt, ist eine andere, und im Text ist es nur Text.
test.each([
  ['without the id', ''],
  ['with a longer id that begins the same', '- [ ] Anderer Punkt %%punkt:ffffffff0%%\n'],
  ['with the id only in the text', '- [ ] Notiz zu punkt:ffffffff %%ob:ef56%%\n'],
])('a briefing on the device %s is left alone: GitHub is not asked, and nobody hears anything', async (_fall, zeile) => {
  const { engine, dateien, gemeldet } = falscheEngine();
  dateien[NOTIZ_PFAD] = NOTIZ + zeile;
  // Auf GitHub liegt schon ein neueres Briefing mit dem Punkt. Dort fehlt ihm dann der Haken: Der Routine genügt der in der Liste.
  engine.lookupFresh.mockResolvedValue({ text: `${NOTIZ}- [ ] Neuer Punkt %%punkt:ffffffff%%\n`, unknown: false });
  await spiegleInsBriefing(engine, TAG, 'ffffffff', true);
  expect(engine.lookupFresh).not.toHaveBeenCalled();
  expect(engine.write).not.toHaveBeenCalled();
  expect(gemeldet).toEqual([]);
});

test('a view that throws when it is told changes nothing about the tick, and nothing is thrown', async () => {
  const { engine, dateien } = falscheEngine();
  onNoteWrite(engine, () => {
    throw new Error('Ansicht kaputt');
  });
  expect(await setzeInListe(engine, '5e6f7a8b', { erledigt: true })).toBe('geschrieben');
  expect(await spiegleInsBriefing(engine, TAG, '5e6f7a8b', true)).toBeUndefined();
  expect(dateien).toEqual({ [PUNKTE_PATH]: LISTE.replace('- [ ] Liste A', '- [x] Liste A'), [NOTIZ_PFAD]: NOTIZ.replace('- [ ] Liste A', '- [x] Liste A') });
});

test('the write follows the read at once, nobody else gets a turn in between', async () => {
  const dateien: Record<string, string> = { [PUNKTE_PATH]: LISTE, [NOTIZ_PFAD]: NOTIZ };
  // Liest jemand anderes die Datei neu, bevor geschrieben ist, gilt für die Engine dessen Stand als Ausgangspunkt, und was die Routine
  // inzwischen geändert hat, würde überschrieben. `dazwischen` ist wahr, sobald nach der Antwort etwas anderes an der Reihe war.
  let dazwischen = false;
  const beimSchreiben: boolean[] = [];
  const engine = {
    readOnly: false,
    peek: async (path: string) => dateien[path],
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

// ---------- Mit der echten Engine ----------

/** Eine offene Ansicht der Liste, sie liest mit `useVaultText`. */
function OffeneListe({ engine }: { engine: SyncEngine }) {
  const text = useVaultText(engine, PUNKTE_PATH, { ohneNetz: true });
  return h('pre', null, typeof text === 'string' ? text : '');
}

describe('with the real engine', () => {
  let harness: Harness;
  let fake: FakeClient;
  let e: SyncEngine;
  const hosts: HTMLElement[] = [];

  beforeEach(async () => {
    harness = await setupHarness();
    ({ fake, e } = harness);
  });
  afterEach(async () => {
    for (const host of hosts.splice(0)) {
      act(() => render(null, host));
      host.remove();
    }
    await harness.dispose();
  });

  /**
   * Öffnet eine Ansicht und wartet, bis sie `text` zeigt. Auf- und abgebaut wird in `act`: Die Uhr ist hier unecht, und ein Effekt, der
   * beim Aufräumen noch auf sie wartet, käme nie dran. Preact ließe danach auch in den nächsten Tests keinen mehr laufen.
   */
  async function oeffne(ansicht: ComponentChild, text: string): Promise<HTMLElement> {
    const host = document.createElement('div');
    document.body.append(host);
    hosts.push(host);
    act(() => render(ansicht, host));
    await vi.waitFor(() => expect(host.textContent).toContain(text));
    return host;
  }

  /** So alt ist der letzte Blick auf jede Datei danach, dass `lookupFresh` wieder bei GitHub nachsieht. */
  const spaeter = () => vi.setSystemTime(Date.now() + 31_000);

  /** Ein anderes Gerät oder die Routine schreibt die Datei. Die nächste Abfrage findet sie unter den geänderten. */
  function schreibtDort(path: string, text: string): void {
    fake.files[path] = { text, sha: 's2' };
    fake.head = 'h1';
    fake.changes = [path];
    spaeter();
  }

  test('a tick made offline goes up later, and a file that is not there never appears', async () => {
    expect(await setzeInListe(e, '5e6f7a8b', { erledigt: true })).toBe('nichts'); // die Routine hat noch keine Liste geschrieben
    fake.files[PUNKTE_PATH] = { text: LISTE, sha: 's1' };
    await e.read(PUNKTE_PATH);
    fake.offline = true;
    expect(await setzeInListe(e, '5e6f7a8b', { erledigt: true })).toBe('geschrieben');
    await spiegleInsBriefing(e, TAG, '5e6f7a8b', true); // die Notiz liegt nicht auf dem Gerät, und das Netz fehlt
    fake.offline = false;
    await spiegleInsBriefing(e, TAG, '5e6f7a8b', true); // auf GitHub gibt es sie auch nicht
    await e.flush();
    expect(Object.keys(fake.files)).toEqual([PUNKTE_PATH]);
    expect(fake.files[PUNKTE_PATH].text).toBe(setzePunkt(LISTE, '5e6f7a8b', { erledigt: true }));
    e.close(); // die App hat die Engine ersetzt
    expect(await setzeInListe(e, '5e6f7a8b', { erledigt: false })).toBe('fehler');
  });

  test('the open card shows what another device added to the note, also when the point already stands like that', async () => {
    fake.files[NOTIZ_PFAD] = { text: NOTIZ, sha: 's1' };
    await e.pollRemote();
    const karte = await oeffne(h(BriefingCard, { engine: e, day: TAG }), 'Dach messen');
    schreibtDort(NOTIZ_PFAD, appendErgaenzung(NOTIZ, 'Vom anderen Gerät', false));
    // Der Punkt steht im Briefing und hat schon keinen Haken. Mit einem, den es nicht hat, ginge es hier nicht mehr: Dann fragt der
    // Spiegel GitHub gar nicht erst und bringt auch nichts Neues mit (siehe den nächsten Test).
    await spiegleInsBriefing(e, TAG, '5e6f7a8b', false);
    expect(await harness.store.count('outbox')).toBe(0); // es gab nichts zu schreiben
    await e.pollRemote();
    expect(harness.remoteChanges).toEqual([]); // die Abfrage sagt nichts mehr: Die Kopie ist schon die neue
    await vi.waitFor(() => expect(karte.textContent).toContain('Vom anderen Gerät'));
  });

  test('a point the briefing does not have leaves the note alone, and what is new there comes with the next poll', async () => {
    fake.files[NOTIZ_PFAD] = { text: NOTIZ, sha: 's1' };
    await e.pollRemote();
    const karte = await oeffne(h(BriefingCard, { engine: e, day: TAG }), 'Dach messen');
    schreibtDort(NOTIZ_PFAD, appendErgaenzung(NOTIZ, 'Vom anderen Gerät', false));
    await spiegleInsBriefing(e, TAG, 'ffffffff', true);
    expect((await harness.store.get('files', NOTIZ_PFAD))?.text).toBe(NOTIZ);
    await e.pollRemote();
    expect(harness.remoteChanges).toEqual([[NOTIZ_PFAD]]); // die Kopie war noch die alte, darum meldet es die Abfrage
    await vi.waitFor(() => expect(karte.textContent).toContain('Vom anderen Gerät'));
  });

  test('ten ticks at points the briefing does not have hold up nothing: with a hanging network a tick in the card is stored after 2 s', async () => {
    fake.files[NOTIZ_PFAD] = { text: NOTIZ, sha: 's1' };
    const karte = await oeffne(h(BriefingCard, { engine: e, day: TAG }), 'Muster anrufen');
    spaeter();
    fake.hang.add('get'); // GitHub antwortet nicht mehr
    const anfragen = () => fake.log.filter((zeile) => zeile === `get ${NOTIZ_PFAD}`).length;
    const davor = anfragen();
    for (let i = 0; i < 10; i++) void spiegleInsBriefing(e, TAG, `0000000${i}`, true);
    karte.querySelector('input[aria-label="Muster anrufen"]')!.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => anfragen() > davor, 'die Frage nach dem neuesten Stand');
    await vi.advanceTimersByTimeAsync(2_000); // so lange wartet ein Haken in der Karte selbst auf GitHub
    await until(async () => (await harness.store.get('outbox', NOTIZ_PFAD)) !== undefined, 'der Haken in der Notiz');
    expect((await harness.store.get('outbox', NOTIZ_PFAD))?.text).toBe(NOTIZ.replace('- [ ] Muster', '- [x] Muster'));
    expect(anfragen() - davor).toBe(1); // die für den Haken in der Karte, keine für die zehn
  });

  test('a note that is not on the device yet is still fetched for the tick', async () => {
    fake.files[NOTIZ_PFAD] = { text: NOTIZ, sha: 's1' };
    await spiegleInsBriefing(e, TAG, '5e6f7a8b', true);
    expect((await harness.store.get('outbox', NOTIZ_PFAD))?.text).toBe(NOTIZ.replace('- [ ] Liste A', '- [x] Liste A'));
  });

  test('the open list shows what the routine wrote, also when the point is no longer in it', async () => {
    fake.files[PUNKTE_PATH] = { text: LISTE, sha: 's1' };
    await e.pollRemote();
    const liste = await oeffne(h(OffeneListe, { engine: e }), 'Dach messen');
    schreibtDort(PUNKTE_PATH, NEU_GESCHRIEBEN);
    expect(await setzeInListe(e, '9c0d1e2f', { erledigt: false })).toBe('nichts'); // „Dach messen“ ist inzwischen weg
    await e.pollRemote();
    expect(harness.remoteChanges).toEqual([]);
    await vi.waitFor(() => expect(liste.textContent).toBe(NEU_GESCHRIEBEN));
  });

  test('without anything new nobody hears of a tick that changes nothing, although GitHub was asked', async () => {
    fake.files[PUNKTE_PATH] = { text: LISTE, sha: 's1' };
    fake.files[NOTIZ_PFAD] = { text: NOTIZ, sha: 's1' };
    await e.read(PUNKTE_PATH);
    await e.read(NOTIZ_PFAD);
    const gemeldet: string[] = [];
    onNoteWrite(e, (path) => gemeldet.push(path));
    spaeter();
    expect(await setzeInListe(e, 'ffffffff', { erledigt: true })).toBe('nichts');
    // Im Briefing ein Punkt, der dort steht und schon keinen Haken hat: Nach einem, den es nicht hat, fragt der Spiegel nicht mehr.
    await spiegleInsBriefing(e, TAG, '5e6f7a8b', false);
    expect(fake.count('get')).toBe(4); // je einmal beim Öffnen und einmal vor dem Ändern
    expect(gemeldet).toEqual([]);
  });
});
