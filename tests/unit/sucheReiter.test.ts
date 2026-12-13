import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, test, vi } from 'vitest';
import type { Kopie, KopieDatei, KopieStand } from '../../src/gehirn/kopie';
import { SucheReiter } from '../../src/ui/handy/SucheReiter';
import type { KopieHaken } from '../../src/ui/useKopie';

// Der Reiter „Suche“ mit einer erfundenen Kopie. Alle Notizen hier sind ausgedacht.

const DATEIEN: KopieDatei[] = [
  {
    path: '02 Projekte/Beispielprojekt.md',
    sha: 'a',
    text: '# Beispielprojekt\n\n## Übernahme\nDie Übernahme der Musterhalle ist geplant.\n\n## Sonstiges\nNichts weiter.\n',
  },
  { path: '05 Daily Notes/2026-11-30.md', sha: 'b', text: '# 2026-11-30\n\n- Besuch in der Musterhalle wegen der Übernahme.\n' },
];

function haken(dateien: KopieDatei[] | null, laeuft = false) {
  const kopie = dateien && {
    dateien: () => dateien,
    text: (pfad: string) => dateien.find((d) => d.path === pfad)?.text ?? null,
  };
  const stand: KopieStand = { geladen: dateien?.length ?? 0, gesamt: dateien?.length ?? 0, vollstaendig: true, ohneNetz: false };
  const auffrischen = vi.fn(async () => {});
  const k = { stand, kopie, laeuft, jetzt: () => kopie as unknown as Kopie | null, auffrischen } as unknown as KopieHaken;
  return { k, auffrischen };
}

const hosts: HTMLElement[] = [];
const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });

/** Zeichnet den Reiter in `host`, beim ersten Mal neu, danach mit neuen Angaben. `aktiv`: Der Reiter ist gerade dran. */
async function zeichne(host: HTMLElement, k: KopieHaken, aktiv: boolean): Promise<void> {
  act(() => render(h(SucheReiter, { kopie: k, heute: '2026-12-02', aktiv }), host));
  await settle();
}

async function mount(k: KopieHaken, aktiv = true): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  await zeichne(host, k, aktiv);
  return host;
}

