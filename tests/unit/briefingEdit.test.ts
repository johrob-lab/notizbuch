import { expect, test } from 'vitest';
import { appendErgaenzung, newDailyNote } from '../../src/lib/dailyNote';
import {
  addItemsToNote,
  addToNote,
  answerLine,
  answerState,
  canAnswer,
  answerParentLine,
  cleanAnswer,
  deleteAnswerLine,
  findAnswerPoint,
  BETRA_FALSCH,
  betraNummer,
  betraOf,
  editLine,
  findLine,
  idsOf,
  isDeletableAnswer,
  relocate,
  setBetraLine,
  sperreOf,
  STALE_NOTICE,
  tickLine,
} from '../../src/lib/briefingEdit';
import { fixture, lineOf } from './helpers';

// Die Entscheidungen hinter der Karte „Morgenbriefing“: Jede Änderung geht vom neuesten Text aus, trifft nur die Zeile, die man
// angetippt hat, und lässt alles andere (auch die Marker) unberührt. Stimmt die Zeile nicht mehr, wird nichts geschrieben.

const note = fixture('05 Daily Notes/2026-10-29.md');
const lines = note.split('\n');
const task1 = lineOf(note, 'Liste Planobjekte');
const task2 = lineOf(note, 'Urlaube im Plan');
const done = lineOf(note, 'Reorga abstimmen');
const mail = lineOf(note, 'Max Muster');
const text = (change: ReturnType<typeof tickLine>) => (change.ok ? change.text : null);

test('the notice says what happened and what to do', () => {
  expect(STALE_NOTICE).toBe('Die Zeile hat sich geändert, bitte noch einmal.');
});

test('a tick changes only the line that was tapped and keeps its markers byte for byte', () => {
  const result = text(tickLine(note, task1, lines[task1]));
  expect(result).toBe(note.replace('- [ ] Liste Planobjekte ergänzen (fällig 30.10.) %%todo:AAMkTEST1%%', '- [x] Liste Planobjekte ergänzen (fällig 30.10.) %%todo:AAMkTEST1%%'));
  expect(result!.split('\n')).toHaveLength(lines.length);
});

test('a done task is unticked, again with its markers', () => {
  expect(text(tickLine(note, done, lines[done]))).toBe(note.replace('- [x] Reorga abstimmen %%todo:AAMkTEST3 gemeldet%%', '- [ ] Reorga abstimmen %%todo:AAMkTEST3 gemeldet%%'));
});

test('a tick goes from the newest text: what changed elsewhere in the note stays', () => {
  const newest = note.replace('- nichts', '- etwas Neues von einem anderen Gerät');
  const result = text(tickLine(newest, task2, lines[task2]));
  expect(result).toContain('etwas Neues von einem anderen Gerät');
  expect(result).toContain('- [x] Urlaube im Plan nachziehen %%ob:k3x9 todo:AAMkTEST2%%');
});

test('a tick on a line that is not the line that was shown writes nothing', () => {
  // Eine Zeile ist darüber dazugekommen: An dieser Stelle steht jetzt ein anderer Eintrag.
  const shifted = note.replace(lines[task2], `- [ ] Neu oben %%todo:AAMkNEW%%\n${lines[task2]}`);
  expect(tickLine(shifted, task2, lines[task2])).toEqual({ ok: false });
  // Die Zeile selbst hat sich geändert.
  expect(tickLine(note.replace('Urlaube im Plan nachziehen', 'Urlaube anders'), task2, lines[task2])).toEqual({ ok: false });
  // Dieselbe Zeile, aber ein Haken ist inzwischen gesetzt: Der Tipp würde ihn wieder wegnehmen, also gilt er nicht.
  expect(tickLine(note.replace('- [ ] Urlaube', '- [x] Urlaube'), task2, lines[task2])).toEqual({ ok: false });
});

test('a tick on a line that is gone or has no checkbox writes nothing', () => {
  expect(tickLine(null, task1, lines[task1])).toEqual({ ok: false });
  expect(tickLine(note, 999, lines[task1])).toEqual({ ok: false });
  expect(tickLine(note, mail, lines[mail])).toEqual({ ok: false }); // Listenpunkt ohne Kästchen
  expect(tickLine(note, 0, lines[0])).toEqual({ ok: false });
  expect(tickLine('', 0, '')).toEqual({ ok: false });
});

