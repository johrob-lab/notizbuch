import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, test, vi } from 'vitest';
import type { SyncEngine } from '../../src/sync/engine';
import { VorbereitetCard } from '../../src/ui/VorbereitetCard';

// Die Handschrift der vorbereiteten Punkte auf der Notizseite mit einer erfundenen Engine. Der Weg durch den Browser ist Sache von
// tests/e2e/vorbereitet.spec.ts.

const BASE = '2026-10-29 0800 Thema';
const NOTIZ = ['# 2026-10-29', '', '## Besprechungen (vorbereitet)', '', '### 08:00 Thema', '- [ ] Liste prüfen', '- [ ] Muster anlegen', ''].join('\n');

function fakeEngine(readOnly: boolean) {
  const antwort = { text: NOTIZ as string | null, unknown: false };
  const engine = {
    readOnly,
    lookup: vi.fn(async (_path: string) => antwort),
    lookupFresh: vi.fn(async (_path: string) => antwort),
    write: vi.fn(async (_path: string, _neu: string, _art: string): Promise<void> => undefined),
    addRemoteChangeListener: vi.fn(() => () => undefined),
  };
  return { engine, as: engine as unknown as SyncEngine };
}

const hosts: HTMLElement[] = [];

afterEach(() => {
  for (const host of hosts.splice(0)) {
    render(null, host);
    host.remove();
  }
});

const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });

test('in einem Fenster, das nur liest, sind die Kästchen auf der Notizseite gesperrt und ein Klick schreibt nichts', async () => {
  const fake = fakeEngine(true);
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  act(() => render(h(VorbereitetCard, { engine: fake.as, base: BASE, seite: 1, rect: [0, 0, 600, 800] }), host));
  await settle();
  const kaestchen = [...host.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];
  expect(kaestchen).toHaveLength(2);
  expect(kaestchen.every((k) => k.disabled)).toBe(true);
  act(() => kaestchen[0].click());
  await settle();
  expect(fake.engine.write).not.toHaveBeenCalled();
  expect(kaestchen[0].getAttribute('aria-checked')).toBe('false');
});
