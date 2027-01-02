import { signal } from '@preact/signals';
import { h, render, type ComponentChild } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SyncEngine, SyncStatus } from '../../src/sync/engine';
import { MonthTabs } from '../../src/ui/MonthTabs';
import { parseRoute, type Route } from '../../src/ui/router';
import { StatusPill } from '../../src/ui/StatusPill';
import { TopBar } from '../../src/ui/TopBar';

// Die Leiste oben, die Monatsreiter und die Statusanzeige. Die Engine ist ein Fake mit einem Status und den zwei
// Meldungen, die die Leiste abonniert. Heute ist fest der 29.10.2026. Alles hier ist erfunden.

type FakeEngine = Pick<SyncEngine, 'status' | 'onConflict' | 'onError'>;

let host: HTMLDivElement;

function fakeEngine(status: SyncStatus = { state: 'gesichert', pending: 0 }) {
  return { status: signal<SyncStatus>(status), onConflict: undefined, onError: undefined } as FakeEngine & { status: ReturnType<typeof signal<SyncStatus>> };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-29T10:00:00Z'));
  host = document.createElement('div');
  document.body.append(host);
  window.location.hash = '';
});

afterEach(() => {
  render(null, host);
  host.remove();
  vi.useRealTimers();
});

async function mount(vnode: ComponentChild): Promise<void> {
  await act(() => render(vnode, host));
}

const all = (selector: string): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(selector)];
const item = (name: string): HTMLElement => {
  const found = all('a, button').find((el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim() === name);
  if (!found) throw new Error(`kein Element mit dem Namen ${name}`);
  return found;
};
const route = (hash: string): Route => parseRoute(hash);

// ---------- Statusanzeige ----------

test('the status pill shows exactly the label of the engine status and keeps its test id', async () => {
  const engine = fakeEngine();
  await mount(h(StatusPill, { engine }));
  const pill = host.querySelector('[data-testid="status"]')!;
  expect(pill.textContent).toBe('Gesichert');
  expect(all('[data-testid="status"]')).toHaveLength(1);

  await act(() => {
    engine.status.value = { state: 'wartet', pending: 1 };
  });
  expect(pill.textContent).toBe('Wartet auf Netz · 1 Änderung');
  await act(() => {
    engine.status.value = { state: 'wartet', pending: 3 };
  });
  expect(pill.textContent).toBe('Wartet auf Netz · 3 Änderungen');
  await act(() => {
    engine.status.value = { state: 'zugang', pending: 2 };
  });
  expect(pill.textContent).toBe('Zugang erneuern');
  expect(pill.className).toContain('status-zugang');
});

test('the status pill leads to the settings when the access has to be renewed, and only then', async () => {
  const engine = fakeEngine({ state: 'zugang', pending: 0 });
  await mount(h(StatusPill, { engine }));
  const pill = host.querySelector('[data-testid="status"]')!;
  expect(pill.textContent).toBe('Zugang erneuern');
  const link = pill.querySelector('a')!;
  expect(link.getAttribute('href')).toBe('#/einstellungen');
  expect(link.textContent).toBe('Zugang erneuern');
  expect(all('[data-testid="status"]')).toHaveLength(1);
  await act(() => {
    engine.status.value = { state: 'gesichert', pending: 0 };
  });
  expect(pill.querySelector('a')).toBeNull();
  expect(pill.textContent).toBe('Gesichert');
  await act(() => {
    engine.status.value = { state: 'wartet', pending: 1 };
  });
  expect(pill.querySelector('a')).toBeNull();
  expect(pill.textContent).toBe('Wartet auf Netz · 1 Änderung');
});

// ---------- Monatsreiter ----------

test('the month tabs run from January to December of the year and open the month', async () => {
  await mount(h(MonthTabs, { year: 2026, current: '2026-10' }));
  // Der dreizehnte Reiter führt zum Jahr, siehe unten.
  const tabs = all('a').slice(0, 12);
  expect(all('a')).toHaveLength(13);
  expect(tabs.map((t) => t.getAttribute('href'))).toEqual(
    Array.from({ length: 12 }, (_, i) => `#/monat/2026-${String(i + 1).padStart(2, '0')}`),
  );
  expect(tabs.map((t) => t.textContent)).toEqual(['JÄN', 'FEB', 'MÄR', 'APR', 'MAI', 'JUN', 'JUL', 'AUG', 'SEP', 'OKT', 'NOV', 'DEZ']);
  expect(tabs[0].getAttribute('aria-label')).toBe('Jänner 2026');
  expect(tabs[2].getAttribute('aria-label')).toBe('März 2026');
  expect(tabs[11].getAttribute('aria-label')).toBe('Dezember 2026');
  // Jeder Reiter führt auf eine Adresse, die der Router liest
  for (const tab of tabs) expect(parseRoute(tab.getAttribute('href')!).view).toBe('monat');
});

test('only the current month tab is highlighted', async () => {
  await mount(h(MonthTabs, { year: 2026, current: '2026-10' }));
  const current = all('a[aria-current]');
  expect(current).toHaveLength(1);
  expect(current[0].getAttribute('aria-label')).toBe('Oktober 2026');
  // Ein anderes Jahr hebt nichts hervor, die Reiter gehören dann zu diesem Jahr
  await mount(h(MonthTabs, { year: 2027, current: '2026-10' }));
  expect(all('a[aria-current]')).toHaveLength(0);
  expect(all('a')[0].getAttribute('href')).toBe('#/monat/2027-01');
});

test('the thirteenth tab opens the year and is highlighted only on the year pages', async () => {
  await mount(h(MonthTabs, { year: 2026, current: '2026-10' }));
  const jahr = all('a')[12];
  expect(jahr.textContent).toBe('JAHR');
  expect(jahr.getAttribute('aria-label')).toBe('Jahr 2026');
  expect(jahr.getAttribute('href')).toBe('#/jahr/2026');
  expect(jahr.hasAttribute('aria-current')).toBe(false);
  await mount(h(MonthTabs, { year: 2026, current: '', jahrAktiv: true }));
  expect(all('a[aria-current]').map((a) => a.textContent)).toEqual(['JAHR']);
});

// ---------- Leiste ----------

test('the bar has the views in order and only Index leads nowhere yet', async () => {
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine: fakeEngine() }));
  const names = all('nav a, nav button').map((el) => el.textContent);
  expect(names).toEqual(['Index', 'Jahr', 'Monat', 'Woche', 'Tag', 'To-Dos', 'BesprechungenBespr.', 'Sperren']);
  expect(item('Jahr').getAttribute('href')).toBe('#/jahr/2026');
  const index = item('Index');
  expect(all('nav button')).toEqual([index]);
  expect(index.getAttribute('aria-disabled')).toBe('true');
  expect(index.getAttribute('title')).toBe('kommt mit Stufe C');
  expect(index.hasAttribute('href')).toBe(false);
  expect(item('Monat').getAttribute('href')).toBe('#/monat/2026-10');
  expect(item('Woche').getAttribute('href')).toBe('#/woche/2026-W44');
  expect(item('Tag').getAttribute('href')).toBe('#/tag/2026-10-29');
  expect(item('To-Dos').getAttribute('href')).toBe('#/todos');
  expect(item('Besprechungen').getAttribute('href')).toBe('#/besprechungen');
});

