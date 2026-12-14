import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, test, vi } from 'vitest';
import { GestureFilter } from '../../src/ink/gestures';
import { STALE_NOTICE } from '../../src/lib/briefingEdit';
import type { SyncEngine } from '../../src/sync/engine';
import { FAILED } from '../../src/ui/texts';
import { VorbereitetKnopf } from '../../src/ui/VorbereitetKnopf';

// Der Knopf „Vorbereitet (n)“ im Kopf einer Tabellenseite mit einer erfundenen Engine: Er zählt die offenen Aufgaben der Besprechung,
// öffnet und schließt die Karte mit den Punkten, und ein Haken darin schreibt die Tagesnotiz. Der Weg durch den Browser (Stift,
// Handballen, Lage über der Tabelle) ist Sache der Tests in tests/e2e/vorbereitet.spec.ts.

const PFAD = '05 Daily Notes/2026-10-29.md';
const BASE = '2026-10-29 0800 Thema';
const AUFGABE1 = '- [ ] Liste prüfen';
const AUFGABE2 = '- [ ] Muster anlegen';
const NOTIZ = ['# 2026-10-29', '', '## Besprechungen (vorbereitet)', '', '### 08:00 Thema', AUFGABE1, AUFGABE2, ''].join('\n');

type Antwort = { text: string | null; unknown: boolean };

/** Eine Engine, die nur kann, was der Knopf braucht. `stand.antwort` ist, was `lookup` und `lookupFresh` antworten. */
function fakeEngine(text: string | null = NOTIZ) {
  const stand: { antwort: Antwort } = { antwort: { text, unknown: false } };
  const listeners = new Set<(paths: string[]) => void>();
  const engine = {
    readOnly: false,
    lookup: vi.fn(async (_path: string): Promise<Antwort> => stand.antwort),
    lookupFresh: vi.fn(async (_path: string): Promise<Antwort> => stand.antwort),
    write: vi.fn(async (_path: string, neu: string, _art: string): Promise<void> => {
      stand.antwort = { text: neu, unknown: false };
    }),
    addRemoteChangeListener: vi.fn((listener: (paths: string[]) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
  };
  return { engine, stand, as: engine as unknown as SyncEngine };
}

const hosts: HTMLElement[] = [];

/** Zeichnet den Knopf; `act` führt dabei auch die Effekte aus. */
function mount(engine: SyncEngine): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  act(() => render(h(VorbereitetKnopf, { engine, base: BASE, filter: new GestureFilter() }), host));
  return host;
}

afterEach(() => {
  for (const host of hosts.splice(0)) {
    render(null, host);
    host.remove();
  }
});

/** Lässt die schon fälligen Versprechen laufen. */
const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });

const knopf = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('button[aria-expanded]');
const karte = (host: HTMLElement) => host.querySelector<HTMLElement>('section[aria-label="Vorbereitete Punkte"]');
const kaestchen = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];
const schliessen = (host: HTMLElement) => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Schließen');

test('der Knopf zählt die offenen Aufgaben und ist zu', async () => {
  const host = mount(fakeEngine().as);
  await settle();
  expect(knopf(host)?.textContent).toBe('Vorbereitet (2)');
  expect(knopf(host)?.getAttribute('aria-expanded')).toBe('false');
  expect(karte(host)).toBeNull();
});

