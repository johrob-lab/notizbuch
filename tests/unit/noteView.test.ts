import { Fragment, h, render } from 'preact';
import { afterEach, expect, test, vi } from 'vitest';
import { renderNote } from '../../src/lib/markdown';
import { noteToVNodes, type NoteContext } from '../../src/ui/noteView';
import { fixture, lineOf } from './helpers';

// Die Tagesnotiz als Bauteile der Karte: Kästchen und Stift sind echte Elemente mit eigenen Handlern, und nur bekannte
// Elemente kommen durch. Die Notiz kann Text aus Mails enthalten, daraus darf nie Markup mit Wirkung werden.

const note = fixture('05 Daily Notes/2026-10-29.md');
const lines = note.split('\n');
const task1 = lineOf(note, 'Liste Planobjekte');
const task2 = lineOf(note, 'Urlaube im Plan');
const done = lineOf(note, 'Reorga abstimmen');
const termin = lineOf(note, '08:00 bis 14:00');

const hosts: HTMLElement[] = [];

function context(md: string, over: Partial<NoteContext> = {}): NoteContext {
  return {
    lines: md.split('\n'),
    editing: null,
    answering: null,
    draft: { current: '' },
    onToggle: vi.fn(),
    onEdit: vi.fn(),
    onDraft: vi.fn(),
    onSave: vi.fn(),
    onCancel: vi.fn(),
    onBetra: vi.fn(),
    onAnswerStart: vi.fn(),
    onAnswer: vi.fn(async () => true),
    onAnswerCancel: vi.fn(),
    ...over,
  };
}

function show(html: string, ctx: NoteContext): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  render(h(Fragment, null, noteToVNodes(html, ctx)), host);
  return host;
}

afterEach(() => {
  for (const host of hosts.splice(0)) {
    render(null, host);
    host.remove();
  }
});

const boxes = (host: HTMLElement) => [...host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
const pencils = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('button.stift')];

test('tasks get a real checkbox named after their visible text, and every list item gets a pencil', () => {
  const host = show(renderNote(note), context(note));
  expect(boxes(host).map((b) => [b.getAttribute('aria-label'), b.checked])).toEqual([
    ['Liste Planobjekte ergänzen (fällig 30.10.)', false],
    ['Urlaube im Plan nachziehen', false],
    ['Reorga abstimmen', true],
  ]);
  expect(pencils(host).map((b) => b.getAttribute('aria-label'))).toEqual([
    'Bearbeiten: 08:00 bis 14:00 Abstimmung Beispiel 2027 (Musterstadt)',
    'Bearbeiten: Liste Planobjekte ergänzen (fällig 30.10.)',
    'Bearbeiten: Urlaube im Plan nachziehen',
    'Bearbeiten: Reorga abstimmen',
    'Bearbeiten: Max Muster, Freigabe Beispiel, bittet um Rückmeldung',
    'Bearbeiten: nichts',
  ]);
});

test('no marker shows up anywhere, not in the text and not in an attribute', () => {
  const host = show(renderNote(note), context(note));
  expect(host.textContent).not.toContain('%%');
  expect(host.innerHTML).not.toContain('%%');
  expect(host.innerHTML).not.toContain('todo:');
});

test('the headings of the note become plain headings of one level, and the text stays', () => {
  const host = show(renderNote(note), context(note));
  expect([...host.querySelectorAll('h4')].map((e) => e.textContent)).toEqual([
    '2026-10-29',
    'Morgenbriefing (automatisch)',
    'Termine heute',
    'Offene Punkte',
    'Mails',
    'Abendüberblick (automatisch)',
    'Offene Punkte',
  ]);
  expect(host.querySelector('h1,h2,h3,h5,h6')).toBeNull();
  expect(host.textContent).toContain('Max Muster, Freigabe Beispiel, bittet um Rückmeldung');
});

test('a tap on a checkbox reports the line and the source line as it was shown, with its markers', () => {
  const ctx = context(note);
  const host = show(renderNote(note), ctx);
  boxes(host)[0].dispatchEvent(new Event('change', { bubbles: true }));
  expect(ctx.onToggle).toHaveBeenCalledWith(task1, lines[task1]);
  expect(lines[task1]).toContain('%%todo:AAMkTEST1%%');
  boxes(host)[2].dispatchEvent(new Event('change', { bubbles: true }));
  expect(ctx.onToggle).toHaveBeenLastCalledWith(done, lines[done]);
});