test('To-Dos is marked on the list of open points, with and without a topic, and there is no Vollbild', async () => {
  const bar = (hash: string) => h(TopBar, { sperrenKey: 'IB-2026-09', route: route(hash), engine: fakeEngine(), onVollbild: () => undefined });
  for (const hash of ['#/todos', `#/todos/${encodeURIComponent('Haus / Garten')}`]) {
    await mount(bar(hash));
    expect(all('[aria-current]'), hash).toEqual([item('To-Dos')]);
    expect(item('To-Dos').getAttribute('aria-current'), hash).toBe('page');
    expect(item('To-Dos').getAttribute('href'), hash).toBe('#/todos');
    expect(all('.vollbild-knopf'), hash).toHaveLength(0);
  }
  await mount(bar('#/tag/2026-10-29'));
  expect(item('To-Dos').hasAttribute('aria-current')).toBe(false);
  expect(all('.vollbild-knopf')).toHaveLength(1);
});

test('Besprechungen on the open list asks to load it again, from any other view it only leads there', async () => {
  const reload = vi.fn();
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine: fakeEngine(), onReloadList: reload }));
  await act(() => item('Besprechungen').click());
  expect(reload).not.toHaveBeenCalled();
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/besprechungen'), engine: fakeEngine(), onReloadList: reload }));
  await act(() => item('Besprechungen').click());
  expect(reload).toHaveBeenCalledTimes(1);
  expect(item('Besprechungen').getAttribute('href')).toBe('#/besprechungen');
});

