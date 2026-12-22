import { h, render } from 'preact';
import { afterEach, expect, test, vi } from 'vitest';
import { blattGeaendert, eigeneSchrift, useEigeneSchrift } from '../../src/handschrift/eigeneSchrift';
import { serializePage } from '../../src/ink/svg';
import type { Stroke } from '../../src/ink/types';
import { HANDSCHRIFT_PFAD } from '../../src/lib/filenames';
import { handschriftLayout } from '../../src/pages/layouts';
import type { SyncEngine } from '../../src/sync/engine';
import { bogen } from './handschriftStriche';

// Der Haken, der das Blatt „Eigene Handschrift“ liest (`useEigeneSchrift`), und die Meldungen der Seite des Blatts
// (`blattGeaendert`): Ein Strich auf dem Blatt gilt vor jedem Lesen, das vor ihm begann. Die Engine ist erfunden, jedes Lesen
// wartet auf die Antwort des Tests. Der Schalter ist aus: Gebaut wird nichts, gezählt wird trotzdem.

type Antwort = { text: string | null; unknown: boolean };

/** Eine Engine, die nur kann, was der Haken braucht. */
function fakeEngine() {
  const offen: ((antwort: Antwort) => void)[] = [];
  const zuhoerer = new Set<(paths: string[]) => void>();
  const engine = {
    peekLookup: vi.fn((_path: string) => new Promise<Antwort>((resolve) => offen.push(resolve))),
    addRemoteChangeListener: vi.fn((listener: (paths: string[]) => void) => {
      zuhoerer.add(listener);
      return () => zuhoerer.delete(listener);
    }),
  };
  return {
    as: engine as unknown as SyncEngine,
    /** Wie oft der Haken bisher gelesen hat. */
    gelesen: () => engine.peekLookup.mock.calls.length,
    /** Beantwortet das Lesen Nummer `n` (ab 0) und wartet, bis der Haken damit fertig ist. */
    async antworte(n: number, antwort: Antwort): Promise<void> {
      offen[n](antwort);
      await new Promise((resolve) => setTimeout(resolve));
    },
    /** Ein anderes Gerät hat das Blatt geändert. */
    fremdGeaendert: () => zuhoerer.forEach((listener) => listener([HANDSCHRIFT_PFAD])),
  };
}

function Haken({ engine }: { engine: SyncEngine }) {
  useEigeneSchrift(engine, false);
  return null;
}

const hosts: HTMLElement[] = [];

/** Startet den Haken und wartet auf sein erstes Lesen. */
async function starte(engine: ReturnType<typeof fakeEngine>): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  render(h(Haken, { engine: engine.as }), host);
  await vi.waitFor(() => expect(engine.gelesen()).toBe(1));
}

afterEach(() => {
  for (const host of hosts.splice(0)) {
    render(null, host);
    host.remove();
  }
});

/** Die Datei des Blatts mit diesen Strichen, wie die App sie schreibt. */
function blattText(striche: Stroke[]): string {
  const layout = handschriftLayout();
  return serializePage({ kind: 'handschrift', key: 'blatt', meta: {}, strokes: striche }, layout.fields, layout.background());
}

const anzahl = () => eigeneSchrift.stand.value.anzahl;

test('a stroke on the sheet wins over a read that began before it', async () => {
  const engine = fakeEngine();
  await starte(engine);
  blattGeaendert([bogen('a', 0)]);
  expect(anzahl()).toBe(1);
  // Erst jetzt kommt die Antwort des Lesens vom Start: Im Repo gibt es noch kein Blatt. Sie gilt nicht mehr.
  await engine.antworte(0, { text: null, unknown: false });
  expect(anzahl()).toBe(1);
});

test('a read that begins after a stroke on the sheet counts', async () => {
  const engine = fakeEngine();
  await starte(engine);
  await engine.antworte(0, { text: null, unknown: false });
  expect(anzahl()).toBe(0);
  blattGeaendert([bogen('a', 0)]);
  expect(anzahl()).toBe(1);
  // Danach ändert ein anderes Gerät das Blatt: Dieses Lesen begann nach dem Strich.
  engine.fremdGeaendert();
  expect(engine.gelesen()).toBe(2);
  await engine.antworte(1, { text: blattText([bogen('a', 0), bogen('b', 1)]), unknown: false });
  expect(anzahl()).toBe(2);
});
