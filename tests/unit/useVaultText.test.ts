import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, test, vi } from 'vitest';
import type { SyncEngine } from '../../src/sync/engine';
import { announceNoteWrite } from '../../src/ui/noteQueue';
import { OHNE_NETZ, UNLESBAR, useVaultText } from '../../src/ui/useVaultText';

// Der Haken `useVaultText` mit einer erfundenen Engine: Hier lässt sich zählen, wie oft gelesen wird, und eine Änderung von einem
// anderen Gerät auslösen.

const PFAD = '07 Anhänge/Notizbuch/2027/Sperren IB 2027 Excel.csv';
const ANDERER = '07 Anhänge/Notizbuch/2027/Sperren IB 2027.csv';

function fakeEngine(text: string | null = 'a') {
  const listeners = new Set<(paths: string[]) => void>();
  const engine = {
    read: vi.fn(async (_path: string): Promise<string | null> => text),
    lookup: vi.fn(async (_path: string): Promise<{ text: string | null; unknown: boolean }> => ({ text, unknown: false })),
    addRemoteChangeListener: vi.fn((listener: (paths: string[]) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
  };
  const change = (...paths: string[]) => listeners.forEach((listener) => listener(paths));
  return { engine, change, as: engine as unknown as SyncEngine };
}

function Text(props: { engine: SyncEngine; path: string; ohneNetz?: boolean }) {
  const text = useVaultText(props.engine, props.path, props.ohneNetz ? { ohneNetz: true } : undefined);
  return h('p', { id: 'text' }, text === UNLESBAR ? 'UNLESBAR' : text === OHNE_NETZ ? 'OHNE_NETZ' : String(text));
}

const hosts: HTMLElement[] = [];

/** Zeichnet den Text; `act` führt dabei auch die Effekte des Haken aus. */
function mount(engine: SyncEngine, path = PFAD, ohneNetz = false): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  act(() => render(h(Text, { engine, path, ohneNetz }), host));
  return host;
}

/** Lässt die schon fälligen Versprechen laufen. */
const settle = () => act(async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
});

const shown = (host: HTMLElement) => host.querySelector('#text')!.textContent;