test('an edit replaces the visible text, keeps the checkbox and moves the markers to the end', () => {
  const result = text(editLine(note, task2, lines[task2], 'Urlaube bis Ende November nachziehen'));
  expect(result).toBe(note.replace(lines[task2], '- [ ] Urlaube bis Ende November nachziehen %%ob:k3x9 todo:AAMkTEST2%%'));
});

test('an edit of a plain list item works too, and a marker typed into the text is dropped', () => {
  expect(text(editLine(note, mail, lines[mail], 'Mail erledigt %%x%%'))).toBe(note.replace(lines[mail], '- Mail erledigt x'));
});

test('an edit on a line that is not the line that was shown writes nothing', () => {
  const shifted = note.replace(lines[task2], `- [ ] Neu oben\n${lines[task2]}`);
  expect(editLine(shifted, task2, lines[task2], 'Anders')).toEqual({ ok: false });
  expect(editLine(null, task2, lines[task2], 'Anders')).toEqual({ ok: false });
  expect(editLine(note, 999, '', 'Anders')).toEqual({ ok: false });
  expect(editLine(note, 0, lines[0], 'Anders')).toEqual({ ok: false }); // keine Aufzählung
});

test('edits and ticks keep the line endings of a Windows note', () => {
  const windows = note.replace(/\n/g, '\r\n');
  const wlines = windows.split('\n');
  const ticked = text(tickLine(windows, task1, wlines[task1]));
  expect(ticked).toBe(windows.replace('- [ ] Liste Planobjekte', '- [x] Liste Planobjekte'));
  const edited = text(editLine(windows, task2, wlines[task2], 'Neu'));
  expect(edited).toBe(windows.replace(wlines[task2], '- [ ] Neu %%ob:k3x9 todo:AAMkTEST2%%\r'));
});

test('adding to a note appends to Ergänzungen, before the evening overview', () => {
  const result = addToNote(note, '2026-10-29', 'Frau Muster zurückrufen', true)!;
  expect(result).toBe(appendErgaenzung(note, 'Frau Muster zurückrufen', true));
  expect(result.indexOf('## Ergänzungen')).toBeLessThan(result.indexOf('## Abendüberblick (automatisch)'));
  expect(addToNote(note, '2026-10-29', 'Nur Text', false)).toBe(appendErgaenzung(note, 'Nur Text', false));
});

test('adding to a day without a note starts a new note for that day', () => {
  expect(addToNote(null, '2026-11-05', 'Erste Notiz', true)).toBe(appendErgaenzung(newDailyNote('2026-11-05'), 'Erste Notiz', true));
  expect(addToNote(null, '2026-11-05', 'Erste Notiz', true)).toContain('date: 2026-11-05');
});

test('adding nothing changes nothing, and creates no note', () => {
  expect(addToNote(note, '2026-10-29', '', true)).toBeNull();
  expect(addToNote(note, '2026-10-29', '   \n ', true)).toBeNull();
  expect(addToNote(note, '2026-10-29', '%%', true)).toBeNull();
  expect(addToNote(null, '2026-11-05', '', true)).toBeNull();
  expect(addToNote(null, '2026-11-05', '  ', false)).toBeNull();
});

test('findLine finds the line at the same place, or the only identical one somewhere else', () => {
  expect(findLine(note, lines[task2], task2)).toBe(task2);
  const shifted = note.replace(lines[task2], `- [ ] Neu oben\n${lines[task2]}`);
  expect(findLine(shifted, lines[task2], task2)).toBe(task2 + 1);
});

test('findLine gives up when the line is gone, changed or not unique', () => {
  expect(findLine(note.replace('Urlaube im Plan nachziehen', 'Anders'), lines[task2], task2)).toBeNull();
  const twice = `${note}${lines[task2]}\n${lines[task2]}\n`;
  expect(findLine(twice, lines[task2], 999)).toBeNull();
  expect(findLine(null, lines[task2], task2)).toBeNull();
  expect(findLine(note, '', 5)).toBe(5); // eine leere Zeile ist am selben Platz dieselbe Zeile
  expect(findLine(note, '', 999)).toBeNull(); // sonst gibt es viele davon
});

// ---------- Die Zeile wiederfinden, die man bearbeitet ----------

