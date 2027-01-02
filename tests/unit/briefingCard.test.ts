import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { BETRA_FALSCH, STALE_NOTICE } from '../../src/lib/briefingEdit';
import { appendErgaenzung } from '../../src/lib/dailyNote';
import { PUNKTE_PATH } from '../../src/lib/filenames';
import type { SyncEngine } from '../../src/sync/engine';
import { ANSWER_GONE, BriefingCard } from '../../src/ui/BriefingCard';
import { announceNoteWrite, noteQueue, onNoteWrite } from '../../src/ui/noteQueue';
import { spiegleInsBriefing } from '../../src/ui/punkteSpiegel';
import { FAILED } from '../../src/ui/texts';
import { fixture } from './helpers';
import { LISTE } from './punkteHelpers';

// Die Karte „Morgenbriefing“ mit einer erfundenen Engine: Hier lässt sich bestimmen, wann ein Schreiben fertig wird und woran es
// scheitert. Der Weg durch den Browser (Finger, Fokus, Zoom) ist Sache der Tests in tests/e2e/tag.spec.ts.

const note = fixture('05 Daily Notes/2026-10-29.md');
const TASK1 = '- [ ] Liste Planobjekte ergänzen (fällig 30.10.) %%todo:AAMkTEST1%%';
const TASK2 = '- [ ] Urlaube im Plan nachziehen %%ob:k3x9 todo:AAMkTEST2%%';
const NAME1 = 'Liste Planobjekte ergänzen (fällig 30.10.)';
const NAME2 = 'Urlaube im Plan nachziehen';

type Answer = { text: string | null; unknown: boolean };