test('the view of the shown page is marked, and the others keep its date', async () => {
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/woche/2026-W45'), engine: fakeEngine() }));
  expect(item('Woche').getAttribute('aria-current')).toBe('page');
  expect(item('Tag').hasAttribute('aria-current')).toBe(false);
  expect(item('Monat').hasAttribute('aria-current')).toBe(false);
  // Woche 45 ohne heute: Montag 2.11. in den Ansichten Tag und Monat
  expect(item('Tag').getAttribute('href')).toBe('#/tag/2026-11-02');
  expect(item('Monat').getAttribute('href')).toBe('#/monat/2026-11');
});

test('the arrows step the page that is shown, and stop where there is nothing to step', async () => {
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-12-31'), engine: fakeEngine() }));
  expect(item('Voriger Tag').getAttribute('href')).toBe('#/tag/2026-12-30');
  expect(item('Nächster Tag').getAttribute('href')).toBe('#/tag/2027-01-01');

  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/woche/2027-W01'), engine: fakeEngine() }));
  expect(item('Vorige Woche').getAttribute('href')).toBe('#/woche/2026-W53');
  expect(item('Nächste Woche').getAttribute('href')).toBe('#/woche/2027-W02');

  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/monat/2026-12'), engine: fakeEngine() }));
  expect(item('Voriger Monat').getAttribute('href')).toBe('#/monat/2026-11');
  expect(item('Nächster Monat').getAttribute('href')).toBe('#/monat/2027-01');

  for (const hash of ['#/einstellungen', '#/todos', `#/besprechung/${encodeURIComponent('2026-10-29 0800 Muster')}/1`]) {
    await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route(hash), engine: fakeEngine() }));
    const [prev, next] = all('[aria-label^="Vorig"], [aria-label^="Nächst"]');
    for (const arrow of [prev, next]) {
      expect(arrow.getAttribute('aria-disabled'), hash).toBe('true');
      expect(arrow.hasAttribute('href'), hash).toBe(false);
    }
  }
});

test('Today leads to the day page of today, worked out when it is tapped', async () => {
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/monat/2026-03'), engine: fakeEngine() }));
  expect(item('Heute').getAttribute('href')).toBe('#/tag/2026-10-29');
  vi.setSystemTime(new Date('2026-10-30T10:00:00Z')); // die App blieb über Nacht offen
  await act(() => item('Heute').click());
  expect(window.location.hash).toBe('#/tag/2026-10-30');
  vi.setSystemTime(new Date('2026-10-30T23:30:00Z')); // 00:30 in Wien am 31., in UTC noch der 30.
  await act(() => item('Heute').click());
  expect(window.location.hash).toBe('#/tag/2026-10-31');
});

test('the gear opens the settings and is marked there', async () => {
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine: fakeEngine() }));
  expect(item('Einstellungen').getAttribute('href')).toBe('#/einstellungen');
  expect(item('Einstellungen').hasAttribute('aria-current')).toBe(false);
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/einstellungen'), engine: fakeEngine() }));
  expect(item('Einstellungen').getAttribute('aria-current')).toBe('page');
  // In den Einstellungen ist keine Ansicht markiert
  for (const name of ['Monat', 'Woche', 'Tag']) expect(item(name).hasAttribute('aria-current'), name).toBe(false);
});

test('the bar shows the sync status exactly once', async () => {
  const engine = fakeEngine({ state: 'wartet', pending: 2 });
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine }));
  expect(all('[data-testid="status"]')).toHaveLength(1);
  expect(host.querySelector('[data-testid="status"]')!.textContent).toBe('Wartet auf Netz · 2 Änderungen');
});

test('tapping an item that is not there yet says so, once, and the note can be closed', async () => {
  const engine = fakeEngine();
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine }));
  expect(all('[role="alert"], [role="status"]:not([data-testid])')).toHaveLength(0);
  await act(() => item('Index').click());
  await act(() => item('Index').click());
  const notes = all('.meldung');
  expect(notes).toHaveLength(1);
  expect(notes[0].textContent).toContain('Index kommt mit Stufe C');
  await act(() => engine.onError?.({ path: '05 Daily Notes/2026-10-29.md', error: new Error('500') }));
  expect(all('.meldung')).toHaveLength(2);
  await act(() => (notes[0].querySelector('button') as HTMLElement).click());
  expect(all('.meldung')).toHaveLength(1);
  expect(all('.meldung')[0].textContent).toContain('Abgleich hat nicht geklappt: 2026-10-29.md');
});

// ---------- Meldungen der Engine ----------