test('idsOf names the entry by the words of its markers that have a name and a value, not by the flags', () => {
  expect(idsOf('- [ ] Liste %%todo:AAMkTEST1%%')).toEqual(['todo:AAMkTEST1']);
  expect(idsOf('- [ ] Urlaube %%ob:k3x9 todo:AAMkTEST2%%')).toEqual(['ob:k3x9', 'todo:AAMkTEST2']);
  expect(idsOf('- [x] Reorga %%todo:AAMkTEST3 gemeldet%%')).toEqual(['todo:AAMkTEST3']);
  expect(idsOf('- [x] Reorga %%ob:a1%% %%todo:b2%%\r')).toEqual(['ob:a1', 'todo:b2']);
  expect(idsOf('- ohne Marker')).toEqual([]);
  expect(idsOf('- Notiz: kein Marker todo:x')).toEqual([]);
  expect(idsOf('- Text %%nur gemeldet%%')).toEqual([]);
  expect(idsOf('- Text %%Hinweis: ohne Wert todo:%%')).toEqual([]);
  expect(idsOf('')).toEqual([]);
});

test('relocate finds an unchanged line where it is now, preferring the place it was seen at', () => {
  expect(relocate(note, lines[task1], task1)).toEqual({ line: task1, source: lines[task1] });
  const moved = note.replace(lines[task1], `- neu oben\n${lines[task1]}`);
  expect(relocate(moved, lines[task1], task1)).toEqual({ line: task1 + 1, source: lines[task1] });
  // Dieselbe Zeile zweimal: am gesehenen Ort gilt sie, sonst ist nicht zu sagen, welche gemeint war.
  const twice = `- gleich\n- gleich\n`;
  expect(relocate(twice, '- gleich', 1)).toEqual({ line: 1, source: '- gleich' });
  expect(relocate(twice, '- gleich', 5)).toBeNull();
});

test('relocate finds a changed line by its id, at the same place or moved', () => {
  // Ein anderes Gerät hat „gemeldet“ in den Marker geschrieben: Die Zeile ist eine andere, ihre Kennung nicht.
  const reported = note.replace('%%ob:k3x9 todo:AAMkTEST2%%', '%%ob:k3x9 todo:AAMkTEST2 gemeldet%%');
  expect(relocate(reported, lines[task2], task2)).toEqual({ line: task2, source: '- [ ] Urlaube im Plan nachziehen %%ob:k3x9 todo:AAMkTEST2 gemeldet%%' });
  // Haken gesetzt und Text geändert, dazu ist die Zeile verrutscht.
  const rewritten = note.replace(lines[task2], `- neu oben\n- [x] Urlaube anders formuliert %%ob:k3x9 todo:AAMkTEST2%%`);
  expect(relocate(rewritten, lines[task2], task2)).toEqual({ line: task2 + 1, source: '- [x] Urlaube anders formuliert %%ob:k3x9 todo:AAMkTEST2%%' });
  // Es genügt eine der Kennungen.
  const onlyBlock = note.replace(lines[task2], '- [ ] Urlaube %%ob:k3x9%%');
  expect(relocate(onlyBlock, lines[task2], task2)).toEqual({ line: task2, source: '- [ ] Urlaube %%ob:k3x9%%' });
});

test('relocate gives up when the line is gone, has no id and changed, or the id is not clear', () => {
  // weg
  expect(relocate(note.replace(`${lines[task1]}\n`, ''), lines[task1], task1)).toBeNull();
  // ohne Kennung und geändert
  expect(relocate(note.replace('Max Muster, Freigabe', 'Max Muster und Freigabe'), lines[mail], mail)).toBeNull();
  // Die Kennung steht jetzt bei zwei Zeilen, und keine ist an ihrem Platz.
  const doubled = note.replace(lines[task1], `- [ ] eins %%todo:AAMkTEST1%%\n- [ ] zwei %%todo:AAMkTEST1%%`);
  expect(relocate(doubled, lines[task1], 999)).toBeNull();
  // Steht eine der beiden an ihrem Platz, gilt die.
  expect(relocate(doubled, lines[task1], task1 + 1)).toEqual({ line: task1 + 1, source: '- [ ] zwei %%todo:AAMkTEST1%%' });
  // keine Notiz
  expect(relocate(null, lines[task1], task1)).toBeNull();
  // Eine Zeile mit derselben Kennung, die kein Listenpunkt ist, ist nicht die gesuchte.
  expect(relocate('## Titel %%todo:AAMkTEST1%%\n', lines[task1], 0)).toBeNull();
});