/** Eine Engine, die nur kann, was die Karte braucht. `answer` ist, was `lookup` und `lookupFresh` antworten. */
function fakeEngine(first: Answer) {
  const state = { answer: first };
  const listeners = new Set<(paths: string[]) => void>();
  const engine = {
    lookup: vi.fn(async (_path: string): Promise<Answer> => state.answer),
    lookupFresh: vi.fn(async (_path: string): Promise<Answer> => state.answer),
    write: vi.fn(async (_path: string, text: string): Promise<void> => {
      state.answer = { text, unknown: false };
    }),
    addRemoteChangeListener: vi.fn((listener: (paths: string[]) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
  };
  return { engine, state, as: engine as unknown as SyncEngine };
}

const hosts: HTMLElement[] = [];

function mount(engine: SyncEngine, day = '2026-10-29'): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  render(h(BriefingCard, { engine, day, rect: [0, 0, 600, 500] }), host);
  return host;
}

afterEach(() => {
  for (const host of hosts.splice(0)) {
    render(null, host);
    host.remove();
  }
});

const box = (host: HTMLElement, name: string) => host.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="${name}"]`);
const tick = (host: HTMLElement, name: string) => box(host, name)!.dispatchEvent(new Event('change', { bubbles: true }));
const polite = (host: HTMLElement) => host.querySelector('p[role="status"]')!;
const alert = (host: HTMLElement) => host.querySelector('p[role="alert"]')!;
const card = (host: HTMLElement) => host.querySelector('section')!;
const addButton = (host: HTMLElement) => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Hinzufügen')!;
const loaded = (host: HTMLElement) => vi.waitFor(() => expect(box(host, NAME1)).not.toBeNull());
const settled = (host: HTMLElement) => vi.waitFor(() => expect(card(host).getAttribute('aria-busy')).toBe('false'));

/**
 * Preact führt die Effekte eines Zeichnens nach dem nächsten Bild aus (`requestAnimationFrame`, dann `setTimeout`). Wer so wartet,
 * kommt danach dran und sieht den Fokus, den die Karte nach dem letzten Zeichnen gesetzt hat, auch auf einem ausgelasteten Rechner.
 */
const effectsFlushed = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)));

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}

test('the notice regions are in the tree from the start and empty', async () => {
  const fake = fakeEngine({ text: note, unknown: false });
  const host = mount(fake.as);
  await loaded(host);
  expect(polite(host).textContent).toBe('');
  expect(alert(host).textContent).toBe('');
  expect(host.querySelectorAll('p[role="status"]')).toHaveLength(1);
  expect(host.querySelectorAll('p[role="alert"]')).toHaveLength(1);
});

test('a write that fails puts the failure into the alert region and shows what the note really holds', async () => {
  const fake = fakeEngine({ text: note, unknown: false });
  fake.engine.write.mockRejectedValueOnce(new Error('voll'));
  const host = mount(fake.as);
  await loaded(host);
  const regions = { before: alert(host) };
  tick(host, NAME1);
  await vi.waitFor(() => expect(alert(host).textContent).toBe(FAILED));
  expect(alert(host)).toBe(regions.before); // dasselbe Element, es ist nicht neu entstanden
  expect(polite(host).textContent).toBe('');
  await settled(host);
  expect(box(host, NAME1)!.checked).toBe(false); // die Notiz hat den Haken nie bekommen
  expect(fake.state.answer.text).toBe(note);
  // Vor der Änderung frisch gelesen, nach dem Fehler neu gelesen wie beim Anzeigen
  expect(fake.engine.lookupFresh).toHaveBeenCalledTimes(1);
  expect(fake.engine.lookup).toHaveBeenCalledTimes(2);
});

test('überschneiden sich zwei Änderungen, stehen der Fehler der ersten und der Hinweis der zweiten zusammen da, und die nächste Änderung räumt beide weg', async () => {
  const fake = fakeEngine({ text: note, unknown: false });
  const gate = deferred();
  fake.engine.write.mockImplementationOnce(async () => {
    await gate.promise;
    throw new Error('voll');
  });
  const host = mount(fake.as);
  await loaded(host);
  tick(host, NAME1);
  tick(host, NAME2);
  fake.state.answer = { text: note.replace(TASK2, TASK2.replace('nachziehen', 'nachtragen')), unknown: false };
  gate.release();
  await vi.waitFor(() => expect(polite(host).textContent).toBe(STALE_NOTICE));
  expect(alert(host).textContent).toBe(FAILED);
  await settled(host);

  tick(host, NAME1);
  await vi.waitFor(() => expect(alert(host).textContent).toBe(''));
  expect(polite(host).textContent).toBe('');
});

test('die Fehlerzeile verschwindet 8 Sekunden nach dem letzten Fehler, ein neuer Fehler lässt ihre Uhr neu laufen', async () => {
  // Die unechte Uhr läuft mit der echten mit (wie im Test zur Antwort, die während der Frage umgeschrieben wurde): So laufen die Effekte.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  try {
    const fake = fakeEngine({ text: note, unknown: false });
    fake.engine.write.mockRejectedValue(new Error('voll'));
    const host = mount(fake.as);
    await loaded(host);
    tick(host, NAME1);
    await vi.waitFor(() => expect(alert(host).textContent).toBe(FAILED));
    await settled(host);
    await vi.advanceTimersByTimeAsync(5000);
    expect(alert(host).textContent).toBe(FAILED);
    tick(host, NAME1);
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(2));
    await settled(host);
    await vi.waitFor(() => expect(alert(host).textContent).toBe(FAILED));
    // 7 Sekunden nach dem zweiten Fehler (12 nach dem ersten) steht die Zeile noch, nach 8 ist sie weg.
    await vi.advanceTimersByTimeAsync(7000);
    expect(alert(host).textContent).toBe(FAILED);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(alert(host).textContent).toBe(''));
  } finally {
    vi.useRealTimers();
  }
});

test('a tick starts from a fresh read', async () => {
  const fake = fakeEngine({ text: note, unknown: false });
  const host = mount(fake.as);
  await loaded(host);
  await settled(host);
  const shownReads = fake.engine.lookup.mock.calls.length; // das Lesen zum Anzeigen
  tick(host, NAME1);
  await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
  await settled(host);
  expect(fake.engine.lookupFresh.mock.calls).toEqual([['05 Daily Notes/2026-10-29.md']]);
  expect(fake.engine.lookup).toHaveBeenCalledTimes(shownReads);
  expect(fake.engine.write.mock.calls[0][1]).toBe(note.replace(TASK1, TASK1.replace('[ ]', '[x]')));
});

test('taps that come while a write is under way queue behind it, and each goes from the result of the one before', async () => {
  const fake = fakeEngine({ text: note, unknown: false });
  const gate = deferred();
  const secondGate = deferred();
  const slow = (wait: Promise<void>) => async (_path: string, text: string) => {
    await wait;
    fake.state.answer = { text, unknown: false };
  };
  fake.engine.write.mockImplementationOnce(slow(gate.promise)).mockImplementationOnce(slow(secondGate.promise));
  const host = mount(fake.as);
  await loaded(host);
  tick(host, NAME1);
  tick(host, NAME2);
  await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
  expect(fake.engine.write).toHaveBeenCalledTimes(1); // der zweite wartet
  expect(box(host, NAME2)!.checked).toBe(true); // und sein Haken ist schon zu sehen
  expect(card(host).getAttribute('aria-busy')).toBe('true');
  gate.release();
  await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(2));
  // Der erste Vorgang ist fertig, der zweite noch nicht: Der Haken des zweiten springt nicht zurück.
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(box(host, NAME1)!.checked).toBe(true);
  expect(box(host, NAME2)!.checked).toBe(true);
  expect(card(host).getAttribute('aria-busy')).toBe('true');
  secondGate.release();
  const [, first] = fake.engine.write.mock.calls[0];
  const [, second] = fake.engine.write.mock.calls[1];
  expect(first).toBe(note.replace(TASK1, TASK1.replace('[ ]', '[x]')));
  expect(second).toBe(first.replace(TASK2, TASK2.replace('[ ]', '[x]')));
  await settled(host);
  expect(box(host, NAME1)!.checked).toBe(true);
  expect(box(host, NAME2)!.checked).toBe(true);
  expect(polite(host).textContent).toBe('');
  expect(alert(host).textContent).toBe('');
});

test('a note that can not be asked about is not written, also when it was missing a moment ago', async () => {
  const fake = fakeEngine({ text: null, unknown: false });
  const host = mount(fake.as, '2026-11-05');
  await vi.waitFor(() => expect(host.textContent).toContain('Noch kein Briefing für diesen Tag'));
  // Das Netz ist weg: Ob inzwischen eine Notiz da ist, lässt sich nicht sagen.
  fake.state.answer = { text: null, unknown: true };
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Ergänzung"]')!;
  input.value = 'Offline getippt';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.waitFor(() => expect(addButton(host).disabled).toBe(false));
  host.querySelector('form.ergaenzen')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(polite(host).textContent).toBe('Briefing offline nicht verfügbar'));
  expect(fake.engine.write).not.toHaveBeenCalled();
  expect(input.value).toBe('Offline getippt'); // das Getippte geht nicht verloren
});

test('a day that is not on the device and can not be asked about says so, then loads when the network is back', async () => {
  const fake = fakeEngine({ text: null, unknown: true });
  const host = mount(fake.as);
  await vi.waitFor(() => expect(host.textContent).toContain('Briefing offline nicht verfügbar'));
  expect(host.textContent).not.toContain('Noch kein Briefing');
  expect(addButton(host).disabled).toBe(true);
  expect(card(host).getAttribute('aria-busy')).toBe('false');

  fake.state.answer = { text: note, unknown: false };
  window.dispatchEvent(new Event('online'));
  await loaded(host);
  expect(host.textContent).not.toContain('Briefing offline nicht verfügbar');
  expect(addButton(host).disabled).toBe(false);
});

test('a note that is not there yet comes by itself, what is being typed stays, and then the card asks no more', async () => {
  const fake = fakeEngine({ text: null, unknown: false });
  const host = mount(fake.as);
  await vi.waitFor(() => expect(host.textContent).toContain('Noch kein Briefing für diesen Tag'));
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Ergänzung"]')!;
  input.value = 'Halb getippt';
  input.dispatchEvent(new Event('input', { bubbles: true }));

  // Ein Versuch ohne Netz ändert nichts, das Feld bleibt offen.
  fake.state.answer = { text: null, unknown: true };
  document.dispatchEvent(new Event('visibilitychange'));
  await settled(host);
  expect(host.textContent).toContain('Noch kein Briefing für diesen Tag');
  expect(addButton(host).disabled).toBe(false);

  fake.state.answer = { text: note, unknown: false };
  document.dispatchEvent(new Event('visibilitychange'));
  await loaded(host);
  await settled(host);
  expect(host.textContent).not.toContain('Noch kein Briefing');
  expect(host.querySelector('input[aria-label="Ergänzung"]')).toBe(input); // dasselbe Feld
  expect(input.value).toBe('Halb getippt');

  const reads = fake.engine.lookup.mock.calls.length;
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('online'));
  await settled(host);
  expect(fake.engine.lookup).toHaveBeenCalledTimes(reads);
});

test('a server error is no unreadable note and is tried again, a note that is not UTF-8 is unreadable and is not', async () => {
  const fake = fakeEngine({ text: null, unknown: false });
  fake.engine.lookup.mockRejectedValueOnce(Object.assign(new Error('Server Error'), { status: 500 }));
  const host = mount(fake.as);
  await vi.waitFor(() => expect(host.textContent).toContain('Das Briefing konnte nicht geladen werden.'));
  expect(host.textContent).not.toContain('lässt sich nicht lesen');
  expect(addButton(host).disabled).toBe(true);
  fake.state.answer = { text: note, unknown: false };
  window.dispatchEvent(new Event('online'));
  await loaded(host);

  const broken = fakeEngine({ text: null, unknown: false });
  broken.engine.lookup.mockRejectedValue(new TypeError('The encoded data was not valid for encoding utf-8'));
  const other = mount(broken.as);
  await vi.waitFor(() => expect(other.textContent).toContain('Das Briefing lässt sich nicht lesen und wird nicht verändert.'));
  const asked = broken.engine.lookup.mock.calls.length;
  window.dispatchEvent(new Event('online'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(broken.engine.lookup.mock.calls.length).toBe(asked);
  expect(addButton(other).disabled).toBe(true);
});

// ---------- Ein Fenster, das nur lesen darf ----------

test('a card of a read-only engine can be read but not ticked, edited or added to, and writes nothing', async () => {
  const fake = fakeEngine({ text: note, unknown: false });
  (fake.engine as { readOnly?: boolean }).readOnly = true; // das zweite Fenster eines Geräts
  const host = mount(fake.as);
  await loaded(host);
  // Die Kästchen sind gesperrt, es gibt keine Stifte zum Bearbeiten und kein Feld zum Ergänzen
  expect(box(host, NAME1)!.disabled).toBe(true);
  expect(box(host, NAME2)!.disabled).toBe(true);
  expect(host.querySelector('button.stift')).toBeNull();
  expect(host.querySelector('form.ergaenzen')).toBeNull();
  expect(host.textContent).toContain(NAME1); // gelesen werden kann die Notiz
  // Auch ein Ereignis, das trotzdem ankommt, schreibt nichts, und das Kästchen zeigt weiter, was in der Notiz steht
  tick(host, NAME1);
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(fake.engine.write).not.toHaveBeenCalled();
  expect(box(host, NAME1)!.checked).toBe(false);
  expect(polite(host).textContent).toBe('');
  expect(alert(host).textContent).toBe('');
});

test('a card of an engine that writes still has its boxes, pens and the form for additions', async () => {
  const fake = fakeEngine({ text: note, unknown: false });
  const host = mount(fake.as);
  await loaded(host);
  expect(box(host, NAME1)!.disabled).toBe(false);
  expect(host.querySelector('button.stift')).not.toBeNull();
  expect(host.querySelector('form.ergaenzen')).not.toBeNull();
});

test('a note written elsewhere in the app shows at once', async () => {
  const fake = fakeEngine({ text: note, unknown: false });
  const host = mount(fake.as);
  await loaded(host);
  await settled(host);
  fake.state.answer = { text: appendErgaenzung(note, 'Neu aus dem Fenster', false), unknown: false };
  announceNoteWrite(fake.as, '05 Daily Notes/2026-10-29.md');
  await vi.waitFor(() => expect(host.textContent).toContain('Neu aus dem Fenster'));
});

test('the card waits for a write from the window', async () => {
  const fake = fakeEngine({ text: note, unknown: false });
  const host = mount(fake.as);
  await loaded(host);
  await settled(host);
  const path = '05 Daily Notes/2026-10-29.md';
  const gate = deferred();
  const written = `${note.trimEnd()}\n- Vom Fenster\n`;
  // Die Aufgabe des Fensters hält an und schreibt erst dann.
  const windowTask = noteQueue(fake.as, path)(async () => {
    await gate.promise;
    fake.state.answer = { text: written, unknown: false };
  });
  tick(host, NAME1);
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(fake.engine.write).not.toHaveBeenCalled();
  gate.release();
  await windowTask;
  await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
  const text = fake.engine.write.mock.calls[0][1];
  expect(text).toContain('- Vom Fenster');
  expect(text).toContain(TASK1.replace('[ ]', '[x]'));
});

// ---------- Die Erinnerungen „Betra anmelden“ und ihre Betra-Nr. ----------

// Wie das Morgenbriefing sie schreibt (Reihenfolge rot, gelb, normal, dann die Aufgabe zum Einlesen), mit erfundenen Abschnitten.
const ROT = '- **<span style="color:#c62828">Betra anmelden bis Fr 18.12.: Muster Abschnitt 1, Mo 01.03.2027 (IB)</span>** %%sperre:IB-2027-03-01-1 rot%%';
const GELB = '- **==Betra anmelden bis Di 22.12.: Muster Abschnitt 2, Fr 05.03.2027 (IB)==** %%sperre:IB-2027-03-05-1 gelb%%';
const NORMAL = '- Betra anmelden bis Do 24.12.: Beispielstrecke Nord, Mo 08.03. bis Mi 10.03.2027 (IB) %%sperre:IB-2027-03-08-1%%';
const EINLESEN = '- [ ] Sperren IB 2027 einlesen (3 neu) %%einlesen:IB-2027@202611251905%%';
const BETRA_NOTE = ['# 2026-12-18', '', '## Morgenbriefing (automatisch)', '### Offene Punkte', ROT, GELB, NORMAL, EINLESEN, ''].join('\n');
const FUER_ROT = 'Betra-Nr. für Betra anmelden bis Fr 18.12.: Muster Abschnitt 1, Mo 01.03.2027 (IB)';
const FUER_GELB = 'Betra-Nr. für Betra anmelden bis Di 22.12.: Muster Abschnitt 2, Fr 05.03.2027 (IB)';
const FUER_NORMAL = 'Betra-Nr. für Betra anmelden bis Do 24.12.: Beispielstrecke Nord, Mo 08.03. bis Mi 10.03.2027 (IB)';

const betraFields = (host: HTMLElement) => [...host.querySelectorAll<HTMLInputElement>('form.betra input')];
const betraField = (host: HTMLElement, name: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);
/** Der Listenpunkt der Zeile `source` der Notiz. */
const itemOf = (host: HTMLElement, md: string, source: string) => host.querySelector(`li[data-line="${md.split('\n').indexOf(source)}"]`)!;

/** Tippt `typed` in das Feld `name` und tippt auf „Eintragen“. */
function enterBetra(host: HTMLElement, name: string, typed: string): void {
  const input = betraField(host, name)!;
  input.value = typed;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const button = [...input.closest('form')!.querySelectorAll('button')].find((b) => b.textContent === 'Eintragen')!;
  button.click();
}

async function mountBetra(text = BETRA_NOTE) {
  const fake = fakeEngine({ text, unknown: false });
  const host = mount(fake.as, '2026-12-18');
  await vi.waitFor(() => expect(itemOf(host, text, EINLESEN)).not.toBeNull());
  await settled(host);
  return { fake, host };
}

test('the reminders show yellow and red and have a field for the Betra number, the task to read in the list has a box instead', async () => {
  const { host } = await mountBetra();
  expect(betraFields(host).map((field) => field.getAttribute('aria-label'))).toEqual([FUER_ROT, FUER_GELB, FUER_NORMAL]);
  for (const field of betraFields(host)) {
    expect(field.type).toBe('text');
    expect(field.getAttribute('inputmode')).toBe('numeric');
    expect(field.getAttribute('autocomplete')).toBe('off');
    expect(field.getAttribute('placeholder')).toBe('Betra-Nr.');
    expect([...field.closest('form')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Eintragen']);
  }
  expect(itemOf(host, BETRA_NOTE, ROT).querySelector('.text strong > .rot')?.textContent).toBe('Betra anmelden bis Fr 18.12.: Muster Abschnitt 1, Mo 01.03.2027 (IB)');
  expect(itemOf(host, BETRA_NOTE, GELB).querySelector('.text strong > mark')?.textContent).toBe('Betra anmelden bis Di 22.12.: Muster Abschnitt 2, Fr 05.03.2027 (IB)');
  expect(itemOf(host, BETRA_NOTE, NORMAL).querySelector('mark, .rot, strong')).toBeNull();
  // Die Erinnerungen haben kein Kästchen: Erledigt sind sie mit der Nummer.
  for (const source of [ROT, GELB, NORMAL]) expect(itemOf(host, BETRA_NOTE, source).querySelector('input[type="checkbox"]')).toBeNull();
  // Die Aufgabe zum Einlesen hat ein Kästchen und kein Feld.
  expect(box(host, 'Sperren IB 2027 einlesen (3 neu)')).not.toBeNull();
  expect(itemOf(host, BETRA_NOTE, EINLESEN).querySelector('form, input[type="text"]')).toBeNull();
  // Vom Markup der Zeilen ist nichts zu sehen.
  for (const raw of ['**', '==', '<span', 'color', '%%', 'sperre']) expect(host.textContent).not.toContain(raw);
});

test('a Betra number goes into the marker of its line, and the line then shows it instead of the field', async () => {
  const { fake, host } = await mountBetra();
  const heard = vi.fn();
  onNoteWrite(fake.as, heard);
  enterBetra(host, FUER_ROT, ' 1234567 ');
  await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
  expect(fake.engine.write.mock.calls[0][1]).toBe(BETRA_NOTE.replace('rot%%', 'rot betra:1234567%%'));
  // Wer sonst in der App diese Notiz zeigt, erfährt es.
  await vi.waitFor(() => expect(heard).toHaveBeenCalledWith('05 Daily Notes/2026-12-18.md'));
  await settled(host);
  const rot = itemOf(host, BETRA_NOTE, ROT);
  expect(rot.querySelector('.betra-nr')?.textContent).toBe('Betra-Nr. 1234567');
  expect(rot.querySelector('form, input[type="text"]')).toBeNull();
  // Die anderen Erinnerungen haben ihr Feld noch, und eine gelungene Änderung meldet nichts.
  expect(betraFields(host).map((field) => field.getAttribute('aria-label'))).toEqual([FUER_GELB, FUER_NORMAL]);
  expect(polite(host).textContent).toBe('');
  expect(alert(host).textContent).toBe('');
});

test.each(['12a4567', '1234', '123456789', '123 4567'])('%s is no Betra number: the form says so and nothing is written', async (typed) => {
  const { fake, host } = await mountBetra();
  enterBetra(host, FUER_ROT, typed);
  const hint = betraField(host, FUER_ROT)!.closest('form')!.querySelector('[role="alert"]');
  await vi.waitFor(() => expect(hint?.textContent).toBe(BETRA_FALSCH));
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(fake.engine.lookupFresh).not.toHaveBeenCalled();
  expect(fake.engine.write).not.toHaveBeenCalled();
  expect(betraField(host, FUER_ROT)!.value).toBe(typed); // das Getippte bleibt zum Verbessern
  // Die anderen Formulare sagen nichts.
  expect(betraField(host, FUER_GELB)!.closest('form')!.querySelector('[role="alert"]')?.textContent).toBe('');
});

test('a wrong number first and then a right one: the hint goes away and the right one is written', async () => {
  const { fake, host } = await mountBetra();
  enterBetra(host, FUER_GELB, '1234');
  const form = betraField(host, FUER_GELB)!.closest('form')!;
  await vi.waitFor(() => expect(form.querySelector('[role="alert"]')?.textContent).toBe(BETRA_FALSCH));
  enterBetra(host, FUER_GELB, '12345');
  await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
  expect(fake.engine.write.mock.calls[0][1]).toBe(BETRA_NOTE.replace('gelb%%', 'gelb betra:12345%%'));
  await settled(host);
  expect(itemOf(host, BETRA_NOTE, GELB).querySelector('.betra-nr')?.textContent).toBe('Betra-Nr. 12345');
});

test('when the reminder is gone from the newest note, nothing is written and the card says so', async () => {
  const { fake, host } = await mountBetra();
  // Inzwischen lief das Morgenbriefing auf einem anderen Gerät neu, ohne diese Erinnerung.
  const newest = BETRA_NOTE.replace(`${ROT}\n`, '');
  fake.state.answer = { text: newest, unknown: false };
  enterBetra(host, FUER_ROT, '1234567');
  await vi.waitFor(() => expect(polite(host).textContent).toBe(STALE_NOTICE));
  await settled(host);
  expect(fake.engine.write).not.toHaveBeenCalled();
  expect(betraField(host, FUER_ROT)).toBeNull(); // die Karte zeigt den neuesten Stand
  expect(betraFields(host)).toHaveLength(2);
});

test('a window that only reads shows a Betra number but has no field for one', async () => {
  const gelb = GELB.replace('gelb%%', 'gelb betra:7654321%%');
  const withNumber = BETRA_NOTE.replace(GELB, gelb);
  const fake = fakeEngine({ text: withNumber, unknown: false });
  (fake.engine as { readOnly?: boolean }).readOnly = true; // das zweite Fenster eines Geräts
  const host = mount(fake.as, '2026-12-18');
  await vi.waitFor(() => expect(itemOf(host, withNumber, gelb)?.querySelector('.betra-nr')?.textContent).toBe('Betra-Nr. 7654321'));
  expect(host.querySelector('form.betra')).toBeNull();
  expect(host.querySelector('input[type="text"]')).toBeNull();
  expect([...host.querySelectorAll('button')].map((b) => b.textContent)).not.toContain('Eintragen');
});

test('after Eintragen the focus moves to the next Betra field, after the last one to the card', async () => {
  const { host } = await mountBetra();
  enterBetra(host, FUER_ROT, '1234567');
  await vi.waitFor(() => expect(document.activeElement).toBe(betraField(host, FUER_GELB)));
  enterBetra(host, FUER_GELB, '2345678');
  await vi.waitFor(() => expect(document.activeElement).toBe(betraField(host, FUER_NORMAL)));
  enterBetra(host, FUER_NORMAL, '3456789');
  await vi.waitFor(() => expect(document.activeElement).toBe(card(host)));
});

test('after Eintragen the focus stays in another field that took it while the number was being written', async () => {
  const { fake, host } = await mountBetra();
  const addField = host.querySelector<HTMLInputElement>('input[aria-label="Ergänzung"]')!;
  // Das Schreiben dauert (`lookupFresh` fragt GitHub), inzwischen tippt man in einem anderen Feld: einem späteren für eine
  // Betra-Nr. oder „Ergänzen“. Dort bleibt der Fokus, sonst gingen die nächsten Tasten ins nächste Feld für eine Betra-Nr.
  for (const [name, nummer, other] of [
    [FUER_ROT, '1234567', () => betraField(host, FUER_NORMAL)!],
    [FUER_GELB, '2345678', () => addField],
  ] as const) {
    const gate = deferred();
    fake.engine.lookupFresh.mockImplementationOnce(async () => {
      await gate.promise;
      return fake.state.answer;
    });
    const writes = fake.engine.write.mock.calls.length;
    enterBetra(host, name, nummer);
    await vi.waitFor(() => expect(card(host).getAttribute('aria-busy')).toBe('true'));
    other().focus();
    gate.release();
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(writes + 1));
    await settled(host);
    await effectsFlushed();
    expect(betraField(host, name)).toBeNull(); // eingetragen
    expect(document.activeElement).toBe(other());
  }
});

test('after Eintragen twice in a row the focus still moves on from the field it was entered from', async () => {
  const { fake, host } = await mountBetra();
  // Das zweite Mal wartet hinter dem ersten, so lange zeigt die Karte den alten Stand: Das Feld, aus dem eingetragen wurde, ist
  // noch da und hat den Fokus. Der geht trotzdem ins nächste Feld.
  const first = deferred();
  const second = deferred();
  for (const gate of [first, second]) {
    fake.engine.lookupFresh.mockImplementationOnce(async () => {
      await gate.promise;
      return fake.state.answer;
    });
  }
  enterBetra(host, FUER_ROT, '1234567');
  enterBetra(host, FUER_ROT, '1234567');
  betraField(host, FUER_ROT)!.focus();
  first.release();
  await vi.waitFor(() => expect(document.activeElement).toBe(betraField(host, FUER_GELB)));
  second.release();
  await settled(host);
  expect(betraField(host, FUER_ROT)).toBeNull();
  expect(document.activeElement).toBe(betraField(host, FUER_GELB));
  expect(fake.engine.write).toHaveBeenCalledTimes(1); // beim zweiten Mal stand die Nummer schon da
});

// happy-dom gibt jedem Element den Fokus, der Browser nur einem, das ihn nehmen kann. Die Karte kann es (für den Fokus nach der
// letzten Betra-Nr.), die Tabulatortaste hält trotzdem nicht an ihr.
test('die Karte selbst kann den Fokus nehmen, die Tabulatortaste hält nicht an ihr', async () => {
  const { host } = await mountBetra();
  expect(card(host).getAttribute('tabindex')).toBe('-1');
});

test('after Eintragen the card does not read the note again, others still hear of it', async () => {
  const { fake, host } = await mountBetra();
  const heard = vi.fn();
  onNoteWrite(fake.as, heard);
  const before = fake.engine.lookup.mock.calls.length;
  enterBetra(host, FUER_ROT, '1234567');
  await vi.waitFor(() => expect(heard).toHaveBeenCalled());
  await settled(host);
  expect(fake.engine.lookup.mock.calls.length).toBe(before);
});

// ---------- Antworten unter einem Punkt ----------

const NOTE_PATH = '05 Daily Notes/2026-10-29.md';
/** Der Hinweis, wenn die Zeile weg ist und das Getippte unten zum Kopieren steht (BriefingCard.tsx). */
const GONE = 'Die Zeile gibt es so nicht mehr. Dein Text steht unten zum Kopieren.';

const bubble = (host: HTMLElement, name: string) => host.querySelector<HTMLButtonElement>(`button.antworten[aria-label="Antworten: ${name}"]`);
const answerField = (host: HTMLElement) => host.querySelector<HTMLInputElement>('input[aria-label="Antwort"]');
const sendButton = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('form.antwort-feld button')].find((b) => b.textContent === 'Senden');
const cancelButton = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('form.antwort-feld button')].find((b) => b.textContent === 'Abbrechen');
/** Der Text des Punkts, unter dem das offene Antwortfeld steht. */
const fieldPoint = (host: HTMLElement) => answerField(host)?.closest('li')?.querySelector('.text')?.textContent?.trim();
const rescued = (host: HTMLElement) => host.querySelector<HTMLTextAreaElement>('.gerettet textarea');

/** Die Karte mit der Notiz, gelesen und ohne laufenden Vorgang. */
async function mountNote() {
  const fake = fakeEngine({ text: note, unknown: false });
  const host = mount(fake.as);
  await loaded(host);
  await settled(host);
  return { fake, host };
}

/** Tippt auf die Sprechblase des Punkts `name` und wartet auf das Feld. */
async function openAnswer(host: HTMLElement, name: string): Promise<void> {
  bubble(host, name)!.click();
  await vi.waitFor(() => expect(answerField(host)).not.toBeNull());
}

/** Tippt `typed` ins offene Feld. */
function typeAnswer(host: HTMLElement, typed: string): void {
  const input = answerField(host)!;
  input.value = typed;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Sendet ab, was im offenen Feld steht, wie mit Enter. */
function submitAnswer(host: HTMLElement): void {
  answerField(host)!.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

/** Tippt `typed` ins offene Feld und sendet es ab. */
function sendAnswer(host: HTMLElement, typed: string): void {
  typeAnswer(host, typed);
  submitAnswer(host);
}

/** Ein anderes Gerät oder Fenster hat die Notiz geändert: Die Karte liest sie neu (wie nach `announceNoteWrite` aus dem Fenster). */
function changedElsewhere(fake: ReturnType<typeof fakeEngine>, text: string): void {
  fake.state.answer = { text, unknown: false };
  announceNoteWrite(fake.as, NOTE_PATH);
}

const pen = (host: HTMLElement, name: string) => host.querySelector<HTMLButtonElement>(`button.stift[aria-label="Bearbeiten: ${name}"]`);
const editField = (host: HTMLElement) => host.querySelector<HTMLInputElement>('input[aria-label="Text bearbeiten"]');
const editButton = (host: HTMLElement, text: string) => [...host.querySelectorAll<HTMLButtonElement>('form.bearbeiten button')].find((b) => b.textContent === text);

/** Tippt auf den Stift der Zeile `name` und wartet auf das Feld zum Bearbeiten. */
async function openEdit(host: HTMLElement, name: string): Promise<void> {
  pen(host, name)!.click();
  await vi.waitFor(() => expect(editField(host)).not.toBeNull());
}

/** Tippt `typed` ins offene Feld zum Bearbeiten. */
function typeEdit(host: HTMLElement, typed: string): void {
  const input = editField(host)!;
  input.value = typed;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Tippt `typed` ins offene Feld zum Bearbeiten und speichert es, wie mit Enter. */
function saveEdit(host: HTMLElement, typed: string): void {
  typeEdit(host, typed);
  editField(host)!.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

test('ist beim Eintragen einer Betra-Nr. ein Antwortfeld offen, springt der Fokus nach dessen veraltetem Senden nicht ins nächste Betra-Feld', async () => {
  const AUFGABE = '- [ ] Muster Punkt zum Antworten';
  const text = BETRA_NOTE.replace(EINLESEN, `${EINLESEN}\n${AUFGABE}`);
  const { fake, host } = await mountBetra(text);
  const gate = deferred();
  fake.engine.lookupFresh
    .mockImplementationOnce(async () => {
      await gate.promise;
      return fake.state.answer;
    })
    // Das Senden liest einen Stand, in dem der Punkt fehlt (auf einem anderen Gerät gelöscht): Es ist veraltet.
    .mockImplementationOnce(async () => ({ text: fake.state.answer.text!.replace(`${AUFGABE}\n`, ''), unknown: false }));
  enterBetra(host, FUER_ROT, '1234567');
  await vi.waitFor(() => expect(card(host).getAttribute('aria-busy')).toBe('true'));
  await openAnswer(host, 'Muster Punkt zum Antworten');
  gate.release();
  await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
  await settled(host);
  expect(answerField(host)).not.toBeNull();
  typeAnswer(host, 'Muster Text');
  sendButton(host)!.focus(); // wie im Browser: Verschwindet das Feld, steht der Fokus in keinem Textfeld
  submitAnswer(host);
  await vi.waitFor(() => expect(rescued(host)?.value).toBe('Muster Text'));
  await effectsFlushed();
  expect(betraFields(host)).not.toContain(document.activeElement);
});

describe('Antworten', () => {
  // Heute ist der 29.10.2026 (12:00 in Wien): Das Datum der Antwort ist der Tag des Antwortens.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-29T11:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('eine Antwort kommt mit dem heutigen Tag unter den Punkt, das Feld geht zu', async () => {
    const { fake, host } = await mountNote();
    const heard = vi.fn();
    onNoteWrite(fake.as, heard);
    await openAnswer(host, NAME1);
    sendAnswer(host, 'Muster folgt');
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
    await settled(host);
    expect(fake.engine.write).toHaveBeenCalledWith(expect.any(String), note.replace(`${TASK1}\n`, `${TASK1}\n  - Antwort (29.10.): Muster folgt %%antwort%%\n`), 'md');
    expect(host.querySelector('form.antwort-feld')).toBeNull();
    // Wer sonst in der App diese Notiz zeigt, erfährt es. Die Antwort steht grau unter dem Punkt, eine gelungene Antwort meldet nichts.
    await vi.waitFor(() => expect(heard).toHaveBeenCalledWith(NOTE_PATH));
    await vi.waitFor(() => expect(host.querySelector('li.antwort')?.textContent).toBe('Antwort (29.10.): Muster folgt'));
    expect(polite(host).textContent).toBe('');
    expect(alert(host).textContent).toBe('');
  });

  test('nach Senden liest die Karte die Notiz nicht noch einmal, andere hören es weiter', async () => {
    const { fake, host } = await mountNote();
    const heard = vi.fn();
    onNoteWrite(fake.as, heard);
    await openAnswer(host, NAME1);
    const before = fake.engine.lookup.mock.calls.length;
    sendAnswer(host, 'Muster folgt');
    await vi.waitFor(() => expect(heard).toHaveBeenCalledWith(NOTE_PATH));
    await settled(host);
    expect(fake.engine.lookup.mock.calls.length).toBe(before);
  });

  test('nur Leerraum schreibt nichts, das Feld bleibt offen', async () => {
    const { fake, host } = await mountNote();
    await openAnswer(host, NAME1);
    sendAnswer(host, '   ');
    sendAnswer(host, ' %% %% ');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fake.engine.lookupFresh).not.toHaveBeenCalled();
    expect(fake.engine.write).not.toHaveBeenCalled();
    expect(answerField(host)).not.toBeNull();
    expect(sendButton(host)!.disabled).toBe(false);
  });

  test('ist der Punkt im neuesten Text weg, wird nichts geschrieben und der Text steht zum Kopieren da', async () => {
    const { fake, host } = await mountNote();
    await openAnswer(host, NAME1);
    // Inzwischen lief das Morgenbriefing auf einem anderen Gerät neu, ohne diesen Punkt.
    fake.state.answer = { text: note.replace(`${TASK1}\n`, ''), unknown: false };
    sendAnswer(host, 'Muster folgt');
    await vi.waitFor(() => expect(polite(host).textContent).toBe(GONE));
    await settled(host);
    expect(fake.engine.write).not.toHaveBeenCalled();
    expect(rescued(host)!.value).toBe('Muster folgt');
    expect(answerField(host)).toBeNull();
  });

  test('ohne Netz bleibt das Feld mit dem Text offen', async () => {
    const { fake, host } = await mountNote();
    await openAnswer(host, NAME1);
    fake.state.answer = { text: null, unknown: true };
    sendAnswer(host, 'Muster folgt');
    await vi.waitFor(() => expect(polite(host).textContent).toBe('Briefing offline nicht verfügbar'));
    await settled(host);
    expect(fake.engine.write).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Antwort"]')!.value).toBe('Muster folgt');
    // Ein neuer Versuch geht, sobald das Netz zurück ist.
    await vi.waitFor(() => expect(sendButton(host)!.disabled).toBe(false));
  });

  test('das Datum ist der Tag des Antwortens, nicht der Tag der Notiz', async () => {
    // Die Notiz vom 28.10., geantwortet wird am 29.10.
    const older = note.replace(/2026-10-29/g, '2026-10-28');
    const fake = fakeEngine({ text: older, unknown: false });
    const host = mount(fake.as, '2026-10-28');
    await loaded(host);
    await settled(host);
    await openAnswer(host, NAME1);
    sendAnswer(host, 'Muster folgt');
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
    expect(fake.engine.write).toHaveBeenCalledWith('05 Daily Notes/2026-10-28.md', older.replace(`${TASK1}\n`, `${TASK1}\n  - Antwort (29.10.): Muster folgt %%antwort%%\n`), 'md');
  });

  // Abbrechen während des Sendens: Das Senden läuft weiter (es lässt sich nicht zurückholen). Öffnet man derweil an einem anderen
  // Punkt ein neues Feld, gehört das Ende des ersten Sendens nur noch dem ersten: Es schließt das neue Feld nicht und legt seinen
  // Text nicht über das Getippte des neuen.

  test('bricht man beim Senden ab und antwortet am nächsten Punkt, bleibt das neue Feld offen, wenn das erste Schreiben fertig ist', async () => {
    const { fake, host } = await mountNote();
    const gate = deferred();
    fake.engine.write.mockImplementationOnce(async (_path: string, text: string) => {
      await gate.promise;
      fake.state.answer = { text, unknown: false };
    });
    await openAnswer(host, NAME1);
    sendAnswer(host, 'Muster folgt');
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1)); // das Schreiben hängt
    cancelButton(host)!.click();
    await vi.waitFor(() => expect(answerField(host)).toBeNull());
    await openAnswer(host, NAME2);
    typeAnswer(host, 'Zweiter Text');
    gate.release();
    await settled(host);
    expect(fake.state.answer.text).toContain(`${TASK1}\n  - Antwort (29.10.): Muster folgt %%antwort%%\n`);
    expect(fieldPoint(host)).toBe(NAME2);
    expect(answerField(host)!.value).toBe('Zweiter Text');
    expect(rescued(host)).toBeNull();
    // Das neue Feld sendet wie jedes andere.
    submitAnswer(host);
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(2));
    await settled(host);
    expect(fake.state.answer.text).toContain(`${TASK2}\n  - Antwort (29.10.): Zweiter Text %%antwort%%\n`);
    expect(answerField(host)).toBeNull();
  });

  test('nach Senden steht der Fokus auf der Sprechblase des Punkts, auch wenn darüber inzwischen eine Zeile dazukam', async () => {
    const { fake, host } = await mountNote();
    await openAnswer(host, NAME2);
    typeAnswer(host, 'Muster folgt');
    const fresh = note.replace(`${TASK2}\n`, `- [ ] Neue Zeile oben\n${TASK2}\n`);
    fake.engine.lookupFresh.mockImplementationOnce(async () => ({ text: fresh, unknown: false }));
    submitAnswer(host);
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
    await settled(host);
    expect(fake.engine.write.mock.calls[0][1]).toContain(`${TASK2}\n  - Antwort (29.10.): Muster folgt %%antwort%%\n`);
    await vi.waitFor(() => expect(document.activeElement).toBe(bubble(host, NAME2)));
  });

  test('wartet hinter dem Senden ein Haken, steht der Fokus nie auf der Sprechblase eines anderen Punkts und danach auf der des Punkts', async () => {
    const { fake, host } = await mountNote();
    const first = deferred();
    const second = deferred();
    const slow = (gate: Promise<void>) => async (_path: string, text: string) => {
      await gate;
      fake.state.answer = { text, unknown: false };
    };
    fake.engine.write.mockImplementationOnce(slow(first.promise)).mockImplementationOnce(slow(second.promise));
    await openAnswer(host, NAME2);
    typeAnswer(host, 'Muster folgt');
    // Auf einem anderen Gerät kam über dem Punkt eine Zeile dazu: Das Senden liest sie frisch, die Karte zeigt sie noch nicht.
    const fresh = note.replace(`${TASK2}\n`, `- [ ] Neue Zeile oben\n${TASK2}\n`);
    fake.engine.lookupFresh.mockImplementationOnce(async () => ({ text: fresh, unknown: false }));
    submitAnswer(host);
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1)); // die Antwort hängt beim Schreiben
    tick(host, NAME1); // ein Haken, während die Antwort unterwegs ist: Er wartet dahinter
    first.release();
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(2)); // die Antwort steht, der Haken hängt
    await vi.waitFor(() => expect(answerField(host)).toBeNull());
    await effectsFlushed();
    // Solange der Haken läuft, zeigt die Karte den Stand vor der Antwort: An der Zeile, an der der Punkt jetzt steht, steht dort
    // noch ein anderer Punkt. Auf dessen Sprechblase (und auf keiner anderen fremden) darf der Fokus nicht stehen.
    expect(card(host).getAttribute('aria-busy')).toBe('true');
    const foreign = [...host.querySelectorAll('button.antworten')].filter((b) => b.getAttribute('aria-label') !== `Antworten: ${NAME2}`);
    expect(foreign.length).toBeGreaterThan(0);
    expect(foreign, `Fokus auf ${document.activeElement?.getAttribute('aria-label')}`).not.toContain(document.activeElement);
    second.release();
    await settled(host);
    expect(fake.state.answer.text).toContain(`${TASK2}\n  - Antwort (29.10.): Muster folgt %%antwort%%\n`);
    expect(fake.state.answer.text).toContain(TASK1.replace('[ ]', '[x]'));
    await vi.waitFor(() => expect(document.activeElement).toBe(bubble(host, NAME2)));
    expect(document.activeElement?.closest('li')?.getAttribute('data-line')).toBe(String(fresh.split('\n').indexOf(TASK2)));
  });

  test('öffnet man ein anderes Antwortfeld, während der Fokus nach dem Senden wartet, steht er danach auf keiner Sprechblase', async () => {
    const { fake, host } = await mountNote();
    const first = deferred();
    const second = deferred();
    const slow = (gate: Promise<void>) => async (_path: string, text: string) => {
      await gate;
      fake.state.answer = { text, unknown: false };
    };
    fake.engine.write.mockImplementationOnce(slow(first.promise)).mockImplementationOnce(slow(second.promise));
    await openAnswer(host, NAME2);
    typeAnswer(host, 'Muster folgt');
    const fresh = note.replace(`${TASK2}\n`, `- [ ] Neue Zeile oben\n${TASK2}\n`);
    fake.engine.lookupFresh.mockImplementationOnce(async () => ({ text: fresh, unknown: false }));
    submitAnswer(host);
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
    tick(host, NAME1); // der Haken wartet hinter der Antwort
    first.release();
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(answerField(host)).toBeNull());
    // Der Wunsch für NAME2 wartet. Jetzt geht ein neues Feld auf, und sein Senden passt nicht mehr (TASK1 ohne Kennung).
    await openAnswer(host, NAME1);
    fake.engine.lookupFresh.mockImplementationOnce(async () => ({ text: fresh.replace('%%todo:AAMkTEST1%%', ''), unknown: false }));
    second.release();
    sendAnswer(host, 'Zweiter Text');
    await settled(host);
    await vi.waitFor(() => expect(rescued(host)?.value).toBe('Zweiter Text'));
    await effectsFlushed();
    expect(document.activeElement).not.toBe(bubble(host, NAME2));
    expect(document.activeElement?.matches('button.antworten') ?? false).toBe(false);
  });

  test('tippt man nach dem Senden schon im Feld Ergänzung, bleibt der Fokus dort', async () => {
    const { fake, host } = await mountNote();
    const gate = deferred();
    fake.engine.write.mockImplementationOnce(async (_path: string, text: string) => {
      await gate.promise;
      fake.state.answer = { text, unknown: false };
    });
    await openAnswer(host, NAME2);
    sendAnswer(host, 'Muster folgt');
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
    const addField = host.querySelector<HTMLInputElement>('input[aria-label="Ergänzung"]')!;
    addField.focus();
    expect(document.activeElement).toBe(addField);
    gate.release();
    await settled(host);
    await effectsFlushed();
    expect(document.activeElement).toBe(addField);
  });

  test('tippt man nach dem Speichern schon im Feld Ergänzung, bleibt der Fokus dort und geht nicht auf den Stift', async () => {
    const { fake, host } = await mountNote();
    const gate = deferred();
    fake.engine.write.mockImplementationOnce(async (_path: string, text: string) => {
      await gate.promise;
      fake.state.answer = { text, unknown: false };
    });
    await openEdit(host, NAME1);
    saveEdit(host, 'Probe neu');
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
    const addField = host.querySelector<HTMLInputElement>('input[aria-label="Ergänzung"]')!;
    addField.focus();
    expect(document.activeElement).toBe(addField);
    gate.release();
    await settled(host);
    await effectsFlushed();
    expect(document.activeElement).toBe(addField);
    expect(document.activeElement).not.toBe(pen(host, NAME1));
  });

  test('klappt man den Abschnitt zu, während die Antwort unterwegs ist, steht der Fokus danach auf der Karte', async () => {
    const { fake, host } = await mountNote();
    const gate = deferred();
    fake.engine.write.mockImplementationOnce(async (_path: string, text: string) => {
      await gate.promise;
      fake.state.answer = { text, unknown: false };
    });
    await openAnswer(host, NAME2);
    sendAnswer(host, 'Muster folgt');
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
    host.querySelector<HTMLButtonElement>('h4.abschnitt > button')!.click(); // der Punkt steht im Text, hat aber keine Sprechblase im Bild
    gate.release();
    await settled(host);
    await vi.waitFor(() => expect(document.activeElement).toBe(card(host)));
  });

  test('wird der Punkt abgehakt, während seine Antwort unterwegs ist, steht der Fokus danach auf seiner Sprechblase', async () => {
    const { fake, host } = await mountNote();
    const first = deferred();
    const second = deferred();
    const slow = (gate: Promise<void>) => async (_path: string, text: string) => {
      await gate;
      fake.state.answer = { text, unknown: false };
    };
    fake.engine.write.mockImplementationOnce(slow(first.promise)).mockImplementationOnce(slow(second.promise));
    await openAnswer(host, NAME2);
    sendAnswer(host, 'Muster folgt');
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
    tick(host, NAME2); // der Punkt selbst: Er steht danach mit einem anderen Kästchen da, als die Antwort ihn kennt
    first.release();
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(document.activeElement).toBe(bubble(host, NAME2)));
    second.release();
    await settled(host);
    expect(fake.state.answer.text).toContain(`${TASK2.replace('[ ]', '[x]')}\n  - Antwort (29.10.): Muster folgt %%antwort%%\n`);
    await effectsFlushed();
    expect(document.activeElement).toBe(bubble(host, NAME2));
  });

  test('bricht man beim Senden ab und ist der erste Punkt dann weg, bleibt das neue Feld, und unten steht nie der abgebrochene Text', async () => {
    /** Erstes Senden an NAME1, das beim Lesen hängt, Abbrechen, neues Feld an NAME2 mit Text. Dann steht `newest` in der Notiz. */
    async function cancelledWhileReading(newest: string) {
      const { fake, host } = await mountNote();
      const gate = deferred();
      fake.engine.lookupFresh.mockImplementationOnce(async () => {
        await gate.promise;
        return fake.state.answer;
      });
      await openAnswer(host, NAME1);
      sendAnswer(host, 'Muster folgt');
      await vi.waitFor(() => expect(fake.engine.lookupFresh).toHaveBeenCalledTimes(1)); // das Lesen hängt
      cancelButton(host)!.click();
      await vi.waitFor(() => expect(answerField(host)).toBeNull());
      await openAnswer(host, NAME2);
      typeAnswer(host, 'Zweiter Text');
      fake.state.answer = { text: newest, unknown: false };
      gate.release();
      await settled(host);
      expect(fake.engine.write).not.toHaveBeenCalled();
      return host;
    }
    // Nur der erste Punkt ist weg: Das Feld am zweiten bleibt offen, mit dem Getippten, und es gibt nichts zum Kopieren.
    const first = await cancelledWhileReading(note.replace(`${TASK1}\n`, ''));
    expect(fieldPoint(first)).toBe(NAME2);
    expect(answerField(first)!.value).toBe('Zweiter Text');
    expect(rescued(first)).toBeNull();
    // Beide sind weg: Zum Kopieren steht der Text des zweiten Felds, nicht der abgebrochene.
    const both = await cancelledWhileReading(note.replace(`${TASK1}\n`, '').replace(`${TASK2}\n`, ''));
    expect(answerField(both)).toBeNull();
    expect(rescued(both)!.value).toBe('Zweiter Text');
  });

  test('sind zwei Antworten unterwegs, schließt das Ende der ersten das Feld der zweiten nicht, und scheitert die zweite, bleibt ihr Text', async () => {
    const { fake, host } = await mountNote();
    const gate = deferred();
    fake.engine.write
      .mockImplementationOnce(async (_path: string, text: string) => {
        await gate.promise;
        fake.state.answer = { text, unknown: false };
      })
      .mockRejectedValueOnce(new Error('voll'));
    await openAnswer(host, NAME1);
    sendAnswer(host, 'Muster folgt');
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
    cancelButton(host)!.click();
    await vi.waitFor(() => expect(answerField(host)).toBeNull());
    await openAnswer(host, NAME2);
    sendAnswer(host, 'Zweiter Text'); // wartet hinter dem ersten
    await vi.waitFor(() => expect(sendButton(host)!.disabled).toBe(true));
    gate.release();
    await vi.waitFor(() => expect(alert(host).textContent).toBe(FAILED));
    await settled(host);
    expect(fake.engine.write).toHaveBeenCalledTimes(2);
    expect(fieldPoint(host)).toBe(NAME2);
    expect(answerField(host)!.value).toBe('Zweiter Text');
    expect(sendButton(host)!.disabled).toBe(false); // ein neuer Versuch geht
  });

  test('ein zweites Senden, während das erste läuft, schreibt die Antwort nicht noch einmal', async () => {
    const { fake, host } = await mountNote();
    const gate = deferred();
    fake.engine.write.mockImplementationOnce(async (_path: string, text: string) => {
      await gate.promise;
      fake.state.answer = { text, unknown: false };
    });
    await openAnswer(host, NAME1);
    sendAnswer(host, 'Muster folgt');
    await vi.waitFor(() => expect(sendButton(host)!.disabled).toBe(true));
    sendAnswer(host, 'Muster folgt');
    gate.release();
    await vi.waitFor(() => expect(host.querySelector('form.antwort-feld')).toBeNull());
    await settled(host);
    expect(fake.engine.write).toHaveBeenCalledTimes(1);
    expect(fake.state.answer.text?.match(/%%antwort%%/g)).toHaveLength(1);
  });

  // Die Notiz ändert sich, während das Feld offen ist (ein anderes Gerät, das Fenster „Frag Claude“): Die Karte liest neu, und das
  // Feld bleibt bei seinem Punkt (`shown`), wie beim Bearbeiten.

  test('rückt der Punkt, während das Feld offen ist, zieht das Feld mit ihm um, und die Antwort landet unter ihm', async () => {
    const { fake, host } = await mountNote();
    await openAnswer(host, NAME1);
    typeAnswer(host, 'Muster folgt');
    // Über dem Punkt ist eine Zeile dazugekommen: Er steht jetzt eine Zeile tiefer.
    const shifted = note.replace(`${TASK1}\n`, `- [ ] Beispiel neu\n${TASK1}\n`);
    const moved = shifted.split('\n').indexOf(TASK1);
    expect(moved).toBe(note.split('\n').indexOf(TASK1) + 1);
    changedElsewhere(fake, shifted);
    await vi.waitFor(() => expect(answerField(host)?.closest('li')?.getAttribute('data-line')).toBe(String(moved)));
    expect(answerField(host)!.closest('li')!.querySelector('.text')?.textContent?.trim()).toBe(NAME1);
    expect(answerField(host)!.value).toBe('Muster folgt'); // das Getippte bleibt
    expect(polite(host).textContent).toBe(''); // umziehen meldet nichts
    submitAnswer(host);
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
    await settled(host);
    expect(fake.engine.write.mock.calls[0][1]).toBe(shifted.replace(`${TASK1}\n`, `${TASK1}\n  - Antwort (29.10.): Muster folgt %%antwort%%\n`));
    expect(answerField(host)).toBeNull();
  });

  test('verschwindet der Punkt, während im Feld etwas steht, geht das Feld zu, und das Getippte steht zum Kopieren da', async () => {
    const { fake, host } = await mountNote();
    await openAnswer(host, NAME1);
    typeAnswer(host, 'Muster folgt');
    changedElsewhere(fake, note.replace(`${TASK1}\n`, ''));
    await vi.waitFor(() => expect(polite(host).textContent).toBe(GONE));
    expect(answerField(host)).toBeNull();
    expect(rescued(host)!.value).toBe('Muster folgt');
    expect(fake.engine.lookupFresh).not.toHaveBeenCalled();
    expect(fake.engine.write).not.toHaveBeenCalled();
  });

  test('verschwindet der Punkt, solange das Feld leer ist, geht es zu, und es bleibt nichts zum Kopieren', async () => {
    const { fake, host } = await mountNote();
    await openAnswer(host, NAME1);
    changedElsewhere(fake, note.replace(`${TASK1}\n`, ''));
    // Der Hinweis verspricht keinen Text zum Kopieren, wo keiner ist.
    await vi.waitFor(() => expect(polite(host).textContent).toBe(STALE_NOTICE));
    expect(answerField(host)).toBeNull();
    expect(host.querySelector('.gerettet')).toBeNull();
    expect(fake.engine.write).not.toHaveBeenCalled();
  });

  // Wer mit der Tastatur antwortet, bleibt beim Punkt: Nach dem Feld steht der Fokus auf seiner Sprechblase (wie nach dem Bearbeiten
  // auf dem Stift), statt ins Leere zu fallen.

  test('nach Senden steht der Fokus auf der Sprechblase des Punkts', async () => {
    const { fake, host } = await mountNote();
    await openAnswer(host, NAME1);
    sendAnswer(host, 'Muster folgt');
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe(`Antworten: ${NAME1}`));
    expect(answerField(host)).toBeNull();
  });

  test('nach Abbrechen und nach Escape im Antwortfeld steht der Fokus auf der Sprechblase', async () => {
    const { fake, host } = await mountNote();
    await openAnswer(host, NAME1);
    cancelButton(host)!.click();
    await vi.waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe(`Antworten: ${NAME1}`));
    await openAnswer(host, NAME2);
    expect(document.activeElement).toBe(answerField(host)); // das Feld hat den Fokus, solange es offen ist
    answerField(host)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe(`Antworten: ${NAME2}`));
    expect(answerField(host)).toBeNull();
    expect(fake.engine.write).not.toHaveBeenCalled();
  });

  test('rückt der Punkt, während das Feld offen ist, steht der Fokus nach Senden auf seiner Sprechblase an der neuen Stelle', async () => {
    const { fake, host } = await mountNote();
    await openAnswer(host, NAME1);
    typeAnswer(host, 'Muster folgt');
    // Über dem Punkt ist eine Zeile dazugekommen: Er steht jetzt eine Zeile tiefer, an seiner alten Stelle steht ein anderer Punkt.
    const shifted = note.replace(`${TASK1}\n`, `- [ ] Beispiel neu\n${TASK1}\n`);
    const moved = shifted.split('\n').indexOf(TASK1);
    expect(moved).toBe(note.split('\n').indexOf(TASK1) + 1);
    changedElsewhere(fake, shifted);
    await vi.waitFor(() => expect(answerField(host)?.closest('li')?.getAttribute('data-line')).toBe(String(moved)));
    submitAnswer(host);
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
    expect(fake.engine.write.mock.calls[0][1]).toBe(shifted.replace(`${TASK1}\n`, `${TASK1}\n  - Antwort (29.10.): Muster folgt %%antwort%%\n`));
    await vi.waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe(`Antworten: ${NAME1}`));
    expect(document.activeElement?.closest('li')?.getAttribute('data-line')).toBe(String(moved));
  });

  test('bricht man das Senden ab und ist der Punkt dann weg, sagt die Karte, dass die Antwort nicht geschrieben wurde', async () => {
    /** Erstes Senden an NAME1, das beim Lesen hängt, Abbrechen, neues Feld an NAME2 mit Text. Dann steht `newest` in der Notiz. */
    async function cancelledWhileReading(newest: string) {
      const { fake, host } = await mountNote();
      const gate = deferred();
      fake.engine.lookupFresh.mockImplementationOnce(async () => {
        await gate.promise;
        return fake.state.answer;
      });
      await openAnswer(host, NAME1);
      sendAnswer(host, 'Muster folgt');
      await vi.waitFor(() => expect(fake.engine.lookupFresh).toHaveBeenCalledTimes(1)); // das Lesen hängt
      cancelButton(host)!.click();
      await vi.waitFor(() => expect(answerField(host)).toBeNull());
      await openAnswer(host, NAME2);
      typeAnswer(host, 'Zweiter Text');
      fake.state.answer = { text: newest, unknown: false };
      gate.release();
      await settled(host);
      expect(fake.engine.write).not.toHaveBeenCalled();
      return host;
    }
    // Nur der erste Punkt ist weg: Die Karte sagt, dass die abgebrochene Antwort nicht geschrieben wurde. Zum Kopieren steht nichts
    // da, und das Feld am zweiten Punkt bleibt mit dem Getippten offen.
    const first = await cancelledWhileReading(note.replace(`${TASK1}\n`, ''));
    expect(polite(first).textContent).toBe(ANSWER_GONE);
    expect(rescued(first)).toBeNull();
    expect(fieldPoint(first)).toBe(NAME2);
    expect(answerField(first)!.value).toBe('Zweiter Text');
    // Beide sind weg: Unten steht der Text des zweiten Felds zum Kopieren, und der Hinweis dazu bleibt.
    const both = await cancelledWhileReading(note.replace(`${TASK1}\n`, '').replace(`${TASK2}\n`, ''));
    expect(rescued(both)!.value).toBe('Zweiter Text');
    expect(polite(both).textContent).toBe(GONE);
  });

  // Abbrechen während des Speicherns einer Bearbeitung: wie beim Antworten. Das Speichern läuft zu Ende, ein neues Feld bleibt, wie es ist.

  test('bricht man ein Speichern ab und bearbeitet gleich eine andere Zeile, bleibt das neue Feld offen, wenn das erste Speichern fertig ist', async () => {
    const { fake, host } = await mountNote();
    const gate = deferred();
    fake.engine.write.mockImplementationOnce(async (_path: string, text: string) => {
      await gate.promise;
      fake.state.answer = { text, unknown: false };
    });
    await openEdit(host, NAME1);
    saveEdit(host, 'Probe neu');
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1)); // das Schreiben hängt
    editButton(host, 'Abbrechen')!.click();
    await vi.waitFor(() => expect(editField(host)).toBeNull());
    await openEdit(host, NAME2);
    typeEdit(host, 'Zweiter Text');
    gate.release();
    await settled(host);
    expect(fake.state.answer.text).toContain('- [ ] Probe neu %%todo:AAMkTEST1%%\n');
    expect(editField(host)?.closest('li')?.getAttribute('data-line')).toBe(String(note.split('\n').indexOf(TASK2)));
    expect(editField(host)!.value).toBe('Zweiter Text');
    expect(editButton(host, 'Speichern')!.disabled).toBe(false);
    expect(rescued(host)).toBeNull();
    // Das neue Feld speichert wie jedes andere.
    saveEdit(host, 'Zweiter Text');
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(2));
    await settled(host);
    expect(fake.state.answer.text).toContain('- [ ] Zweiter Text %%ob:k3x9 todo:AAMkTEST2%%\n');
    expect(editField(host)).toBeNull();
  });

  test('speichert das neue Feld, während das abgebrochene noch läuft, bleibt es gesperrt, bis sein eigenes Speichern fertig ist', async () => {
    const { fake, host } = await mountNote();
    const first = deferred();
    const second = deferred();
    const slow = (gate: Promise<void>) => async (_path: string, text: string) => {
      await gate;
      fake.state.answer = { text, unknown: false };
    };
    fake.engine.write.mockImplementationOnce(slow(first.promise)).mockImplementationOnce(slow(second.promise));
    await openEdit(host, NAME1);
    saveEdit(host, 'Probe neu');
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(1));
    editButton(host, 'Abbrechen')!.click();
    await vi.waitFor(() => expect(editField(host)).toBeNull());
    await openEdit(host, NAME2);
    saveEdit(host, 'Zweiter Text'); // wartet hinter dem ersten
    await vi.waitFor(() => expect(editButton(host, 'Speichern')!.disabled).toBe(true));
    first.release();
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledTimes(2));
    // Das Ende des ersten Speicherns schließt das zweite Feld nicht und gibt seinen Knopf nicht frei: Ein zweites Enter begänne sonst
    // ein zweites Speichern.
    expect(editField(host)!.value).toBe('Zweiter Text');
    expect(editButton(host, 'Speichern')!.disabled).toBe(true);
    second.release();
    await vi.waitFor(() => expect(editField(host)).toBeNull());
    await settled(host);
    expect(fake.state.answer.text).toContain('- [ ] Probe neu %%todo:AAMkTEST1%%\n');
    expect(fake.state.answer.text).toContain('- [ ] Zweiter Text %%ob:k3x9 todo:AAMkTEST2%%\n');
  });
});

test('without a rect the card has the class handy, no style and no button for the big view', async () => {
  const fake = fakeEngine({ text: note, unknown: false });
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  render(h(BriefingCard, { engine: fake.as, day: '2026-10-29' }), host);
  await loaded(host);
  expect(card(host).className).toBe('karte briefing handy');
  expect(card(host).hasAttribute('style')).toBe(false);
  expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Briefing durchgehen')).toBe(false);
});

test('with a rect the card stays as before', async () => {
  const fake = fakeEngine({ text: note, unknown: false });
  const host = mount(fake.as);
  await loaded(host);
  expect(card(host).className).toBe('karte briefing');
  expect(card(host).getAttribute('style')).toContain('width: 600px');
  expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Briefing durchgehen')).toBe(true);
});

// ---------- Eine Antwort löschen ----------

describe('Antwort löschen', () => {
  const ANSWER = '  - Antwort (29.10.): Muster folgt %%antwort%%';
  const withAnswer = note.replace(`${TASK1}\n`, `${TASK1}\n${ANSWER}\n`);
  const ANSWER_NAME = 'Antwort (29.10.): Muster folgt';
  const dialogs = () => [...document.body.querySelectorAll<HTMLDialogElement>('dialog.rueckfrage')];
  const dialogButton = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>('dialog.rueckfrage button')].find((b) => b.textContent === text)!;

  async function mountAnswer() {
    const fake = fakeEngine({ text: withAnswer, unknown: false });
    const host = mount(fake.as);
    await loaded(host);
    await settled(host);
    return { fake, host };
  }

  /** Stift der Antwort, Feld leeren, Speichern. */
  async function emptyAnswer(host: HTMLElement) {
    await openEdit(host, ANSWER_NAME);
    saveEdit(host, '');
  }

  afterEach(() => {
    for (const d of dialogs()) d.remove();
  });

  test('ein geleertes Feld einer Antwort fragt „Antwort löschen?“, Abbrechen lässt das Feld leer offen mit dem Cursor darin', async () => {
    const { fake, host } = await mountAnswer();
    await emptyAnswer(host);
    await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
    expect(dialogs()[0].textContent).toContain('Antwort löschen?');
    expect(dialogButton('Abbrechen')).toBeDefined();
    expect(dialogButton('Löschen')).toBeDefined();
    dialogButton('Abbrechen').click();
    await vi.waitFor(() => expect(dialogs()).toHaveLength(0));
    await vi.waitFor(() => expect(document.activeElement).toBe(editField(host)));
    expect(editField(host)!.value).toBe('');
    expect(fake.engine.write).not.toHaveBeenCalled();
  });

  test('scheitert die Frage Antwort löschen, bleibt das Feld offen und die nächste Frage geht auf', async () => {
    const spy = vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementationOnce(() => {
      throw new Error('geht nicht');
    });
    try {
      const { fake, host } = await mountAnswer();
      await emptyAnswer(host);
      await settled(host);
      expect(dialogs()).toHaveLength(0);
      expect(alert(host).textContent).toBe(FAILED);
      expect(editField(host)).not.toBeNull();
      expect(editField(host)!.value).toBe('');
      await vi.waitFor(() => expect(document.activeElement).toBe(editField(host)));
      expect(fake.engine.write).not.toHaveBeenCalled();
      saveEdit(host, '');
      await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
      dialogButton('Löschen').click();
      await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledWith(expect.any(String), note, 'md'));
    } finally {
      spy.mockRestore();
    }
  });

  test('Löschen nimmt die Antwort aus der Tagesnotiz, das Feld geht zu und der Fokus steht auf der Sprechblase des Punkts', async () => {
    const { fake, host } = await mountAnswer();
    await emptyAnswer(host);
    await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
    dialogButton('Löschen').click();
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledWith(expect.any(String), note, 'md'));
    await settled(host);
    expect(editField(host)).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(bubble(host, NAME1)));
  });

  test('ist die Antwort während der Frage nur gewandert, löscht Löschen sie an ihrer neuen Stelle', async () => {
    const { fake, host } = await mountAnswer();
    await emptyAnswer(host);
    await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
    // Über dem Punkt kommt eine Zeile dazu (ein anderes Gerät): Die Antwort rutscht eine Zeile nach unten, bleibt aber dieselbe.
    const NEUE_ZEILE = '- [ ] Muster neue Zeile %%todo:AAMkTEST0%%';
    const gewandert = withAnswer.replace(`${TASK1}\n`, `${NEUE_ZEILE}\n${TASK1}\n`);
    expect(gewandert).not.toBe(withAnswer);
    changedElsewhere(fake, gewandert);
    await settled(host);
    dialogButton('Löschen').click();
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledWith(expect.any(String), note.replace(`${TASK1}\n`, `${NEUE_ZEILE}\n${TASK1}\n`), 'md'));
    expect(fake.engine.write).toHaveBeenCalledTimes(1);
    await settled(host);
    expect(editField(host)).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(bubble(host, NAME1)));
  });

  test('nach Löschen einer Antwort unter einem Punkt mit Unterpunkt steht der Fokus auf der Sprechblase des Punkts', async () => {
    const mitUnter = note.replace(`${TASK1}\n`, `${TASK1}\n  - [ ] Muster Unterpunkt\n${ANSWER}\n`);
    const fake = fakeEngine({ text: mitUnter, unknown: false });
    const host = mount(fake.as);
    await loaded(host);
    await settled(host);
    await emptyAnswer(host);
    await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
    dialogButton('Löschen').click();
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledWith(expect.any(String), note.replace(`${TASK1}\n`, `${TASK1}\n  - [ ] Muster Unterpunkt\n`), 'md'));
    await settled(host);
    await vi.waitFor(() => expect(document.activeElement).toBe(bubble(host, NAME1)));
  });

  test('steht über der Antwort eine Leerzeile, steht der Fokus nach Löschen auf der Karte', async () => {
    // Über eine Leerzeile hinweg sagt die App nicht, zu welchem Punkt die Antwort gehört (`answerParentLine` gibt `null`).
    const nachLeerzeile = note.replace(`${TASK1}\n`, `${TASK1}\n\n${ANSWER}\n`);
    const fake = fakeEngine({ text: nachLeerzeile, unknown: false });
    const host = mount(fake.as);
    await loaded(host);
    await settled(host);
    await emptyAnswer(host);
    await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
    dialogButton('Löschen').click();
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledWith(expect.any(String), note.replace(`${TASK1}\n`, `${TASK1}\n\n`), 'md'));
    await settled(host);
    await vi.waitFor(() => expect(document.activeElement).toBe(card(host)));
  });

  test('hat der Punkt über der Antwort keine Sprechblase, steht der Fokus nach Löschen auf der Karte', async () => {
    // Ein Punkt ohne Kästchen hat keine Sprechblase (hier steht eine Antwort von Hand darunter): Der Fokus fällt nicht ins Leere.
    const OHNE_KAESTCHEN = '- Muster Hinweiszeile';
    const ohneBlase = note.replace(`${TASK1}\n`, `${TASK1}\n${OHNE_KAESTCHEN}\n${ANSWER}\n`);
    const fake = fakeEngine({ text: ohneBlase, unknown: false });
    const host = mount(fake.as);
    await loaded(host);
    await settled(host);
    await emptyAnswer(host);
    await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
    dialogButton('Löschen').click();
    await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledWith(expect.any(String), note.replace(`${TASK1}\n`, `${TASK1}\n${OHNE_KAESTCHEN}\n`), 'md'));
    await settled(host);
    await vi.waitFor(() => expect(document.activeElement).toBe(card(host)));
  });

  test('ein geleertes Feld eines Punkts fragt nichts und schreibt nichts', async () => {
    const { fake, host } = await mountAnswer();
    await openEdit(host, NAME1);
    saveEdit(host, '');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(dialogs()).toHaveLength(0);
    expect(editField(host)).not.toBeNull();
    expect(fake.engine.write).not.toHaveBeenCalled();
  });

  test('hat die Abendroutine die Antwort inzwischen verarbeitet, löscht Löschen nichts und die Karte sagt es', async () => {
    const { fake, host } = await mountAnswer();
    await emptyAnswer(host);
    await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
    fake.state.answer = { text: withAnswer.replace('%%antwort%%', '%%antwort erledigt%%'), unknown: false };
    dialogButton('Löschen').click();
    await vi.waitFor(() => expect(polite(host).textContent).toBe(STALE_NOTICE));
    expect(fake.engine.write).not.toHaveBeenCalled();
  });

  // Die Antwort ändert sich, während die Frage offen ist (ein anderes Gerät schreibt sie um): Gelöscht wird nur, was man gesehen hat.

  test('wurde die Antwort während der Frage woanders umgeschrieben, löscht Löschen nichts und die Karte sagt es', async () => {
    // Die Antwort trägt hier eine Kennung: So findet die Karte sie beim Neulesen trotz neuem Text wieder, und das Feld bleibt mit der
    // neuen Fassung offen (ohne Kennung ginge es gleich zu, siehe `shown`). Die Uhr ist unecht, damit der Hinweis vom Neulesen ablaufen kann.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      const tagged = withAnswer.replace('Muster folgt %%antwort%%', 'Muster folgt %%antwort%% %%ob:m1x2%%');
      const rewritten = tagged.replace('Muster folgt', 'Muster anders'); // noch unverarbeitet, nur der Text ist ein anderer
      const fake = fakeEngine({ text: tagged, unknown: false });
      const host = mount(fake.as);
      await loaded(host);
      await settled(host);
      await emptyAnswer(host);
      await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
      changedElsewhere(fake, rewritten);
      await vi.waitFor(() => expect(polite(host).textContent).toBe(STALE_NOTICE));
      expect(editField(host)).not.toBeNull();
      // Die Frage steht länger offen, als ein Hinweis stehen bleibt (8 Sekunden): Der Hinweis vom Neulesen ist weg.
      vi.advanceTimersByTime(8000);
      await vi.waitFor(() => expect(polite(host).textContent).toBe(''));
      dialogButton('Löschen').click();
      await vi.waitFor(() => expect(dialogs()).toHaveLength(0));
      await settled(host);
      await vi.advanceTimersByTimeAsync(30);
      expect(fake.engine.write).not.toHaveBeenCalled();
      expect(polite(host).textContent).toBe(STALE_NOTICE);
      // Das Feld bleibt leer offen. Noch einmal Speichern fragt neu, und Löschen nimmt dann die Antwort, wie sie jetzt dasteht.
      expect(editField(host)!.value).toBe('');
      saveEdit(host, '');
      await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
      dialogButton('Löschen').click();
      await vi.waitFor(() => expect(fake.engine.write).toHaveBeenCalledWith(expect.any(String), note, 'md'));
    } finally {
      vi.useRealTimers();
    }
  });

  test('ein zweites Speichern, solange die Frage offen ist, stellt keine zweite, und verschwindet die Karte, bleibt keine Frage stehen', async () => {
    const { fake, host } = await mountAnswer();
    await emptyAnswer(host);
    await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
    saveEdit(host, '');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(dialogs()).toHaveLength(1);
    render(null, host); // zurück-Wischen mitten in der Frage
    await vi.waitFor(() => expect(dialogs()).toHaveLength(0));
    expect(fake.engine.write).not.toHaveBeenCalled();
  });
});

// ---------- Derselbe Haken in der Liste der offenen Punkte ----------

describe('the same tick in the list of open points', () => {
  const DAY = '2027-01-04';
  const PATH = '05 Daily Notes/2027-01-04.md';
  // Der erste Punkt steht mit seiner Kennung auch in `LISTE`, der zweite (zum Beispiel aus Outlook) hat keine.
  const LISTED = 'Liste A einspielen (22.12., Musterplanung)';
  const UNLISTED = 'Muster anrufen';
  const briefing = [
    '# 2027-01-04',
    '',
    '## Morgenbriefing (automatisch)',
    '',
    '**Fällig**',
    `- [ ] ${LISTED} %%quelle:[[2026-12-22]] punkt:5e6f7a8b%%`,
    `- [ ] ${UNLISTED} %%todo:AAMkTEST4%%`,
    '',
  ].join('\n');
  const ticked = (md: string) => md.replace('- [ ] Liste A', '- [x] Liste A');

  /** Wie `fakeEngine`, aber mit mehreren Dateien: Notiz und Liste ändern sich getrennt. */
  function filesEngine() {
    const files: Record<string, string> = { [PATH]: briefing, [PUNKTE_PATH]: LISTE };
    const read = async (path: string): Promise<Answer> => ({ text: files[path] ?? null, unknown: false });
    const engine = {
      readOnly: false,
      peek: vi.fn(async (path: string): Promise<string | null> => files[path] ?? null),
      lookup: vi.fn(read),
      lookupFresh: vi.fn(read),
      write: vi.fn(async (path: string, text: string): Promise<void> => {
        files[path] = text;
      }),
      addRemoteChangeListener: vi.fn(() => () => undefined),
    };
    /** Womit die Liste bisher gelesen wurde, je Lesen ein Eintrag. Ein Haken braucht `peek` und `lookupFresh`. */
    const listReads = () =>
      (['lookup', 'peek', 'lookupFresh'] as const).flatMap((name) => engine[name].mock.calls.filter(([path]) => path === PUNKTE_PATH).map(() => name));
    return { engine, files, read, listReads, as: engine as unknown as SyncEngine };
  }

  async function mountBriefing(fake: ReturnType<typeof filesEngine>): Promise<HTMLElement> {
    const host = mount(fake.as, DAY);
    await vi.waitFor(() => expect(box(host, LISTED)).not.toBeNull());
    await settled(host);
    return host;
  }

  const saysNothing = (host: HTMLElement) => expect([polite(host).textContent, alert(host).textContent]).toEqual(['', '']);

  test('a tick at a line with punkt: stands in the note first and then in the list, and taken away it is gone from both', async () => {
    const fake = filesEngine();
    const host = await mountBriefing(fake);
    tick(host, LISTED);
    await vi.waitFor(() => expect(fake.files).toEqual({ [PATH]: ticked(briefing), [PUNKTE_PATH]: ticked(LISTE) }));
    await vi.waitFor(() => expect(box(host, LISTED)!.checked).toBe(true));
    tick(host, LISTED);
    await vi.waitFor(() => expect(fake.files).toEqual({ [PATH]: briefing, [PUNKTE_PATH]: LISTE }));
    expect(fake.engine.write.mock.calls.map(([path]) => path)).toEqual([PATH, PUNKTE_PATH, PATH, PUNKTE_PATH]);
    await settled(host);
    saysNothing(host);
  });

  test('at a line without punkt: the list is not even read', async () => {
    const fake = filesEngine();
    const host = await mountBriefing(fake);
    tick(host, UNLISTED);
    tick(host, LISTED); // steht dieser in der Liste, wäre auch der davor schon dort angekommen
    await vi.waitFor(() => expect(fake.files[PUNKTE_PATH]).toBe(ticked(LISTE)));
    expect(fake.files[PATH]).toBe(briefing.replaceAll('- [ ]', '- [x]'));
    expect(fake.listReads()).toEqual(['peek', 'lookupFresh']); // nur der zweite Haken
  });

  const obstacles: [string, (fake: ReturnType<typeof filesEngine>) => void][] = [
    ['the list is missing', (fake) => void delete fake.files[PUNKTE_PATH]],
    ['the point is not in the list', (fake) => void (fake.files[PUNKTE_PATH] = LISTE.replace('punkt:5e6f7a8b', 'punkt:ffffffff'))],
    [
      'the network is gone and the list is not on the device',
      (fake) => {
        fake.engine.peek.mockResolvedValue(null);
        fake.engine.lookupFresh.mockImplementation(async (path) => (path === PUNKTE_PATH ? { text: null, unknown: true } : fake.read(path)));
      },
    ],
    [
      'the list can not be written',
      (fake) =>
        void fake.engine.write.mockImplementation(async (path, text) => {
          if (path === PUNKTE_PATH) throw new Error('voll');
          fake.files[path] = text;
        }),
    ],
  ];

  test.each(obstacles)('when %s the tick stays in the note, nothing else changes, and the card says nothing', async (_case, obstacle) => {
    const fake = filesEngine();
    obstacle(fake);
    const before = { ...fake.files };
    const host = await mountBriefing(fake);
    tick(host, LISTED);
    await vi.waitFor(() => expect(fake.listReads()).toContain('lookupFresh'));
    await settled(host);
    await effectsFlushed();
    expect(fake.files).toEqual({ ...before, [PATH]: ticked(briefing) });
    expect(box(host, LISTED)!.checked).toBe(true);
    saysNothing(host);
  });

  test('two quick taps on the same box end the same in both files', async () => {
    const fake = filesEngine();
    const host = await mountBriefing(fake);
    // Das erste Lesen der Liste dauert, das zweite nicht: Überholte der zweite Tipp den ersten, bliebe der Haken in der Liste stehen.
    const gate = deferred();
    let first = true;
    fake.engine.lookupFresh.mockImplementation(async (path) => {
      const answer = await fake.read(path);
      if (path === PUNKTE_PATH && first) {
        first = false;
        await gate.promise;
      }
      return answer;
    });
    tick(host, LISTED);
    await vi.waitFor(() => expect(box(host, LISTED)!.checked).toBe(true));
    tick(host, LISTED);
    await vi.waitFor(() => expect(box(host, LISTED)!.checked).toBe(false));
    await settled(host);
    gate.release();
    const listWrites = () => fake.engine.write.mock.calls.filter(([path]) => path === PUNKTE_PATH).map(([, text]) => text);
    await vi.waitFor(() => expect(listWrites()).toEqual([ticked(LISTE), LISTE]));
    expect(fake.files).toEqual({ [PATH]: briefing, [PUNKTE_PATH]: LISTE });
  });

  test('the card does not wait for the list: it is done once the note is written, and the next tick goes through', async () => {
    const fake = filesEngine();
    const host = await mountBriefing(fake);
    fake.engine.lookupFresh.mockImplementation((path) => (path === PUNKTE_PATH ? new Promise<Answer>(() => undefined) : fake.read(path)));
    tick(host, LISTED);
    await vi.waitFor(() => expect(fake.listReads()).toContain('lookupFresh')); // die Liste antwortet nie
    await settled(host);
    tick(host, UNLISTED);
    await vi.waitFor(() => expect(fake.files[PATH]).toBe(briefing.replaceAll('- [ ]', '- [x]')));
    await settled(host);
    saysNothing(host);
  });

  test('a tick that does not get into the note does not get into the list either', async () => {
    const fake = filesEngine();
    const host = await mountBriefing(fake);
    fake.engine.write.mockRejectedValueOnce(new Error('voll'));
    tick(host, LISTED);
    await vi.waitFor(() => expect(alert(host).textContent).toBe(FAILED));
    await settled(host);
    // Inzwischen hat die Zeile auf einem anderen Gerät einen anderen Text bekommen: Der Tipp ist veraltet.
    fake.files[PATH] = briefing.replace('Liste A einspielen', 'Liste A heute einspielen');
    tick(host, LISTED);
    await vi.waitFor(() => expect(polite(host).textContent).toBe(STALE_NOTICE));
    await settled(host);
    await effectsFlushed();
    expect(fake.listReads()).toEqual([]);
    expect(fake.files[PUNKTE_PATH]).toBe(LISTE);
  });

  test('a tick that comes from the list shows in the open card and does not go back to the list', async () => {
    const fake = filesEngine();
    const host = await mountBriefing(fake);
    await spiegleInsBriefing(fake.as, DAY, '5e6f7a8b', true);
    await vi.waitFor(() => expect(box(host, LISTED)!.checked).toBe(true));
    await effectsFlushed();
    expect(fake.listReads()).toEqual([]);
  });
});