test('a tap on a pencil reports the line and the source line as it was shown', () => {
  const ctx = context(note);
  const host = show(renderNote(note), ctx);
  pencils(host)[2].click();
  expect(ctx.onEdit).toHaveBeenCalledWith(task2, lines[task2]);
  pencils(host)[0].click();
  expect(ctx.onEdit).toHaveBeenLastCalledWith(termin, lines[termin]);
});

test('a tap on a checkbox is never taken back, and nothing is disabled so that nothing blinks while the card writes', () => {
  const host = show(renderNote(note), context(note));
  const tap = new MouseEvent('click', { bubbles: true, cancelable: true });
  boxes(host)[0].dispatchEvent(tap);
  expect(tap.defaultPrevented).toBe(false);
  expect(boxes(host).some((b) => b.disabled)).toBe(false);
  expect(pencils(host).some((b) => b.disabled)).toBe(false);
});

test('while a line is being edited, the pencils of the other lines are disabled and so is the checkbox of the edited line', () => {
  const host = show(renderNote(note), context(note, { editing: { line: task2, saving: false }, draft: { current: 'x' } }));
  expect(pencils(host).every((b) => b.disabled)).toBe(true);
  const own = host.querySelector(`li[data-line="${task2}"] input[type=checkbox]`) as HTMLInputElement;
  expect(own.disabled).toBe(true);
});

test('only list items get a pencil: a quote, a paragraph and a heading do not', () => {
  const md = '# Titel\n\nText mit **Fett**\n\n> - [ ] Zitat\n\n- [ ] Echt\n  - Kind\n';
  const host = show(renderNote(md), context(md));
  expect(pencils(host).map((b) => b.getAttribute('aria-label'))).toEqual(['Bearbeiten: Echt', 'Bearbeiten: Kind']);
  expect(boxes(host)).toHaveLength(1);
  expect(host.querySelector('strong')?.textContent).toBe('Fett');
  expect(host.textContent).toContain('Zitat');
});

test('the line that is being edited shows an input with the draft instead of the text, and keeps its checkbox', () => {
  const ctx = context(note, { editing: { line: task2, saving: false }, draft: { current: 'Neuer Text' } });
  const host = show(renderNote(note), ctx);
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Text bearbeiten"]')!;
  expect(input.value).toBe('Neuer Text');
  expect(input.closest('li')?.getAttribute('data-line')).toBe(String(task2));
  expect(input.closest('li')?.querySelector('input[type=checkbox]')).not.toBeNull();
  expect(input.closest('li')?.textContent).not.toContain('Urlaube im Plan');
  // Der Stift der Zeile ist dann nicht da, die anderen Zeilen sind unverändert.
  expect(pencils(host).map((b) => b.getAttribute('aria-label'))).not.toContain('Bearbeiten: Urlaube im Plan nachziehen');
  expect(host.querySelectorAll('input[aria-label="Text bearbeiten"]')).toHaveLength(1);
});

test('typing, Enter, Escape and the buttons of the input report to the card', () => {
  const ctx = context(note, { editing: { line: task2, saving: false }, draft: { current: 'Alt' } });
  const host = show(renderNote(note), ctx);
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Text bearbeiten"]')!;
  input.value = 'Neu getippt';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  expect(ctx.onDraft).toHaveBeenCalledWith('Neu getippt');

  const form = input.closest('form')!;
  const submit = new Event('submit', { bubbles: true, cancelable: true });
  form.dispatchEvent(submit);
  expect(submit.defaultPrevented).toBe(true);
  expect(ctx.onSave).toHaveBeenCalledTimes(1);
  expect(ctx.onSave).toHaveBeenCalledWith('Neu getippt'); // der Text im Feld, nicht der alte

  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  input.dispatchEvent(escape);
  expect(ctx.onCancel).toHaveBeenCalledTimes(1);

  const buttons = [...form.querySelectorAll('button')];
  expect(buttons.map((b) => b.textContent)).toEqual(['Speichern', 'Abbrechen']);
  buttons[1].click();
  expect(ctx.onCancel).toHaveBeenCalledTimes(2);
});