test('answer items go to the end of Ergänzungen in order', () => {
  const base = '---\ndate: 2026-10-29\n---\n# 2026-10-29\n\n## Ergänzungen\n\n- alt\n';
  const next = addItemsToNote(base, '2026-10-29', [
    { text: 'Claude, 14:05: Frage', asTask: false },
    { text: 'Angebot prüfen', asTask: true },
    { text: 'Termin', asTask: false },
  ])!;
  const at = ['- alt', '- Claude, 14:05: Frage', '- [ ] Angebot prüfen', '- Termin'].map((line) => next.indexOf(line));
  expect(at.every((i) => i >= 0)).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
});

test('a missing section or note is created', () => {
  const items = [{ text: 'Eins', asTask: false }, { text: 'Zwei', asTask: true }];
  const bare = '---\ndate: 2026-10-29\n---\n# 2026-10-29\n';
  const withSection = addItemsToNote(bare, '2026-10-29', items)!;
  expect(withSection).toBe(appendErgaenzung(appendErgaenzung(bare, 'Eins', false), 'Zwei', true));
  expect(withSection).toContain('## Ergänzungen');
  const fresh = addItemsToNote(null, '2026-10-29', items)!;
  expect(fresh.startsWith(newDailyNote('2026-10-29'))).toBe(true);
  expect(fresh).toContain('- Eins');
  expect(fresh).toContain('- [ ] Zwei');
});

test('no items, no change', () => {
  expect(addItemsToNote(note, '2026-10-29', [])).toBeNull();
  expect(addItemsToNote(null, '2026-10-29', [])).toBeNull();
});

// ---------- Die Betra-Nr. an einer Erinnerung „Betra anmelden“ ----------

const rot = '- **<span style="color:#c62828">Betra anmelden bis Fr 18.12.: Muster Abschnitt 1, Mo 01.03.2027 (IB)</span>** %%sperre:IB-2027-03-01-1 rot%%';
const md = `# 2026-12-18\n\n## Morgenbriefing (automatisch)\n### Offene Punkte\nSperren und Betra\n${rot}\n`;

test('the hint for a wrong Betra number says what is allowed', () => {
  expect(BETRA_FALSCH).toBe('Bitte nur die Betra-Nr. eintragen, 5 bis 8 Ziffern.');
});

test('a Betra number is 5 to 8 digits, spaces at the edges do not count', () => {
  expect(betraNummer(' 1234567 ')).toBe('1234567');
  expect(betraNummer('12345')).toBe('12345');
  expect(betraNummer('12345678')).toBe('12345678');
  for (const wrong of ['12a4567', '1234', '123456789', '123 4567', '', '   ', '１２３４５']) expect(betraNummer(wrong), wrong).toBeNull();
});

test('sperreOf and betraOf read the words of the markers, not the text', () => {
  expect(sperreOf(rot)).toBe('IB-2027-03-01-1');
  expect(betraOf(rot)).toBeNull();
  expect(betraOf(md.replace('rot%%', 'rot betra:1234567%%').split('\n')[5])).toBe('1234567');
  expect(sperreOf(`${rot}\r`)).toBe('IB-2027-03-01-1');
  expect(sperreOf('- Betra anmelden sperre:IB-2027-03-01-1')).toBeNull();
  expect(sperreOf('- Ohne Wert %%sperre:%%')).toBeNull();
  expect(sperreOf('- Andere Kennung %%ob:k3x9%%')).toBeNull();
  expect(sperreOf('### Offene Punkte')).toBeNull();
});

test('a Betra number goes into the marker of its reminder, a second one replaces it', () => {
  const r = setBetraLine(md, 5, rot, '1234567');
  expect(r).toEqual({ ok: true, text: md.replace('rot%%', 'rot betra:1234567%%') });
  // zweites Eintragen ersetzt die Nummer, es bleibt ein betra:
  const once = md.replace('rot%%', 'rot betra:1234567%%');
  expect(setBetraLine(once, 5, once.split('\n')[5], '7654321')).toEqual({ ok: true, text: md.replace('rot%%', 'rot betra:7654321%%') });
});

test('a reminder that changed meanwhile is found by its sperre', () => {
  // Zeile hat sich geändert (Stufe jetzt gelb, eine Zeile tiefer): über sperre: gefunden
  const gelb = rot.replace(' rot%%', ' gelb%%');
  const moved = md.replace(rot, `- Andere Zeile\n${gelb}`);
  expect(setBetraLine(moved, 5, rot, '1234567')).toEqual({ ok: true, text: moved.replace('gelb%%', 'gelb betra:1234567%%') });
  // Eine andere Zeile mit einer der Kennungen, aber einer anderen Sperre, ist es nicht.
  const shown = rot.replace('rot%%', 'rot betra:1234567%%');
  const other = md.replace(rot, '- Betra anmelden bis Mo 21.12.: Muster Abschnitt 2 %%sperre:IB-2027-03-04-1 betra:1234567%%');
  expect(setBetraLine(other, 5, shown, '7654321')).toEqual({ ok: false });
});