/** Eine Antwort der Engine, die erst kommt, wenn der Test sie gibt. */
function later() {
  let answer!: (text: string | null) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<string | null>((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  return { promise, answer, fail };
}

afterEach(() => {
  for (const host of hosts.splice(0)) {
    render(null, host);
    host.remove();
  }
});

test('bis zur ersten Antwort undefined, dann der Text', async () => {
  const { engine, as } = fakeEngine();
  const next = later();
  engine.read.mockImplementationOnce(() => next.promise);
  const host = mount(as);
  expect(shown(host)).toBe('undefined');
  next.answer('Kopf\r\nZeile\r\n');
  await settle();
  expect(shown(host)).toBe('Kopf\r\nZeile\r\n');
  expect(engine.read).toHaveBeenCalledWith(PFAD);
});

test('ohne Datei null', async () => {
  const { as } = fakeEngine(null);
  const host = mount(as);
  await settle();
  expect(shown(host)).toBe('null');
});

test('wirft read, ist der Text UNLESBAR (nicht null wie ohne Datei) und kein Fehler bleibt unbehandelt', async () => {
  const unhandled = vi.fn();
  process.on('unhandledRejection', unhandled);
  try {
    const { engine, as } = fakeEngine();
    engine.read.mockImplementation(async () => {
      throw new Error('kein UTF-8');
    });
    const host = mount(as);
    await settle();
    // Der Fehler des Versprechens meldet sich erst nach einem Durchgang der Ereignisschleife.
    await new Promise((resolve) => setImmediate(resolve));
    expect(shown(host)).toBe('UNLESBAR');
    expect(unhandled).not.toHaveBeenCalled();
    // Die Engine merkt sich dafür null: Eine Seite, die danach aufgeht, beginnt damit, bis ihre eigene Anfrage antwortet.
    engine.read.mockImplementation(() => later().promise);
    expect(shown(mount(as))).toBe('null');
  } finally {
    process.off('unhandledRejection', unhandled);
  }
});

test('liest neu bei einer fremden Änderung des eigenen Pfads, auch in NFD gemeldet, nicht bei anderen Pfaden', async () => {
  const { engine, change, as } = fakeEngine('a');
  const host = mount(as);
  await settle();
  expect(engine.read).toHaveBeenCalledTimes(1);
  act(() => change(ANDERER));
  await settle();
  expect(engine.read).toHaveBeenCalledTimes(1);
  engine.read.mockResolvedValueOnce('b');
  act(() => change(PFAD.normalize('NFD')));
  await settle();
  expect(engine.read).toHaveBeenCalledTimes(2);
  expect(engine.read).toHaveBeenLastCalledWith(PFAD);
  expect(shown(host)).toBe('b');
});

test('ein zerlegt gegebener Pfad wird in NFC gelesen und gemeldet', async () => {
  const { engine, change, as } = fakeEngine('a');
  mount(as, PFAD.normalize('NFD'));
  await settle();
  expect(engine.read).toHaveBeenLastCalledWith(PFAD);
  act(() => change(PFAD));
  act(() => announceNoteWrite(as, PFAD));
  await settle();
  expect(engine.read).toHaveBeenCalledTimes(3);
});

test('liest neu nach announceNoteWrite für den eigenen Pfad, nicht für andere Pfade', async () => {
  const { engine, as } = fakeEngine('a');
  const host = mount(as);
  await settle();
  act(() => announceNoteWrite(as, ANDERER));
  await settle();
  expect(engine.read).toHaveBeenCalledTimes(1);
  engine.read.mockResolvedValueOnce('neu geschrieben');
  act(() => announceNoteWrite(as, PFAD));
  await settle();
  expect(engine.read).toHaveBeenCalledTimes(2);
  expect(shown(host)).toBe('neu geschrieben');
});

test('nach dem Abbau liest der Haken nicht mehr neu', async () => {
  const { engine, change, as } = fakeEngine('a');
  const host = mount(as);
  await settle();
  act(() => render(null, host));
  act(() => change(PFAD));
  act(() => announceNoteWrite(as, PFAD));
  await settle();
  expect(engine.read).toHaveBeenCalledTimes(1);
});

test('eine spätere Antwort einer früheren Anfrage ersetzt die neuere nicht', async () => {
  const { engine, change, as } = fakeEngine('a');
  const slow = later();
  const fast = later();
  engine.read.mockImplementationOnce(() => slow.promise).mockImplementationOnce(() => fast.promise);
  const host = mount(as);
  act(() => change(PFAD));
  fast.answer('neu');
  await settle();
  expect(shown(host)).toBe('neu');
  slow.answer('alt');
  await settle();
  expect(shown(host)).toBe('neu');
  // Auch die Engine merkt sich die neuere: Eine Seite, die jetzt aufgeht, beginnt damit.
  engine.read.mockImplementation(() => later().promise);
  expect(shown(mount(as))).toBe('neu');
});

test('eine zweite Seite beginnt mit der letzten Antwort und zeigt dann ihre eigene', async () => {
  const { engine, as } = fakeEngine('a');
  mount(as);
  await settle();
  const next = later();
  engine.read.mockImplementationOnce(() => next.promise);
  const host = mount(as);
  expect(shown(host)).toBe('a');
  next.answer('b');
  await settle();
  expect(shown(host)).toBe('b');
});

test('eine andere Engine und ein anderer Pfad beginnen mit undefined, nach einer fehlenden Datei beginnt die nächste mit null', async () => {
  const first = fakeEngine('a');
  mount(first.as);
  await settle();
  const other = fakeEngine('x');
  other.engine.read.mockImplementation(() => later().promise);
  expect(shown(mount(other.as))).toBe('undefined');
  first.engine.read.mockImplementation(() => later().promise);
  expect(shown(mount(first.as, ANDERER))).toBe('undefined');

  const missing = fakeEngine(null);
  mount(missing.as);
  await settle();
  missing.engine.read.mockImplementation(() => later().promise);
  expect(shown(mount(missing.as))).toBe('null');
});

test('mit ohneNetz: ohne Netz und ohne Datei auf dem Gerät kommt OHNE_NETZ, mit dem Netz der Text', async () => {
  const { engine, as } = fakeEngine();
  engine.lookup.mockResolvedValueOnce({ text: null, unknown: true }).mockResolvedValueOnce({ text: 'Muster', unknown: false });
  const host = mount(as, PFAD, true);
  await settle();
  expect(shown(host)).toBe('OHNE_NETZ');
  act(() => {
    window.dispatchEvent(new Event('online'));
  });
  await settle();
  expect(shown(host)).toBe('Muster');
  expect(engine.read).not.toHaveBeenCalled();
});

test('mit ohneNetz: eine Datei, die es noch nicht gibt, kommt von selbst, und danach fragt niemand mehr', async () => {
  const { engine, as } = fakeEngine();
  engine.lookup.mockResolvedValueOnce({ text: null, unknown: false }).mockResolvedValueOnce({ text: null, unknown: false });
  const host = mount(as, PFAD, true);
  await settle();
  expect(shown(host)).toBe('null');
  const inDenVordergrund = async () => {
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await settle();
  };
  await inDenVordergrund(); // noch nicht da
  expect(shown(host)).toBe('null');
  await inDenVordergrund();
  expect(shown(host)).toBe('a');
  await inDenVordergrund();
  expect(engine.lookup).toHaveBeenCalledTimes(3);
});

test('mit ohneNetz: dass es die Datei nicht gibt, bleibt stehen, wenn ein neuer Versuch scheitert, und der nächste zählt wieder', async () => {
  const { engine, as } = fakeEngine();
  engine.lookup
    .mockResolvedValueOnce({ text: null, unknown: false })
    .mockResolvedValueOnce({ text: null, unknown: true })
    .mockRejectedValueOnce(Object.assign(new Error('Server Error'), { status: 500 }));
  const host = mount(as, PFAD, true);
  await settle();
  const versuch = async () => {
    act(() => void window.dispatchEvent(new Event('online')));
    await settle();
    return shown(host);
  };
  expect(await versuch()).toBe('null'); // ohne Netz
  expect(await versuch()).toBe('null'); // ein Fehler am Server
  expect(await versuch()).toBe('a');
});

test('mit ohneNetz: kommt die Datei später und ist kein UTF-8, ist der Text UNLESBAR', async () => {
  const { engine, as } = fakeEngine();
  engine.lookup.mockResolvedValueOnce({ text: null, unknown: false }).mockRejectedValueOnce(new TypeError('The encoded data was not valid for encoding utf-8'));
  const host = mount(as, PFAD, true);
  await settle();
  act(() => void window.dispatchEvent(new Event('online')));
  await settle();
  expect(shown(host)).toBe('UNLESBAR');
});

test('ohne die Wahl bleibt es null wie bisher', async () => {
  const { engine, as } = fakeEngine();
  engine.lookup.mockResolvedValue({ text: null, unknown: true });
  engine.read.mockResolvedValue(null);
  const host = mount(as);
  await settle();
  expect(shown(host)).toBe('null');
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await settle();
  expect(engine.read).toHaveBeenCalledTimes(1);
});

test('ohne Netz, aber mit der Datei auf dem Gerät kommt ihr Text', async () => {
  const { engine, as } = fakeEngine();
  engine.lookup.mockResolvedValue({ text: 'Muster', unknown: false });
  const host = mount(as, PFAD, true);
  await settle();
  expect(shown(host)).toBe('Muster');
});