test('the input holds what is typed itself: it keeps it without the card drawing the note again, and Save is locked while saving', async () => {
  const ctx = context(note, { editing: { line: task2, saving: false }, draft: { current: 'Alt' } });
  const nodes = noteToVNodes(renderNote(note), ctx);
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  render(h(Fragment, null, nodes), host);
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Text bearbeiten"]')!;
  expect(input.value).toBe('Alt'); // beginnt mit dem Text, den die Karte kennt

  // Die Bauteile werden nicht noch einmal gebaut: Das Feld zeichnet sich allein.
  const created = vi.spyOn(document, 'createElement');
  for (const typed of ['N', 'Ne', 'Neu']) {
    input.value = typed;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(input.value).toBe('Neu');
  expect(created.mock.calls.filter(([name]) => name === 'template')).toEqual([]);
  created.mockRestore();

  // Das Feld lässt sich nicht erneut absenden, solange gespeichert wird.
  const saving = show(renderNote(note), context(note, { editing: { line: task2, saving: true }, draft: { current: 'Alt' } }));
  const save = [...saving.querySelectorAll('form.bearbeiten button')].find((b) => b.textContent === 'Speichern') as HTMLButtonElement;
  expect(save.disabled).toBe(true);
});

test('an edit of a task with a nested list keeps the nested list', () => {
  const md = '- [ ] Eltern %%m%%\n  - Kind\n';
  const host = show(renderNote(md), context(md, { editing: { line: 0, saving: false }, draft: { current: 'Eltern neu' } }));
  const parent = host.querySelector('li[data-line="0"]')!;
  expect(parent.querySelector('input[aria-label="Text bearbeiten"]')).not.toBeNull();
  expect(parent.querySelector('li[data-line="1"]')?.textContent).toContain('Kind');
});

test('an embed shows the neutral hint', () => {
  const md = '- [ ] Skizze ![[a.svg]]\n';
  const host = show(renderNote(md), context(md));
  expect(host.querySelector('.anhang')?.textContent).toBe('Anhang');
  expect(host.textContent).not.toContain('a.svg');
});

test('links: days open in the app, web links open elsewhere without access to the app, everything else is text', () => {
  const html =
    '<p><a href="#/tag/2026-10-30">Morgen</a> <a href="https://example.org/x">Extern</a> <a href="javascript:alert(1)">Skript</a> <a href="data:text/html,x">Daten</a> <a href="//evil.example/x">Relativ</a> <a href="#/besprechung/x/1">Anderes</a></p>';
  const host = show(html, context(''));
  const anchors = [...host.querySelectorAll('a')];
  expect(anchors.map((a) => a.getAttribute('href'))).toEqual(['#/tag/2026-10-30', 'https://example.org/x']);
  expect(anchors[0].hasAttribute('target')).toBe(false);
  expect(anchors[1].getAttribute('target')).toBe('_blank');
  expect(anchors[1].getAttribute('rel')).toBe('noopener noreferrer');
  expect(host.textContent).toContain('Skript');
  expect(host.textContent).toContain('Daten');
  expect(host.textContent).toContain('Relativ');
  expect(host.textContent).toContain('Anderes');
});

test('links into the list of open points open in the app, with and without a topic, every other address of the app is text', () => {
  const ja = ['#/todos', '#/todos/Musterplanung%202027', '#/todos/Haus%20%2F%20Garten'];
  const nein = ['#/todos/a/b', '#/todos/', '#/todos/%E0%A4%A', '#/todosliste', '#/einstellungen', '#/besprechungen', '#/jahr/2027', '#/woche/2026-W44', '/notizbuch/#/todos'];
  const host = show(`<p>Siehe ${[...ja, ...nein].map((href) => `<a href="${href}">${href}</a>`).join(' ')}</p>`, context(''));
  const anchors = [...host.querySelectorAll('a')];
  expect(anchors.map((a) => a.getAttribute('href'))).toEqual(ja);
  expect(anchors.some((a) => a.hasAttribute('target'))).toBe(false);
  for (const href of nein) expect(host.textContent).toContain(href);
});

// ---------- Die Themenzeile des Briefings ----------

const THEMEN = '[[_Offene Punkte#Vermutlich erledigt|Vermutlich erledigt 3]] · [[_Offene Punkte#Musterplanung 2027|Musterplanung 2027 95]] · [[_Offene Punkte#Haus / Garten|Haus / Garten 53]]';
/** Die Absätze mit ihrem Text, und die Knöpfe zu den Themen mit ihrem Ziel. */
const absaetze = (host: HTMLElement) => [...host.querySelectorAll('p')].map((p) => p.textContent);
const themen = (host: HTMLElement) => [...host.querySelectorAll('p.themen > a.knopf')].map((a) => `${a.textContent} -> ${a.getAttribute('href')}`);

test('the line with the topics is a row of buttons without the dots, its heading has a line of its own above', () => {
  const md = `- [ ] Muster zusagen\n\n**Alle Punkte nach Thema**\n${THEMEN}\n`;
  const host = show(renderNote(md), context(md));
  expect(themen(host)).toEqual([
    'Vermutlich erledigt 3 -> #/todos/Vermutlich%20erledigt',
    'Musterplanung 2027 95 -> #/todos/Musterplanung%202027',
    'Haus / Garten 53 -> #/todos/Haus%20%2F%20Garten',
  ]);
  const [kopf, zeile, ...rest] = [...host.querySelectorAll('p')];
  expect(rest).toEqual([]);
  expect(kopf.innerHTML).toBe('<strong>Alle Punkte nach Thema</strong>'); // wie die Überschriften der anderen Blöcke
  expect(zeile.previousElementSibling).toBe(kopf);
  expect([...zeile.childNodes].every((node) => node.nodeName === 'A')).toBe(true);
  expect(host.textContent).not.toContain('·');
});

test('the row stands alone without a heading, also with a single topic, and over several lines', () => {
  for (const [md, zahl] of [[THEMEN, 3], [THEMEN.replaceAll(' · ', ' ·\n'), 3], ['[[_Offene Punkte]]', 1]] as const) {
    const host = show(renderNote(md), context(md));
    expect(themen(host), md).toHaveLength(zahl);
    expect(host.querySelectorAll('p'), md).toHaveLength(1);
    expect(host.textContent, md).not.toContain('·');
  }
});

test('in a sentence or beside other links the links to the list stay in the text, and nothing is left out', () => {
  for (const [md, text] of [
    ['Mehr steht in [[_Offene Punkte|der Liste]] · siehe dort.', 'Mehr steht in der Liste · siehe dort.'],
    [`**Themen** (neu) ${THEMEN}`, '**Themen** (neu) Vermutlich erledigt 3 · Musterplanung 2027 95 · Haus / Garten 53'.replaceAll('**', '')],
    ['[[_Offene Punkte#Mails|Mails 17]] · [[2026-10-28|gestern]]', 'Mails 17 · gestern'],
    [`${THEMEN} und mehr`, 'Vermutlich erledigt 3 · Musterplanung 2027 95 · Haus / Garten 53 und mehr'],
  ]) {
    const host = show(renderNote(md), context(md));
    expect(host.querySelector('.themen, .knopf'), md).toBeNull();
    expect(absaetze(host), md).toEqual([text]);
    expect(host.querySelector('a[href^="#/todos"]'), md).not.toBeNull();
  }
});

test('raw markup from a hostile note has no effect: no scripts, no images, no frames, no handlers, no styles', () => {
  const html =
    '<p onclick="alert(1)" style="position:fixed" class="x" id="y">Hallo<script>alert(1)</script><img src="https://evil.example/p.png" onerror="alert(2)" alt="Bild"><iframe src="https://evil.example"></iframe></p>' +
    '<div onmouseover="alert(3)"><form action="https://evil.example"><input name="pw"><button>Los</button></form></div><style>body{display:none}</style><svg onload="alert(4)"><circle/></svg>';
  const host = show(html, context(''));
  expect(host.querySelector('script,img,iframe,style,form,svg,div')).toBeNull();
  expect(host.querySelector('input,button')).toBeNull();
  for (const el of host.querySelectorAll('*')) {
    expect([...el.attributes].map((a) => a.name)).toEqual([]);
  }
  expect(host.textContent).toContain('Hallo');
  expect(host.textContent).not.toContain('alert');
  expect(host.textContent).not.toContain('display:none');
});

test('text is never read as markup', () => {
  const md = '- <b>fett</b> & "zitat" <script>x</script>\n';
  const host = show(renderNote(md), context(md));
  expect(host.querySelector('b,script')).toBeNull();
  expect(host.textContent).toContain('<b>fett</b> & "zitat" <script>x</script>');
});

test('tables, code, emphasis and line breaks come through', () => {
  const md = 'Eine `Zeile` mit *Betonung*  \nund Umbruch\n\n| A | B |\n| - | - |\n| 1 | 2 |\n';
  const host = show(renderNote(md), context(md));
  expect(host.querySelector('code')?.textContent).toBe('Zeile');
  expect(host.querySelector('em')?.textContent).toBe('Betonung');
  expect(host.querySelector('br')).not.toBeNull();
  expect([...host.querySelectorAll('td')].map((c) => c.textContent)).toEqual(['1', '2']);
});

test('yellow and red keep nothing of hostile markup but their fixed class', () => {
  const html =
    '<p><mark onclick="alert(1)" style="color:red" class="x">Gelb</mark><span class="rot x" id="y" onclick="alert(2)" style="position:fixed">Rot<img src="https://evil.example/p.png"></span></p>';
  const host = show(html, context(''));
  const mark = host.querySelector('mark')!;
  expect(mark.textContent).toBe('Gelb');
  expect([...mark.attributes].map((a) => a.name)).toEqual([]);
  const rot = host.querySelector('span.rot')!;
  expect(rot.textContent).toBe('Rot');
  expect([...rot.attributes].map((a) => `${a.name}=${a.value}`)).toEqual(['class=rot']);
  expect(host.querySelector('img')).toBeNull();
});

// Eine Erinnerung „Betra anmelden“ in Rot, wie das Morgenbriefing sie schreibt (erfundener Abschnitt).
const ROT = '- **<span style="color:#c62828">Betra anmelden bis Fr 18.12.: Muster Abschnitt 1, Mo 01.03.2027 (IB)</span>** %%sperre:IB-2027-03-01-1 rot%%';

test('while a reminder is being edited it has no field for the Betra number', () => {
  const md = `${ROT}\n`;
  expect(show(renderNote(md), context(md)).querySelector('form.betra')).not.toBeNull();
  const editing = show(renderNote(md), context(md, { editing: { line: 0, saving: false }, draft: { current: 'x' } }));
  expect(editing.querySelector('input[aria-label="Text bearbeiten"]')).not.toBeNull();
  expect(editing.querySelector('form.betra')).toBeNull();
});

test('the field keeps what is typed while its reminder changes, and starts empty for another sperre at the same place', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  const draw = (md: string) => render(h(Fragment, null, noteToVNodes(renderNote(md), context(md))), host);
  const field = () => host.querySelector<HTMLInputElement>('form.betra input')!;
  draw(`${ROT}\n`);
  field().value = '12345';
  field().dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  // Das Morgenbriefing lief neu, die Stufe ist jetzt eine andere: dasselbe Feld, das Getippte bleibt.
  draw(`${ROT.replace(' rot%%', ' gelb%%')}\n`);
  expect(field().value).toBe('12345');
  // An derselben Stelle steht jetzt eine andere Sperre: Ihr Feld beginnt leer.
  draw(`${ROT.replace('IB-2027-03-01-1', 'IB-2027-03-02-1')}\n`);
  expect(field().value).toBe('');
});