test('without a sperre, without the note, or when the reminder is gone or not clear, nothing is written', () => {
  // ohne sperre: oder ohne Notiz: nichts
  expect(setBetraLine(md, 3, '### Offene Punkte', '1234567')).toEqual({ ok: false });
  expect(setBetraLine(null, 5, rot, '1234567')).toEqual({ ok: false });
  expect(setBetraLine(md.replace(`${rot}\n`, ''), 5, rot, '1234567')).toEqual({ ok: false });
  // Dieselbe Sperre zweimal, und keine steht an der gesehenen Stelle: Welche gemeint war, lässt sich nicht sagen.
  const normal = '- Betra anmelden bis Fr 18.12.: Muster Abschnitt 1, Mo 01.03.2027 (IB) %%sperre:IB-2027-03-01-1%%';
  const twice = md.replace(rot, `- Neu oben\n${rot.replace(' rot%%', ' gelb%%')}\n${rot}`);
  expect(setBetraLine(twice, 5, normal, '1234567')).toEqual({ ok: false });
  // Was keine Betra-Nr. ist, kommt nie in einen Marker.
  for (const wrong of ['12a4567', '1234', ' 1234567', '1234567%%', '']) expect(setBetraLine(md, 5, rot, wrong), wrong).toEqual({ ok: false });
});

test('a Betra number keeps the line endings of a Windows note and everything else in the line', () => {
  // CRLF bleibt
  const crlf = md.replace(/\n/g, '\r\n');
  expect(setBetraLine(crlf, 5, rot + '\r', '1234567')).toEqual({ ok: true, text: crlf.replace('rot%%', 'rot betra:1234567%%') });
  // Leerraum im Marker und ein zweiter Marker bleiben, wie sie sind.
  const spaced = md.replace('rot%%', 'rot %% %%ob:k3x9%%');
  expect(setBetraLine(spaced, 5, spaced.split('\n')[5], '1234567')).toEqual({ ok: true, text: spaced.replace('rot %%', 'rot betra:1234567 %%') });
});

// ---------- Antworten unter einem Punkt ----------

const N = ['## Morgenbriefing (automatisch)', '- [ ] Muster prüfen %%quelle:[[2026-10-16]]%%', '- [ ] Probe bestellen %%quelle:[[2026-10-16]]%%', '- [ ] Beispiel melden %%quelle:[[Musterprojekt]] ob:k3x9%%', ''].join('\n');

test('answerLine schreibt die Antwort mit dem Tag des Antwortens unter den Punkt', () => {
  const r = answerLine(N, 1, '- [ ] Muster prüfen %%quelle:[[2026-10-16]]%%', 'Muster folgt', '2026-12-01');
  expect(r).toEqual({ ok: true, text: N.replace('[[2026-10-16]]%%\n- [ ] Probe', '[[2026-10-16]]%%\n  - Antwort (01.12.): Muster folgt %%antwort%%\n- [ ] Probe') });
});

test('answerLine setzt hinter alle Unterzeilen des Punkts, nicht hinter den nächsten Punkt', () => {
  const md = '- [ ] Muster\n  - [ ] Unterpunkt\n    - tiefer\n  - Antwort (30.11.): früher %%antwort erledigt%%\n- [ ] Nächster\n';
  const r = answerLine(md, 0, '- [ ] Muster', 'neu', '2026-12-01');
  expect(r.ok && r.text).toBe('- [ ] Muster\n  - [ ] Unterpunkt\n    - tiefer\n  - Antwort (30.11.): früher %%antwort erledigt%%\n  - Antwort (01.12.): neu %%antwort%%\n- [ ] Nächster\n');
});

test('answerLine rückt unter einem eingerückten Punkt zwei Leerzeichen weiter ein', () => {
  const md = '- [ ] Oben\n  - [ ] Unten\n- [ ] Weiter\n';
  const r = answerLine(md, 1, '  - [ ] Unten', 'Probe', '2026-12-01');
  expect(r.ok && r.text).toBe('- [ ] Oben\n  - [ ] Unten\n    - Antwort (01.12.): Probe %%antwort%%\n- [ ] Weiter\n');
});