test('a conflict copy is announced with its file name, and the note can be closed', async () => {
  const engine = fakeEngine();
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine }));
  await act(() =>
    engine.onConflict?.({
      path: '07 Anhänge/Notizbuch/2026/2026-10-29 Tag.svg',
      copyPath: '07 Anhänge/Notizbuch/2026/2026-10-29 Tag (Konflikt).svg',
    }),
  );
  const notes = all('.meldung');
  expect(notes).toHaveLength(1);
  expect(notes[0].textContent).toContain('Konfliktkopie angelegt: 2026-10-29 Tag (Konflikt).svg');
  expect(notes[0].textContent).not.toContain('07 Anhänge');
  const close = notes[0].querySelector('button')!;
  expect(close.getAttribute('aria-label')).toBe('Hinweis schließen');
  await act(() => close.click());
  expect(all('.meldung')).toHaveLength(0);
});

test('an error with a file is announced with the file name, an error without a file with a neutral notice of its own', async () => {
  const engine = fakeEngine();
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine }));
  // Der Fehler kann auch beim Lesen kommen: Die Meldung sagt „Abgleich“, nicht „Speichern“.
  await act(() => engine.onError?.({ path: '07 Anhänge/Notizbuch/2026/2026-10-29 Tag.svg', error: new Error('500') }));
  expect(all('.meldung').map((n) => n.textContent)).toEqual([expect.stringContaining('Abgleich hat nicht geklappt: 2026-10-29 Tag.svg')]);
  // Ohne Datei geht der Fehler nicht verloren, er bekommt eine eigene Meldung, und die nur einmal
  await act(() => {
    engine.onError?.({ path: '', error: new Error('Netz') });
    engine.onError?.({ path: '', error: new Error('noch einmal') });
  });
  const notes = all('.meldung');
  expect(notes.map((n) => n.textContent)).toEqual([
    expect.stringContaining('Abgleich hat nicht geklappt: 2026-10-29 Tag.svg'),
    expect.stringContaining('Abgleich hat nicht geklappt. Neuer Versuch folgt.'),
  ]);
  expect(notes.map((n) => n.getAttribute('role'))).toEqual(['alert', 'alert']);
  for (const note of notes) expect(note.textContent).not.toMatch(/[\u2013\u2014]/);
  // Jede Meldung lässt sich mit einem Tipp schließen
  await act(() => (notes[1].querySelector('button') as HTMLElement).click());
  await act(() => (notes[0].querySelector('button') as HTMLElement).click());
  expect(all('.meldung')).toHaveLength(0);
});

test('a note that only informs goes away by itself after 8 seconds, alerts and the start notice stay until tapped away', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2026-10-29T10:00:00Z'));
  const engine = fakeEngine();
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine, startNotice: EXPIRY }));
  await act(() => {
    item('Index').click(); // nur ein Hinweis
    engine.onConflict?.({ path: '05 Daily Notes/2026-10-29.md', copyPath: '05 Daily Notes/2026-10-29 (Konflikt).md' });
    engine.onError?.({ path: '05 Daily Notes/2026-10-29.md', error: new Error('500') });
    engine.onError?.({ path: '', error: new Error('Netz') });
  });
  const texts = () => all('.meldung').map((n) => n.textContent ?? '');
  expect(texts()).toHaveLength(5);
  await act(() => {
    vi.advanceTimersByTime(7_999);
  });
  expect(texts().some((t) => t.includes('Index kommt mit Stufe C'))).toBe(true);
  await act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(texts()).toEqual([
    expect.stringContaining(EXPIRY),
    expect.stringContaining('Konfliktkopie angelegt'),
    expect.stringContaining('Abgleich hat nicht geklappt: 2026-10-29.md'),
    expect.stringContaining('Abgleich hat nicht geklappt. Neuer Versuch folgt.'),
  ]);
  // auch viel später noch da
  await act(() => {
    vi.advanceTimersByTime(600_000);
  });
  expect(texts()).toHaveLength(4);
  // Ein Hinweis, der vorher geschlossen wurde, lässt nichts zurück, und ein neuer bekommt wieder seine 8 Sekunden
  await act(() => item('Index').click());
  await act(() => (all('.meldung').at(-1)!.querySelector('button') as HTMLElement).click());
  await act(() => item('Index').click());
  await act(() => {
    vi.advanceTimersByTime(7_000);
  });
  expect(texts().some((t) => t.includes('Index kommt mit Stufe C'))).toBe(true);
  await act(() => {
    vi.advanceTimersByTime(1_000);
  });
  expect(texts()).toHaveLength(4);
});

test('a bar that goes away leaves no timer behind', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2026-10-29T10:00:00Z'));
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine: fakeEngine() }));
  await act(() => item('Index').click());
  expect(vi.getTimerCount()).toBe(1);
  await act(() => render(null, host));
  expect(vi.getTimerCount()).toBe(0);
});