test('a list item whose line the note does not know gets no pencil and no checkbox', () => {
  const html = '<ul><li data-line="40"><input type="checkbox" data-line="40"> fremd</li></ul>';
  const host = show(html, context('nur eine Zeile'));
  expect(pencils(host)).toHaveLength(0);
  expect(boxes(host)).toHaveLength(0);
  expect(host.textContent).toContain('fremd');
});

test('the names of the checkbox and the pen at a yellow and a red reminder have no markup', () => {
  const gelb = '- [ ] **==Betra anmelden bis Fr 18.12.: Muster Abschnitt 1, Mo 01.03.2027 (IB)==** %%sperre:IB-2027-03-01-1 gelb%%';
  const rot = '- [ ] **<span style="color:#c62828">Betra anmelden bis Fr 18.12.: Muster Abschnitt 2, Mo 01.03.2027 (IB)</span>** %%sperre:IB-2027-03-02-1 rot%%';
  const md = `${gelb}\n${rot}\n`;
  const host = show(renderNote(md), context(md));
  const names = [...boxes(host), ...pencils(host)].map((el) => el.getAttribute('aria-label') ?? '');
  expect(names).toHaveLength(4);
  for (const name of names) expect(name).not.toMatch(/\*\*|==|<|span|style/);
  expect(names[0]).toBe('Betra anmelden bis Fr 18.12.: Muster Abschnitt 1, Mo 01.03.2027 (IB)');
  expect(names[1]).toBe('Betra anmelden bis Fr 18.12.: Muster Abschnitt 2, Mo 01.03.2027 (IB)');
});