test('answerLine behält \\r\\n und eine Notiz ohne Umbruch am Ende', () => {
  const crlf = '- [ ] Muster\r\n- [ ] Probe\r\n';
  expect(answerLine(crlf, 0, '- [ ] Muster\r', 'a', '2026-12-01')).toEqual({ ok: true, text: '- [ ] Muster\r\n  - Antwort (01.12.): a %%antwort%%\r\n- [ ] Probe\r\n' });
  const offen = '- [ ] Muster';
  expect(answerLine(offen, 0, '- [ ] Muster', 'a', '2026-12-01')).toEqual({ ok: true, text: '- [ ] Muster\n  - Antwort (01.12.): a %%antwort%%' });
});

test('answerLine findet den Punkt mit umgedrehtem Kästchen und über ob oder todo, aber nie über quelle', () => {
  const tick = N.replace('- [ ] Muster prüfen', '- [x] Muster prüfen');
  expect(answerLine(tick, 1, '- [ ] Muster prüfen %%quelle:[[2026-10-16]]%%', 'a', '2026-12-01').ok).toBe(true);
  const umbenannt = N.replace('Beispiel melden', 'Beispiel melden (geändert)');
  const r = answerLine(umbenannt, 3, '- [ ] Beispiel melden %%quelle:[[Musterprojekt]] ob:k3x9%%', 'a', '2026-12-01');
  expect(r.ok && r.text).toContain('(geändert) %%quelle:[[Musterprojekt]] ob:k3x9%%\n  - Antwort (01.12.): a %%antwort%%');
  const anders = N.replace('Muster prüfen', 'Muster anders');
  expect(answerLine(anders, 1, '- [ ] Muster prüfen %%quelle:[[2026-10-16]]%%', 'a', '2026-12-01')).toEqual({ ok: false });
});

test('answerLine schreibt nichts an Zeilen ohne Kästchen, an Sperren und ohne Text', () => {
  const md = '- Termin\n- [ ] Sperren IB 2027 einlesen %%einlesen:IB-2027%%\n- Betra anmelden %%sperre:IB-2027-03-01-1 gelb%%\n- [ ] Muster\n';
  expect(answerLine(md, 0, '- Termin', 'a', '2026-12-01')).toEqual({ ok: false });
  expect(answerLine(md, 1, '- [ ] Sperren IB 2027 einlesen %%einlesen:IB-2027%%', 'a', '2026-12-01')).toEqual({ ok: false });
  expect(answerLine(md, 3, '- [ ] Muster', ' \n %%%% ', '2026-12-01')).toEqual({ ok: false });
  expect(answerLine(null, 0, '- [ ] Muster', 'a', '2026-12-01')).toEqual({ ok: false });
});

test('cleanAnswer, answerState und canAnswer', () => {
  expect(cleanAnswer(' Muster\r\nfolgt  %%x%% ')).toBe('Muster folgt x');
  expect(cleanAnswer('  \n ')).toBeNull();
  expect(answerState('  - Antwort (01.12.): a %%antwort%%')).toBe('neu');
  expect(answerState('  - Antwort (01.12.): a %%antwort erledigt%%')).toBe('erledigt');
  expect(answerState('  - Antwort (01.12.): a')).toBeNull();
  expect(answerState('  - Antwort (01.12.): a %%antwort x%%')).toBeNull();
  expect(canAnswer('- [x] Muster')).toBe(true);
  expect(canAnswer('- Muster')).toBe(false);
  expect(canAnswer('- [ ] Muster %%sperre:IB-2027-03-01-1%%')).toBe(false);
});

test('relocate ohne Filter findet weiter über quelle, mit Filter nicht', () => {
  const anders = N.replace('Muster prüfen', 'Muster anders');
  expect(relocate(anders, '- [ ] Muster prüfen %%quelle:[[2026-10-16]]%%', 1)).not.toBeNull();
  expect(relocate(anders, '- [ ] Muster prüfen %%quelle:[[2026-10-16]]%%', 1, (id) => /^(ob|todo):/.test(id))).toBeNull();
});

