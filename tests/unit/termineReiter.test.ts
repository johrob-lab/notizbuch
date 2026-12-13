import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, test, vi } from 'vitest';
import { GEBURTSTAGE_PATH, TERMINE_PATH } from '../../src/lib/filenames';
import type { SyncEngine } from '../../src/sync/engine';
import { TermineReiter } from '../../src/ui/handy/TermineReiter';

// Der Reiter „Termine“ mit einer erfundenen Engine, die je Pfad antwortet. Jeder Test nimmt eine neue Engine, weil die App
// die letzte Antwort je Engine merkt.

type Antwort = { text: string | null; unknown: boolean };

function fakeEngine(antworten: Record<string, Antwort>) {
  const engine = {
    read: vi.fn(async () => null),
    lookup: vi.fn(async (path: string): Promise<Antwort> => antworten[path] ?? { text: null, unknown: false }),
    addRemoteChangeListener: vi.fn(() => () => {}),
  };
  return engine as unknown as SyncEngine;
}

const hosts: HTMLElement[] = [];
const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });

async function mount(engine: SyncEngine, heute: string): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  act(() => render(h(TermineReiter, { engine, heute }), host));
  await settle();
  return host;
}

afterEach(() => {
  for (const host of hosts.splice(0)) {
    render(null, host);
    host.remove();
  }
});

const TERMINE = [
  '- 2026-10-29 14:00 bis 15:00 | Runde Werkstatt | Raum 1 | Outlook',
  '- 2026-10-30 ganztägig | Schulung Beispiel | | Outlook',
].join('\n');

test('zeigt Heute und Morgen mit Zeit, Titel, Ort, ganztägig und Geburtstag', async () => {
  const engine = fakeEngine({
    [TERMINE_PATH]: { text: TERMINE, unknown: false },
    [GEBURTSTAGE_PATH]: { text: '- 2026-10-30 | Erika Muster | Geburtstag | Google', unknown: false },
  });
  const host = await mount(engine, '2026-10-29');
  expect([...host.querySelectorAll('h2')].map((x) => x.textContent)).toEqual(['Heute', 'Morgen']);
  const text = host.textContent ?? '';
  expect(text).toContain('14:00 bis 15:00');
  expect(text).toContain('Runde Werkstatt');
  expect(text).toContain('Raum 1');
  expect(text).toContain('ganztägig');
  expect(text).toContain('Schulung Beispiel');
  expect(text).toContain('🎂 Erika Muster');
});

test('ohne Netz steht genau der feste Satz', async () => {
  const engine = fakeEngine({ [TERMINE_PATH]: { text: null, unknown: true } });
  const host = await mount(engine, '2026-10-29');
  expect(host.textContent).toBe('Termine: ohne Netz nicht geladen');
});

test('fehlende Datei und keine Geburtstage: Keine Termine', async () => {
  const engine = fakeEngine({});
  const host = await mount(engine, '2026-10-29');
  expect(host.textContent).toBe('Keine Termine');
});

test('am nächsten Tag heißt Morgen jetzt Heute und der alte Tag fehlt', async () => {
  const engine = fakeEngine({ [TERMINE_PATH]: { text: TERMINE, unknown: false } });
  const host = await mount(engine, '2026-10-29');
  act(() => render(h(TermineReiter, { engine, heute: '2026-10-30' }), host));
  await settle();
  expect([...host.querySelectorAll('h2')].map((x) => x.textContent)).toEqual(['Heute']);
  expect(host.textContent).toContain('Schulung Beispiel');
  expect(host.textContent).not.toContain('Runde Werkstatt');
});

test('der Ort steht ohne Leerzeichen in seinem eigenen span', async () => {
  const engine = fakeEngine({
    [TERMINE_PATH]: { text: '- 2026-10-29 14:00 bis 15:00 | Runde Werkstatt | Musterraum | Outlook', unknown: false },
  });
  const host = await mount(engine, '2026-10-29');
  const ort = host.querySelector('li span.ort');
  expect(ort?.textContent).toBe('Musterraum');
  expect(host.querySelector('li')?.textContent).toBe('14:00 bis 15:00 Runde Werkstatt Musterraum');
});

test('solange die Termine laden, steht Termine werden geladen …', async () => {
  const engine = {
    read: vi.fn(async () => null),
    lookup: vi.fn(() => new Promise<Antwort>(() => {})), // antwortet nie
    addRemoteChangeListener: vi.fn(() => () => {}),
  } as unknown as SyncEngine;
  const host = await mount(engine, '2026-10-29');
  expect(host.textContent).toBe('Termine werden geladen …');
});