async function suche(host: HTMLElement, text: string) {
  const feld = host.querySelector('input[type="search"]') as HTMLInputElement;
  act(() => {
    feld.value = text;
    feld.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
  act(() => {
    (host.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await settle();
}

afterEach(() => {
  for (const host of hosts.splice(0)) {
    render(null, host);
    host.remove();
  }
});

test('Treffer mit Titel und markiertem Wort', async () => {
  const host = await mount(haken(DATEIEN).k);
  await suche(host, 'übernahme');
  const treffer = [...host.querySelectorAll('button')].filter((b) => b.textContent?.includes('Beispielprojekt'));
  expect(treffer).toHaveLength(1);
  const marks = [...treffer[0]!.querySelectorAll('mark')].map((m) => m.textContent);
  expect(marks).toContain('Übernahme');
});

test('ein Treffer in einer Tagesnotiz heißt Mo 30.11.2026', async () => {
  const host = await mount(haken(DATEIEN).k);
  await suche(host, 'übernahme');
  expect(host.textContent).toContain('Mo 30.11.2026');
});

test('Antippen öffnet die Notiz, zurück zeigt Eingabe und Liste wieder', async () => {
  const host = await mount(haken(DATEIEN).k);
  await suche(host, 'übernahme');
  const vorher = host.querySelector('ul, ol, .suche-treffer')?.innerHTML;
  const knopf = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Beispielprojekt'))!;
  act(() => knopf.click());
  await settle();
  expect(host.textContent).toContain('‹ Zurück zur Liste');
  expect(host.textContent).toContain('Die Übernahme der Musterhalle ist geplant.');
  const zurueck = [...host.querySelectorAll('button')].find((b) => b.textContent === '‹ Zurück zur Liste')!;
  act(() => zurueck.click());
  await settle();
  expect((host.querySelector('input[type="search"]') as HTMLInputElement).value).toBe('übernahme');
  expect(host.textContent).toContain('Beispielprojekt');
  expect(host.querySelector('ul, ol, .suche-treffer')?.innerHTML).toBe(vorher);
});

test('ohne Kopie steht genau der feste Satz', async () => {
  const host = await mount(haken(null).k);
  await suche(host, 'übernahme');
  expect(host.textContent).toContain('Noch keine Kopie deiner Notizen. Öffne die Suche einmal mit Netz.');
  expect(host.textContent).not.toContain('Keine Treffer');
});

test('eine offene, aber leere Kopie gilt auch als keine Kopie', async () => {
  const host = await mount(haken([]).k);
  await suche(host, 'übernahme');
  expect(host.textContent).toContain('Noch keine Kopie deiner Notizen. Öffne die Suche einmal mit Netz.');
});

test('kein Treffer: Keine Treffer', async () => {
  const host = await mount(haken(DATEIEN).k);
  await suche(host, 'zzzgibtesnicht');
  expect(host.textContent).toContain('Keine Treffer');
});

test('Zeichen wie ( und + in der Anfrage werfen nichts', async () => {
  const host = await mount(haken(DATEIEN).k);
  await suche(host, '(Muster c++');
  expect(host.querySelector('input[type="search"]')).not.toBeNull();
  await suche(host, 'Muster');
  expect([...host.querySelectorAll('mark')].map((m) => m.textContent)).toContain('Muster');
});

test('Zeichen wie ( + * [ ] und \\ werden wörtlich gefunden und markiert', async () => {
  const sonder: KopieDatei = {
    path: '02 Projekte/Sonderzeichen.md',
    sha: 'c',
    text: '# Sonderzeichen\n\nFormel (a+b)*2 und [x] sowie C:\\Temp\\Muster\n',
  };
  const host = await mount(haken([...DATEIEN, sonder]).k);
  for (const gesucht of ['(a+b)*2', '[x]', 'C:\\Temp']) {
    await suche(host, gesucht);
    const treffer = [...host.querySelectorAll('button')].filter((b) => b.textContent?.includes('Sonderzeichen'));
    expect(treffer, gesucht).toHaveLength(1);
    expect([...treffer[0]!.querySelectorAll('mark')].map((m) => m.textContent), gesucht).toEqual([gesucht]);
  }
});

test('auffrischen, wenn der Reiter dran ist: gleich beim Einhängen und jedes Mal, wenn man zu ihm zurückkommt', async () => {
  const { k, auffrischen } = haken(DATEIEN);
  const host = await mount(k, true);
  expect(auffrischen).toHaveBeenCalledTimes(1);
  await zeichne(host, k, true); // nur neu gezeichnet, nicht gewechselt
  expect(auffrischen).toHaveBeenCalledTimes(1);
  await zeichne(host, k, false);
  expect(auffrischen).toHaveBeenCalledTimes(1);
  await zeichne(host, k, true);
  expect(auffrischen).toHaveBeenCalledTimes(2);
});

test('eine Suche, die nicht dran ist, frischt nicht auf', async () => {
  const { k, auffrischen } = haken(DATEIEN);
  const host = await mount(k, false);
  await zeichne(host, k, false);
  expect(auffrischen).not.toHaveBeenCalled();
});

test('ein einzelnes Zeichen ist in der Trefferliste markiert', async () => {
  const dateien: KopieDatei[] = [{ path: '02 Projekte/Gleisplan.md', sha: 'g', text: '# Gleisplan\n\nGleis 8 ist frei.\n' }];
  const host = await mount(haken(dateien).k);
  await suche(host, '8');
  const marks = [...host.querySelectorAll('mark')].map((m) => m.textContent);
  expect(marks).toEqual(['8']);
});

test('kommt die Kopie an, während „Noch keine Kopie“ dasteht, erscheinen die Treffer ohne neuen Tipp', async () => {
  const host = await mount(haken(null).k);
  await suche(host, 'übernahme');
  expect(host.textContent).toContain('Noch keine Kopie');
  const feld = host.querySelector('input[type="search"]') as HTMLInputElement;
  act(() => {
    feld.value = 'anderes';
    feld.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
  await zeichne(host, haken(DATEIEN).k, true);
  expect(host.textContent).not.toContain('Noch keine Kopie');
  expect([...host.querySelectorAll('mark')].map((m) => m.textContent)).toContain('Übernahme');
});

test('solange die Kopie noch lädt, bleibt „Noch keine Kopie“ stehen, danach erscheinen die Treffer ohne neuen Tipp', async () => {
  const host = await mount(haken(null).k);
  await suche(host, 'übernahme');
  await zeichne(host, haken(DATEIEN.slice(0, 1), true).k, true);
  expect(host.textContent).toContain('Noch keine Kopie');
  expect(host.querySelectorAll('mark')).toHaveLength(0);
  await zeichne(host, haken(DATEIEN, false).k, true);
  expect(host.textContent).not.toContain('Noch keine Kopie');
  expect([...host.querySelectorAll('mark')].map((m) => m.textContent)).toContain('Übernahme');
});

test('steht der Fund hinten in einer langen Zeile, zeigt die Liste den Ausschnitt um ihn und markiert ihn', async () => {
  const lang = `${'Wort '.repeat(80)}Zielwort am Ende ${'mehr '.repeat(99)}mehr`;
  const dateien: KopieDatei[] = [{ path: '02 Projekte/Lange Notiz.md', sha: 'l', text: `# Lange Notiz\n\n${lang}\n` }];
  const host = await mount(haken(dateien).k);
  await suche(host, 'zielwort');
  expect([...host.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Zielwort']);
  expect(host.textContent).toContain(`…${'Wort '.repeat(12)}Zielwort am Ende`);
});

test('ein späterer Stand der Kopie lässt eine gezeigte Trefferliste in Ruhe', async () => {
  const host = await mount(haken(DATEIEN).k);
  await suche(host, 'übernahme');
  const vorher = host.textContent;
  const neu: KopieDatei[] = [...DATEIEN, { path: '01 Inbox/Neu.md', sha: 'n', text: '# Neu\n\nÜbernahme ganz neu.\n' }];
  await zeichne(host, haken(neu).k, true);
  expect(host.textContent).toBe(vorher);
  expect(host.textContent).not.toContain('ganz neu');
});