test('findAnswerPoint findet den Punkt genau, mit umgedrehtem Kästchen und über ob, nie über quelle', () => {
  const shown = '- [ ] Muster prüfen %%quelle:[[2026-10-16]]%%';
  expect(findAnswerPoint(N, shown, 1)).toEqual({ line: 1, source: shown });
  const tick = N.replace('- [ ] Muster prüfen', '- [x] Muster prüfen');
  expect(findAnswerPoint(tick, shown, 1)).toEqual({ line: 1, source: tick.split('\n')[1] });
  const umbenannt = N.replace('Beispiel melden', 'Beispiel melden (geändert)');
  expect(findAnswerPoint(umbenannt, '- [ ] Beispiel melden %%quelle:[[Musterprojekt]] ob:k3x9%%', 3)).toEqual({ line: 3, source: umbenannt.split('\n')[3] });
  expect(findAnswerPoint(N.replace('Muster prüfen', 'Muster anders'), shown, 1)).toBeNull();
  expect(findAnswerPoint(null, shown, 1)).toBeNull();
});

test('findAnswerPoint gibt null, wenn die gefundene Zeile keine Antwort mehr zulässt', () => {
  const shown = '- [ ] Beispiel melden %%ob:k3x9%%';
  const md = '- Beispiel melden %%ob:k3x9%%\n';
  expect(findAnswerPoint(md, shown, 0)).toBeNull();
});

test('findAnswerPoint finds a point ticked with a capital X and one opened again', () => {
  expect(findAnswerPoint('- [X] Probe klären\n', '- [ ] Probe klären', 0)).toEqual({ line: 0, source: '- [X] Probe klären' });
  expect(findAnswerPoint('- [ ] Probe klären\n', '- [X] Probe klären', 0)).toEqual({ line: 0, source: '- [ ] Probe klären' });
});

test('findAnswerPoint mit anderem Kästchen nimmt zuerst die gesehene Stelle und rät nicht zwischen zwei gleichen Punkten', () => {
  // An der gesehenen Stelle steht der Punkt mit [X], weiter unten derselbe Text mit [x]: Es gilt die gesehene Stelle.
  expect(findAnswerPoint('- [X] Probe klären\n- [x] Probe klären\n', '- [ ] Probe klären', 0)).toEqual({ line: 0, source: '- [X] Probe klären' });
  // Abgehakt mit [x], jetzt mit [X]: auch das ist derselbe Punkt.
  expect(findAnswerPoint('- [ ] Muster\n- [X] Probe klären\n', '- [x] Probe klären', 0)).toEqual({ line: 1, source: '- [X] Probe klären' });
  // An der gesehenen Stelle steht ein anderer Punkt, und es gibt ihn zweimal mit anderem Kästchen: Welcher gemeint war, lässt sich nicht sagen.
  expect(findAnswerPoint('- [ ] Muster\n- [X] Probe klären\n- [x] Probe klären\n', '- [ ] Probe klären', 0)).toBeNull();
});

// ---------- Eine Antwort löschen ----------