// ---------- Antworten unter einem Punkt ----------

test('Punkte mit Kästchen haben eine Sprechblase, Sperren und Zeilen ohne Kästchen nicht', () => {
  const md = ['- [ ] Muster prüfen', '- [x] Probe erledigt', '- Nur Text', '- [ ] Sperren IB 2027 einlesen %%einlesen:IB-2027%%', '- Betra anmelden %%sperre:IB-2027-03-01-1 gelb%%'].join('\n');
  const host = show(renderNote(md), context(md));
  const namen = [...host.querySelectorAll('button.antworten')].map((b) => b.getAttribute('aria-label'));
  expect(namen).toEqual(['Antworten: Muster prüfen', 'Antworten: Probe erledigt']);
});

test('ein Tipp auf die Sprechblase meldet Zeile und Quelle', () => {
  const md = '- [ ] Muster prüfen';
  const ctx = context(md);
  show(renderNote(md), ctx).querySelector<HTMLButtonElement>('button.antworten')!.click();
  expect(ctx.onAnswerStart).toHaveBeenCalledWith(0, '- [ ] Muster prüfen');
});

test('Antworten sind grau, eine verarbeitete Antwort und ein Hinweis haben keinen Stift', () => {
  const md = ['- [ ] Muster', '  - Antwort (01.12.): neu %%antwort%%', '  - Antwort (30.11.): alt %%antwort erledigt%%', '  - Hinweis (30.11.): Probe'].join('\n');
  const host = show(renderNote(md), context(md));
  expect(host.querySelectorAll('li.antwort')).toHaveLength(3);
  const stifte = [...host.querySelectorAll('button.stift')].map((b) => b.getAttribute('aria-label'));
  expect(stifte).toEqual(['Bearbeiten: Muster', 'Bearbeiten: Antwort (01.12.): neu']);
});