test('ein Klick öffnet die Karte, Schließen, ein zweiter Klick und Escape schließen sie, der Fokus geht zurück an den Knopf', async () => {
  const host = mount(fakeEngine().as);
  await settle();

  act(() => knopf(host)!.click());
  expect(knopf(host)!.getAttribute('aria-expanded')).toBe('true');
  expect(karte(host)).not.toBeNull();
  expect(knopf(host)!.getAttribute('aria-controls')).toBe(karte(host)!.id);
  expect(kaestchen(host).map((k) => k.getAttribute('aria-label'))).toEqual(['Liste prüfen', 'Muster anlegen']);
  expect(kaestchen(host).map((k) => k.getAttribute('aria-checked'))).toEqual(['false', 'false']);
  expect(karte(host)!.contains(schliessen(host)!)).toBe(true);

  act(() => schliessen(host)!.click());
  expect(karte(host)).toBeNull();
  expect(knopf(host)!.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(knopf(host));

  act(() => knopf(host)!.click());
  expect(karte(host)).not.toBeNull();
  act(() => knopf(host)!.click());
  expect(karte(host)).toBeNull();
  expect(knopf(host)!.getAttribute('aria-expanded')).toBe('false');

  act(() => knopf(host)!.click());
  act(() => {
    kaestchen(host)[1].focus();
    kaestchen(host)[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  expect(karte(host)).toBeNull();
  expect(knopf(host)!.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(knopf(host));
});

test('Escape am Knopf schließt die offene Karte, der Fokus bleibt auf dem Knopf', async () => {
  const host = mount(fakeEngine().as);
  await settle();
  act(() => knopf(host)!.click());
  expect(karte(host)).not.toBeNull();

  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => {
    knopf(host)!.focus();
    knopf(host)!.dispatchEvent(escape);
  });
  expect(karte(host)).toBeNull();
  expect(knopf(host)!.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(knopf(host));
  expect(escape.defaultPrevented).toBe(true);
});

test('Escape am Knopf bei geschlossener Karte tut nichts', async () => {
  const host = mount(fakeEngine().as);
  await settle();
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => {
    knopf(host)!.focus();
    knopf(host)!.dispatchEvent(escape);
  });
  expect(escape.defaultPrevented).toBe(false);
  expect(karte(host)).toBeNull();
});

test('ein Haken in der Karte schreibt die Tagesnotiz, danach zählt der Knopf eine offene Aufgabe weniger', async () => {
  const fake = fakeEngine();
  const host = mount(fake.as);
  await settle();
  act(() => knopf(host)!.click());
  act(() => kaestchen(host)[0].click());
  await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
  expect(fake.engine.write.mock.calls[0]).toEqual([PFAD, NOTIZ.replace(AUFGABE1, '- [x] Liste prüfen'), 'md']);
  await settle();
  expect(knopf(host)!.textContent).toBe('Vorbereitet (1)');
  expect(kaestchen(host)[0].getAttribute('aria-checked')).toBe('true');
  expect(kaestchen(host)[1].getAttribute('aria-checked')).toBe('false');
});

test('in einem Fenster, das nur liest, sind die Kästchen gesperrt und ein Klick schreibt nichts', async () => {
  const fake = fakeEngine();
  fake.engine.readOnly = true;
  const host = mount(fake.as);
  await settle();
  act(() => knopf(host)!.click());
  expect(karte(host)).not.toBeNull();
  expect(kaestchen(host)).toHaveLength(2);
  expect(kaestchen(host).every((k) => k.disabled)).toBe(true);
  act(() => kaestchen(host)[0].click());
  await settle();
  expect(fake.engine.write).not.toHaveBeenCalled();
  expect(kaestchen(host)[0].getAttribute('aria-checked')).toBe('false');
});

test('ohne vorbereiteten Block für die Besprechung gibt es keinen Knopf', async () => {
  const fremd = ['# 2026-10-29', '', '## Besprechungen (vorbereitet)', '', '### 10:00 Andere Runde', '- [ ] Fremder Punkt', ''].join('\n');
  const ohneBlock = mount(fakeEngine(fremd).as);
  const ohneNotiz = mount(fakeEngine(null).as);
  await settle();
  expect(ohneBlock.querySelector('button')).toBeNull();
  expect(ohneNotiz.querySelector('button')).toBeNull();
  expect(ohneBlock.innerHTML).toBe('');
});

test('Fehler und Hinweis stehen zusammen da, jeder verschwindet 8 Sekunden nach seiner Meldung', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  try {
    const fake = fakeEngine();
    fake.engine.write.mockRejectedValueOnce(new Error('voll'));
    const host = mount(fake.as);
    await settle();
    act(() => knopf(host)!.click());
    const fehler = () => host.querySelector('p.karten-hinweis.fehler[role="alert"]')!.textContent;
    const hinweis = () => host.querySelector('p.karten-hinweis[role="status"]')!.textContent;

    act(() => kaestchen(host)[0].click());
    await vi.waitFor(() => expect(fehler()).toBe(FAILED));
    await settle();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    fake.stand.antwort = { text: NOTIZ.replace(AUFGABE2, '- [ ] Muster umbenannt'), unknown: false };
    act(() => kaestchen(host)[1].click());
    await vi.waitFor(() => expect(hinweis()).toBe(STALE_NOTICE));
    await settle();
    expect(fehler()).toBe(FAILED);

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(fehler()).toBe('');
    expect(hinweis()).toBe(STALE_NOTICE);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(hinweis()).toBe('');
  } finally {
    vi.useRealTimers();
  }
});