const NOTE = '- [ ] Muster Punkt\n  - Antwort (29.10.): Erste %%antwort%%\n  - Antwort (29.10.): Zweite %%antwort%%\n- [ ] Nächster Punkt\n';
test('deleteAnswerLine nimmt genau die Antwortzeile heraus', () => {
  expect(deleteAnswerLine(NOTE, 2, '  - Antwort (29.10.): Zweite %%antwort%%')).toEqual({
    ok: true, text: '- [ ] Muster Punkt\n  - Antwort (29.10.): Erste %%antwort%%\n- [ ] Nächster Punkt\n' });
});
test('deleteAnswerLine lässt CRLF der anderen Zeilen', () => {
  const crlf = NOTE.replace(/\n/g, '\r\n');
  expect(deleteAnswerLine(crlf, 1, '  - Antwort (29.10.): Erste %%antwort%%\r')).toEqual({
    ok: true, text: '- [ ] Muster Punkt\r\n  - Antwort (29.10.): Zweite %%antwort%%\r\n- [ ] Nächster Punkt\r\n' });
});
test('deleteAnswerLine löscht nichts, wenn die Zeile anders dasteht', () => {
  expect(deleteAnswerLine(NOTE, 1, '  - Antwort (29.10.): Anders %%antwort%%')).toEqual({ ok: false });
  expect(deleteAnswerLine(null, 1, '  - Antwort (29.10.): Erste %%antwort%%')).toEqual({ ok: false });
});
test('deleteAnswerLine löscht keine verarbeitete Antwort, keinen Hinweis und keinen Punkt', () => {
  const md = '- [ ] P\n  - Antwort (29.10.): A %%antwort erledigt%%\n  - Hinweis (29.10.): H\n';
  expect(deleteAnswerLine(md, 1, '  - Antwort (29.10.): A %%antwort erledigt%%')).toEqual({ ok: false });
  expect(deleteAnswerLine(md, 2, '  - Hinweis (29.10.): H')).toEqual({ ok: false });
  expect(deleteAnswerLine(md, 0, '- [ ] P')).toEqual({ ok: false });
});
test('answerParentLine findet den Punkt über Antworten und Hinweisen, sonst null', () => {
  expect(answerParentLine(NOTE, 2)).toBe(0);
  expect(answerParentLine('## Abschnitt\n  - Antwort (29.10.): ohne Punkt %%antwort%%\n', 1)).toBeNull();
});
test('answerParentLine nimmt den nächsten weniger eingerückten Punkt', () => {
  const MIT_UNTER = '- [ ] Punkt\n  - [ ] Unterpunkt\n  - Antwort (29.10.): A %%antwort%%\n';
  expect(answerParentLine(MIT_UNTER, 2)).toBe(0);
  const UNTER_ANTWORT = '- [ ] Punkt\n  - [ ] Unterpunkt\n    - Antwort (29.10.): B %%antwort%%\n';
  expect(answerParentLine(UNTER_ANTWORT, 2)).toBe(1);
  expect(answerParentLine('## Abschnitt\n  - Antwort (29.10.): C %%antwort%%\n', 1)).toBeNull();
  expect(answerParentLine('- [ ] Punkt\n\n  - Antwort (29.10.): D %%antwort%%\n', 2)).toBeNull();
});
test('deleteAnswerLine löscht keinen Punkt, auch wenn er den Marker antwort trägt', () => {
  expect(deleteAnswerLine('- [ ] Punkt %%antwort%%\n', 0, '- [ ] Punkt %%antwort%%')).toEqual({ ok: false });
});
test('deleteAnswerLine löscht keinen Hinweis, auch wenn er den Marker antwort trägt', () => {
  const md = '- [ ] Muster Punkt\n  - Hinweis (29.10.): Muster Hinweis %%antwort%%\n';
  expect(deleteAnswerLine(md, 1, '  - Hinweis (29.10.): Muster Hinweis %%antwort%%')).toEqual({ ok: false });
});
test('isDeletableAnswer gilt nur für eine noch nicht verarbeitete Antwort, nie für einen Hinweis oder Punkt mit dem Marker', () => {
  expect(isDeletableAnswer('  - Antwort (29.10.): Muster folgt %%antwort%%')).toBe(true);
  expect(isDeletableAnswer('  - Antwort (29.10.): Muster folgt %%antwort%%\r')).toBe(true);
  expect(isDeletableAnswer('  - Antwort (29.10.): Muster folgt %%antwort erledigt%%')).toBe(false);
  expect(isDeletableAnswer('  - Hinweis (29.10.): Muster Hinweis %%antwort%%')).toBe(false);
  expect(isDeletableAnswer('- [ ] Punkt %%antwort%%')).toBe(false);
});

test('a line with punkt: is found by that id only, the shared quelle does not count', () => {
  const eins = '- [ ] Muster zusagen %%quelle:[[2026-12-24]] punkt:1a2b3c4d%%';
  const zwei = '- [ ] Liste A einspielen %%quelle:[[2026-12-24]] punkt:5e6f7a8b%%';
  const neu = '- [x] Muster neu %%quelle:[[2026-12-24]] punkt:1a2b3c4d%%';
  expect(relocate(`- oben\n${zwei}\n${neu}\n`, eins, 0)).toEqual({ line: 2, source: neu });
  // An der gesehenen Stelle steht ein anderer Punkt derselben Quelle: Er ist es nicht.
  expect(relocate(`${zwei}\n${neu}\n`, eins, 0)).toEqual({ line: 1, source: neu });
  expect(relocate(`${zwei}\n`, eins, 0)).toBeNull();
  // Auch eine gemeinsame ob-Kennung zählt dann nicht.
  expect(relocate(`${zwei.replace('%%q', '%%ob:k3x9 q')}\n`, eins.replace('%%q', '%%ob:k3x9 q'), 0)).toBeNull();
});

test('findAnswerPoint finds a changed point by punkt:', () => {
  const shown = '- [ ] Muster zusagen %%quelle:[[2026-12-24]] punkt:1a2b3c4d%%';
  const neu = '- [ ] Muster zusagen (fällig 13.01.) %%quelle:[[2026-12-24]] punkt:1a2b3c4d%%';
  expect(findAnswerPoint(`${neu}\n`, shown, 0)).toEqual({ line: 0, source: neu });
});