test('beim Antworten steht das Feld unter dem Punkt, Stifte und Sprechblasen sind gesperrt', () => {
  const md = '- [ ] Muster\n- [ ] Probe';
  const ctx = context(md, { answering: { line: 0, saving: false } });
  const host = show(renderNote(md), ctx);
  expect(host.querySelector('li[data-line="0"] form.antwort-feld input[aria-label="Antwort"]')).not.toBeNull();
  expect([...host.querySelectorAll<HTMLButtonElement>('button.stift, button.antworten')].every((b) => b.disabled)).toBe(true);
});

test('Enter sendet, Escape bricht ab, ohne Fenster zum Lesen gibt es keine Sprechblase', () => {
  const md = '- [ ] Muster';
  const ctx = context(md, { answering: { line: 0, saving: false } });
  const host = show(renderNote(md), ctx);
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Antwort"]')!;
  input.value = 'Muster folgt';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const submit = new Event('submit', { bubbles: true, cancelable: true });
  host.querySelector<HTMLFormElement>('form.antwort-feld')!.dispatchEvent(submit);
  expect(submit.defaultPrevented).toBe(true);
  expect(ctx.onAnswer).toHaveBeenCalledWith('Muster folgt');
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(ctx.onAnswerCancel).toHaveBeenCalled();
  expect(show(renderNote(md), context(md, { readOnly: true })).querySelector('button.antworten')).toBeNull();
});