test('the same note twice is shown once', async () => {
  const engine = fakeEngine();
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine }));
  const info = { path: 'a/2026-10-29 Tag.svg', error: new Error('x') };
  await act(() => {
    engine.onError?.(info);
    engine.onError?.(info);
  });
  expect(all('.meldung')).toHaveLength(1);
  // Nach dem Schließen darf er wiederkommen
  await act(() => (all('.meldung')[0].querySelector('button') as HTMLElement).click());
  await act(() => engine.onError?.(info));
  expect(all('.meldung')).toHaveLength(1);
});

test('the bar listens only while it is shown and gives the hooks back', async () => {
  const engine = fakeEngine();
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine }));
  expect(engine.onConflict).toBeTypeOf('function');
  expect(engine.onError).toBeTypeOf('function');
  await act(() => render(null, host));
  expect(engine.onConflict).toBeUndefined();
  expect(engine.onError).toBeUndefined();
});

test('a hook that somebody else set meanwhile is not taken away', async () => {
  const engine = fakeEngine();
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine }));
  const other = () => undefined;
  engine.onError = other;
  await act(() => render(null, host));
  expect(engine.onError).toBe(other);
});

// ---------- Hinweis zum Start und Fenster ohne Schreibrecht ----------

const EXPIRY = 'Dein Zugang läuft am 05.11.2026 ab. Bitte rechtzeitig erneuern.';

test('a notice for the start is shown once, can be closed, and does not come back on other pages', async () => {
  const engine = fakeEngine();
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine, startNotice: EXPIRY }));
  const notes = all('.meldung');
  expect(notes).toHaveLength(1);
  expect(notes[0].textContent).toContain(EXPIRY);
  expect(notes[0].getAttribute('role')).toBe('status'); // ein Hinweis, kein Fehler
  await act(() => (notes[0].querySelector('button') as HTMLElement).click());
  expect(all('.meldung')).toHaveLength(0);
  // Blättern ändert die Seite, nicht den Start: Der Hinweis kommt nicht wieder
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/woche/2026-W44'), engine, startNotice: EXPIRY }));
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/einstellungen'), engine, startNotice: EXPIRY }));
  expect(all('.meldung')).toHaveLength(0);
});

test('a new text for the start notice replaces the old one, and none takes it away, but not the other notes', async () => {
  const engine = fakeEngine();
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine, startNotice: EXPIRY }));
  await act(() => item('Index').click());
  expect(all('.meldung').map((n) => n.textContent)).toEqual([expect.stringContaining(EXPIRY), expect.stringContaining('Index kommt mit Stufe C')]);
  const next = 'Dein Zugang läuft am 12.11.2026 ab. Bitte rechtzeitig erneuern.';
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine, startNotice: next }));
  expect(all('.meldung').map((n) => n.textContent)).toEqual([expect.stringContaining('Index kommt mit Stufe C'), expect.stringContaining(next)]);
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine, startNotice: null }));
  expect(all('.meldung').map((n) => n.textContent)).toEqual([expect.stringContaining('Index kommt mit Stufe C')]);
});

test('without a start notice there is no note', async () => {
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine: fakeEngine() }));
  expect(all('.meldung')).toHaveLength(0);
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine: fakeEngine(), startNotice: null }));
  expect(all('.meldung')).toHaveLength(0);
});

test('a window that may not write shows no sync status of its own, but keeps the gear', async () => {
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine: fakeEngine(), passive: true }));
  expect(all('[data-testid="status"]')).toHaveLength(0);
  expect(item('Einstellungen').getAttribute('href')).toBe('#/einstellungen');
  await mount(h(TopBar, { sperrenKey: 'IB-2026-09', route: route('#/tag/2026-10-29'), engine: fakeEngine(), passive: false }));
  expect(all('[data-testid="status"]')).toHaveLength(1);
});

test('the Sperren button leads to the given page and is current on that page', async () => {
  await mount(h(TopBar, { sperrenKey: 'Lehne-2027-03', route: route('#/tag/2026-10-29'), engine: fakeEngine() }));
  expect(item('Sperren').getAttribute('href')).toBe('#/sperren/Lehne-2027-03');
  expect(item('Sperren').getAttribute('aria-current')).toBeNull();
  await mount(h(TopBar, { sperrenKey: 'Lehne-2027-03', route: route('#/sperren/Lehne-2027-03'), engine: fakeEngine() }));
  expect(item('Sperren').getAttribute('aria-current')).toBe('page');
  expect(item('Besprechungen').getAttribute('aria-current')).toBeNull();
});