test('das Antwortfeld behält das Getippte, wenn der Punkt an eine andere Stelle rückt', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  // Wie in der Karte: Das Feld meldet, was getippt ist, und die Karte zieht `answering` mit dem Punkt mit.
  const draft = { current: '' };
  const draw = (md: string, line: number) =>
    render(h(Fragment, null, noteToVNodes(renderNote(md), context(md, { answering: { line, saving: false }, draft, onDraft: (text) => void (draft.current = text) }))), host);
  const field = () => host.querySelector<HTMLInputElement>('input[aria-label="Antwort"]')!;
  draw('- [ ] Muster\n- [ ] Probe\n', 1);
  field().value = 'Muster folgt';
  field().dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  // Oben kam ein Punkt dazu: Der beantwortete Punkt steht jetzt eine Zeile tiefer.
  draw('- [ ] Beispiel neu\n- [ ] Muster\n- [ ] Probe\n', 2);
  expect(field().closest('li')?.getAttribute('data-line')).toBe('2');
  expect(field().value).toBe('Muster folgt');
});

// ---------- Ein Feld für Bearbeiten und Antworten ----------

/** Der Knopf `text` im Formular `form` des offenen Felds. */
const fieldButton = (host: HTMLElement, form: string, text: string) => [...host.querySelectorAll<HTMLButtonElement>(`form.${form} button`)].find((b) => b.textContent === text)!;

/** Drückt Escape auf `el`, wie die Tastatur es tut, und gibt das Ereignis zurück. */
function pressEscape(el: Element): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  el.dispatchEvent(event);
  return event;
}

test('Escape on the buttons of an open field cancels only the field', () => {
  const md = '- [ ] Muster\n- [ ] Probe';
  const edit = context(md, { editing: { line: 0, saving: false }, draft: { current: 'Muster' } });
  const editHost = show(renderNote(md), edit);
  expect(pressEscape(fieldButton(editHost, 'bearbeiten', 'Speichern')).defaultPrevented).toBe(true);
  expect(edit.onCancel).toHaveBeenCalledTimes(1);
  expect(pressEscape(fieldButton(editHost, 'bearbeiten', 'Abbrechen')).defaultPrevented).toBe(true);
  expect(edit.onCancel).toHaveBeenCalledTimes(2);
  expect(edit.onAnswerCancel).not.toHaveBeenCalled();

  const answer = context(md, { answering: { line: 1, saving: false } });
  const answerHost = show(renderNote(md), answer);
  expect(pressEscape(fieldButton(answerHost, 'antwort-feld', 'Senden')).defaultPrevented).toBe(true);
  expect(answer.onAnswerCancel).toHaveBeenCalledTimes(1);
  expect(pressEscape(fieldButton(answerHost, 'antwort-feld', 'Abbrechen')).defaultPrevented).toBe(true);
  expect(answer.onAnswerCancel).toHaveBeenCalledTimes(2);
  expect(answer.onCancel).not.toHaveBeenCalled();
});

test('the field to edit and the field to answer keep their names, hints and buttons', () => {
  const md = '- [ ] Muster\n- [ ] Probe';
  const edit = show(renderNote(md), context(md, { editing: { line: 0, saving: false }, draft: { current: 'Muster' } }));
  const editInput = edit.querySelector<HTMLInputElement>('li[data-line="0"] > form.bearbeiten > input[aria-label="Text bearbeiten"]')!;
  expect(editInput.getAttribute('enterkeyhint')).toBe('done');
  expect(editInput.hasAttribute('placeholder')).toBe(false);
  expect([...edit.querySelectorAll('form.bearbeiten button')].map((b) => b.textContent)).toEqual(['Speichern', 'Abbrechen']);

  const answer = show(renderNote(md), context(md, { answering: { line: 1, saving: false } }));
  const answerInput = answer.querySelector<HTMLInputElement>('li[data-line="1"] > form.antwort-feld > input[aria-label="Antwort"]')!;
  expect(answerInput.getAttribute('enterkeyhint')).toBe('send');
  expect(answerInput.getAttribute('placeholder')).toBe('Antwort');
  expect([...answer.querySelectorAll('form.antwort-feld button')].map((b) => b.textContent)).toEqual(['Senden', 'Abbrechen']);
  // Das Antwortfeld steht unter dem Punkt, sein Text bleibt zu sehen.
  expect(answer.querySelector('li[data-line="1"] > .text')?.textContent?.trim()).toBe('Probe');
});
