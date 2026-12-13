import { expect, test } from 'vitest';
import { appendErgaenzung, toggleTask } from '../../src/lib/dailyNote';
import { isSameLine, mergeText, verifyMerge } from '../../src/lib/merge';
import { fixture, lineOf } from './helpers';

const base = fixture('05 Daily Notes/2026-10-29.md');

test('tick here, routine marks another line there', () => {
  const ours = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  const theirs = base.replace('%%ob:k3x9 todo:AAMkTEST2%%', '%%ob:k3x9 todo:AAMkTEST2 gemeldet%%');
  const r = mergeText(base, ours, theirs);
  expect(r.ok && r.text).toContain('- [x] Liste Planobjekte');
  expect(r.ok && r.text).toContain('todo:AAMkTEST2 gemeldet');
});

test('same line edit is a conflict', () => {
  const ours = base.replace('Urlaube im Plan nachziehen', 'Urlaube heute nachziehen');
  const theirs = base.replace('Urlaube im Plan nachziehen', 'Urlaube morgen nachziehen');
  expect(mergeText(base, ours, theirs).ok).toBe(false);
});

test('Ergänzung here, Abendüberblick there', () => {
  const ours = appendErgaenzung(base, 'Muster anrufen', true);
  const theirs = base.replace('- nichts', '- nichts\n\n### Termine morgen\n- 09:00 Beispiel');
  const r = mergeText(base, ours, theirs);
  expect(r.ok && r.text).toContain('- [ ] Muster anrufen');
  expect(r.ok && r.text).toContain('### Termine morgen');
});

test('identical changes do not duplicate', () => {
  const ours = appendErgaenzung(base, 'X', true);
  const r = mergeText(base, ours, ours);
  expect(r.ok && r.text).toBe(ours);
});

// Ab hier: weitere Fälle über den Plan hinaus.

test('if only one side changed, that side wins', () => {
  const changed = appendErgaenzung(base, 'Muster anrufen', true);
  expect(mergeText(base, base, changed)).toEqual({ ok: true, text: changed });
  expect(mergeText(base, changed, base)).toEqual({ ok: true, text: changed });
});

test('edits on two neighbouring lines merge, whichever side has which', () => {
  const first = lineOf(base, 'Liste Planobjekte');
  const second = lineOf(base, 'Urlaube im Plan');
  expect(second - first).toBe(1); // Nachbarzeilen, sonst prüft der Test etwas anderes

  const tickFirst = toggleTask(base, first);
  const tickSecond = toggleTask(base, second);
  const both = toggleTask(tickFirst, second);
  expect(both.split('\n').filter((line) => line.startsWith('- [x]'))).toHaveLength(3); // Kontrolle: zwei neue Haken
  expect(mergeText(base, tickFirst, tickSecond)).toEqual({ ok: true, text: both });
  expect(mergeText(base, tickSecond, tickFirst)).toEqual({ ok: true, text: both });
});

test('both sides adding different text at the same place is a conflict', () => {
  const ours = appendErgaenzung(base, 'Eins', true);
  const theirs = appendErgaenzung(base, 'Zwei', true);
  expect(mergeText(base, ours, theirs)).toEqual({ ok: false });
  expect(mergeText(base, theirs, ours)).toEqual({ ok: false });
});

test('one side deleting a line the other side edits is a conflict', () => {
  const at = lineOf(base, 'Urlaube im Plan');
  const deleted = base.split('\n').filter((_, i) => i !== at).join('\n');
  const ticked = toggleTask(base, at);
  expect(mergeText(base, deleted, ticked)).toEqual({ ok: false });
  expect(mergeText(base, ticked, deleted)).toEqual({ ok: false });
});

test('an insertion directly next to a ticked line merges, also one line further away', () => {
  const at = lineOf(base, 'Liste Planobjekte');
  const ticked = toggleTask(base, at);
  const insertBefore = (index: number) => {
    const lines = base.split('\n');
    lines.splice(index, 0, '- eingeschoben');
    return lines.join('\n');
  };
  // Der Haken kommt auf die abgehakte Zeile, an der Stelle, an der sie in der Fassung mit der Einfügung steht.
  expect(mergeText(base, ticked, insertBefore(at))).toEqual({ ok: true, text: toggleTask(insertBefore(at), at + 1) }); // direkt davor
  expect(mergeText(base, ticked, insertBefore(at + 1))).toEqual({ ok: true, text: toggleTask(insertBefore(at + 1), at) }); // direkt dahinter
  expect(mergeText(base, ticked, insertBefore(at + 2))).toEqual({ ok: true, text: toggleTask(insertBefore(at + 2), at) }); // eine unveränderte Zeile dazwischen
});

test('equal line counts are not enough to merge line by line', () => {
  // Beide tauschen L0 und L1, ours löscht L2, theirs löscht L3. Im Konfliktbereich haben alle drei Fassungen zwei
  // Zeilen, aber theirs fügt dort L0 ein und löscht L3, ersetzt also nichts: Stelle für Stelle käme L2 zurück, und die
  // Löschung von ours ginge verloren.
  const original = 'L0\nL1\nL2\nL3';
  const ours = 'L1\nL0\nL3';
  const theirs = 'L1\nL0\nL2';
  expect(mergeText(original, ours, theirs)).toEqual({ ok: false });
  expect(mergeText(original, theirs, ours)).toEqual({ ok: false });
});

test('replacing several lines next to a replaced line still merges line by line', () => {
  const lines = (...replaced: string[]) => ['L0', ...replaced, 'L4', 'L5'].join('\n');
  const original = lines('L1', 'L2', 'L3');
  const ours = lines('A1', 'A2', 'L3'); // zwei Zeilen durch zwei ersetzt
  const theirs = lines('L1', 'L2', 'B3'); // die Nachbarzeile ersetzt
  const both = lines('A1', 'A2', 'B3');
  expect(mergeText(original, ours, theirs)).toEqual({ ok: true, text: both });
  expect(mergeText(original, theirs, ours)).toEqual({ ok: true, text: both });
});

test('no line is lost or brought back, for every small combination of replacing, deleting and inserting', () => {
  // Drei Zeilen. Jede Seite behält, löscht oder ersetzt jede davon durch "X" und fügt höchstens ein "X" ein. Beide
  // Seiten schreiben dasselbe "X", wie bei Leerzeilen: Gleicher Text an verschiedenen Stellen darf nichts verwechseln.
  const original = ['B0', 'B1', 'B2'];
  const sides = new Map<string, string[]>();
  for (let code = 0; code < 27 * 5; code++) {
    const fates = [code % 3, Math.floor(code / 3) % 3, Math.floor(code / 9) % 3]; // 0 behalten, 1 löschen, 2 ersetzen
    const insertAt = Math.floor(code / 27) - 1; // -1: nichts einfügen
    const lines: string[] = [];
    original.forEach((line, i) => {
      if (insertAt === i) lines.push('X');
      if (fates[i] === 0) lines.push(line);
      if (fates[i] === 2) lines.push('X');
    });
    if (insertAt === original.length) lines.push('X');
    sides.set(lines.join('\n'), lines);
  }

  const count = (lines: string[], text: string) => lines.filter((line) => line === text).length;
  const problems: string[] = [];
  let merged = 0;
  for (const [oursText, ours] of sides) {
    for (const [theirsText, theirs] of sides) {
      if ([oursText, theirsText].includes(original.join('\n')) || oursText === theirsText) continue; // Schnellwege
      const r = mergeText(original.join('\n'), oursText, theirsText);
      if (!r.ok) continue;
      merged++;
      const out = r.text.split('\n');
      const detail = `ours: ${ours.join(' ')} | theirs: ${theirs.join(' ')} | Ergebnis: ${out.join(' ')}`;
      // Eine Ausgangszeile bleibt genau dann stehen, wenn beide Seiten sie behalten haben, in der alten Reihenfolge.
      const kept = original.filter((line) => ours.includes(line) && theirs.includes(line));
      if (out.filter((line) => original.includes(line)).join() !== kept.join()) problems.push(`Ausgangszeilen: ${detail}`);
      // Kein "X" geht verloren, und es entstehen keine neuen.
      const xs = count(out, 'X');
      if (xs < Math.max(count(ours, 'X'), count(theirs, 'X')) || xs > count(ours, 'X') + count(theirs, 'X')) problems.push(`X: ${detail}`);
    }
  }
  expect(problems.slice(0, 3)).toEqual([]);
  expect(merged).toBeGreaterThan(100); // die Prüfung läuft nicht leer
});

test('the same edit on both sides is taken once, also next to other changes', () => {
  const tick = lineOf(base, 'Liste Planobjekte');
  const occurrences = (text: string, part: string) => text.split(part).length - 1;

  // Beide haken dieselbe Zeile ab, jede Seite ändert weit davon entfernt noch etwas anderes.
  const ticked = toggleTask(base, tick);
  const ours = appendErgaenzung(ticked, 'Muster anrufen', true);
  const theirs = ticked.replace('- nichts', '- nichts\n\n### Termine morgen\n- 09:00 Beispiel');
  const sameTick = mergeText(base, ours, theirs);
  expect(sameTick.ok && occurrences(sameTick.text, '- [x] Liste Planobjekte')).toBe(1);
  expect(sameTick.ok && sameTick.text).toContain('- [ ] Muster anrufen');
  expect(sameTick.ok && sameTick.text).toContain('### Termine morgen');

  // Beide fügen dieselben neuen Zeilen an derselben Stelle ein (ein Abschnitt, vier Zeilen), dazu je eine eigene Änderung.
  const shared = appendErgaenzung(base, 'Muster anrufen', true);
  const sameInsert = mergeText(
    base,
    toggleTask(shared, tick),
    shared.replace('- nichts', '- nichts\n\n### Termine morgen\n- 09:00 Beispiel'),
  );
  expect(sameInsert.ok && occurrences(sameInsert.text, '## Ergänzungen')).toBe(1);
  expect(sameInsert.ok && occurrences(sameInsert.text, '- [ ] Muster anrufen')).toBe(1);
  expect(sameInsert.ok && sameInsert.text).toContain('- [x] Liste Planobjekte');
  expect(sameInsert.ok && sameInsert.text).toContain('### Termine morgen');

  // Beide haken dieselbe Zeile ab, eine Seite markiert zusätzlich die Nachbarzeile.
  const marked = toggleTask(base.replace('%%ob:k3x9 todo:AAMkTEST2%%', '%%ob:k3x9 todo:AAMkTEST2 gemeldet%%'), tick);
  expect(mergeText(base, ticked, marked)).toEqual({ ok: true, text: marked });
  expect(mergeText(base, marked, ticked)).toEqual({ ok: true, text: marked });
});

test('a note with Windows line endings keeps them', () => {
  const crlf = base.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
  const first = lineOf(crlf, 'Liste Planobjekte');
  const second = lineOf(crlf, 'Urlaube im Plan');
  const ours = toggleTask(crlf, first);
  const theirs = toggleTask(crlf, second);
  const r = mergeText(crlf, ours, theirs);
  expect(r).toEqual({ ok: true, text: toggleTask(ours, second) });
  expect(r.ok && r.text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/); // nach dem Abzug aller \r\n bleibt kein Umbruch übrig
});

test('a note over 3000 lines is a conflict instead of a slow merge', () => {
  const note = (count: number) => Array.from({ length: count }, (_, i) => `Zeile ${i}`);
  const change = (lines: string[], at: number) => lines.map((line, i) => (i === at ? `${line} geändert` : line));
  const text = (lines: string[]) => lines.join('\n');

  // Genau 3000 Zeilen werden noch zusammengeführt.
  const atLimit = note(3000);
  const bothChanged = text(change(change(atLimit, 100), 2000));
  expect(mergeText(text(atLimit), text(change(atLimit, 100)), text(change(atLimit, 2000)))).toEqual({ ok: true, text: bothChanged });

  // Eine Zeile mehr, in jeder einzelnen der drei Fassungen: Konflikt. Ohne die Grenze ließe sich jeder dieser Fälle zusammenführen.
  const over = note(3001);
  expect(mergeText(text(over), text(change(over, 100)), text(change(over, 2000)))).toEqual({ ok: false });
  const shorter = over.slice(0, 3000); // beide Seiten kürzen um dieselbe letzte Zeile, nur base ist zu lang
  expect(mergeText(text(over), text(change(shorter, 100)), text(change(shorter, 2000)))).toEqual({ ok: false });
  expect(mergeText(text(atLimit), text([...change(atLimit, 100), 'neu']), text(change(atLimit, 2000)))).toEqual({ ok: false });
  expect(mergeText(text(atLimit), text(change(atLimit, 100)), text([...change(atLimit, 2000), 'neu']))).toEqual({ ok: false });

  // Hat eine Seite nichts geändert, gilt die andere ohne Vergleich, auch bei langen Notizen.
  expect(mergeText(text(over), text(over), text(change(over, 5)))).toEqual({ ok: true, text: text(change(over, 5)) });
  expect(mergeText(text(over), text(change(over, 5)), text(over))).toEqual({ ok: true, text: text(change(over, 5)) });
});

// Kleiner Zufallsgenerator (mulberry32): jeder Lauf prüft dieselben Fälle.
function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('no line is lost or doubled, whatever the two sides change', () => {
  const random = seeded(2026);
  const pick = (n: number) => Math.floor(random() * n);
  const original = Array.from({ length: 10 }, (_, i) => `Zeile ${i}`);

  // Jede Seite ändert eine bis drei Stellen: ersetzen, löschen oder einfügen. Neue Texte tragen den Namen der
  // Seite, und gelöscht wird nur in der eigenen Hälfte der Zeilen (A gerade, B ungerade). So ändern die Seiten nie
  // dasselbe gleich: Gleiche Änderungen zählen einmal und würden die Zählung unten verfälschen (sie prüft der
  // Test oben).
  const edit = (side: string, parity: number): string[] => {
    const slots: string[][] = original.map((line) => [line]); // Platz i: was aus Zeile i wird
    slots.push([]); // Platz hinter der letzten Zeile
    for (let k = 0, n = 1 + pick(3); k < n; k++) {
      const text = `${side} neu ${k}`;
      switch (pick(3)) {
        case 0:
          slots[pick(original.length)] = [text];
          break;
        case 1:
          slots[2 * pick(original.length / 2) + parity] = [];
          break;
        default:
          slots[pick(slots.length)].unshift(text);
      }
    }
    return slots.flat();
  };

  const count = (lines: string[], text: string) => lines.filter((line) => line === text).length;
  const problems: string[] = [];
  let merged = 0;
  let conflicts = 0;
  for (let run = 0; run < 3000; run++) {
    const a = edit('A', 0);
    const b = edit('B', 1);
    const r = mergeText(original.join('\n'), a.join('\n'), b.join('\n'));
    if (!r.ok) {
      conflicts++;
      continue;
    }
    merged++;
    const out = r.text.split('\n');
    const detail = `A: ${a.join(' | ')}\nB: ${b.join(' | ')}\nErgebnis: ${out.join(' | ')}`;

    // Jede Zeile kommt so oft vor wie in A und B zusammen, abzüglich der Ausgangsfassung.
    for (const text of new Set([...original, ...a, ...b])) {
      if (count(out, text) !== count(a, text) + count(b, text) - count(original, text)) {
        problems.push(`"${text}" fehlt oder steht doppelt\n${detail}`);
      }
    }
    // Die Reihenfolge der Zeilen jeder Seite bleibt erhalten.
    for (const side of [a, b]) {
      const mine = new Set(side);
      const kept = new Set(out);
      const same = JSON.stringify(out.filter((line) => mine.has(line))) === JSON.stringify(side.filter((line) => kept.has(line)));
      if (!same) problems.push(`Reihenfolge verändert\n${detail}`);
    }
  }

  expect(problems.slice(0, 3)).toEqual([]);
  // Die Probe darf nicht leer laufen: Beide Seiten ändern immer etwas, und es gibt Fälle, die sich
  // zusammenführen lassen, und solche, die nicht.
  expect(merged).toBeGreaterThan(500);
  expect(conflicts).toBeGreaterThan(500);
});

// Haken und Marker: Eine Seite hat Zeilen nur abgehakt oder ihren Markern Wörter angehängt.

const n = (...lines: string[]) => lines.join('\n');
const P = '- [ ] Probe klären %%ob:k3x9%%';
const PX = '- [x] Probe klären %%ob:k3x9%%';
const Q = '- [ ] Muster bestellen';
const A1 = '  - Antwort (02.12.): Muster folgt %%antwort%%';
const A1E = '  - Antwort (02.12.): Muster folgt %%antwort erledigt%%';
const A2 = '  - Antwort (03.12.): Beispiel kommt %%antwort%%';

test('a line that is only ticked or only gets more marker words is the same line', () => {
  expect(isSameLine(P, PX)).toBe(true);
  expect(isSameLine(P, '- [X] Probe klären %%ob:k3x9%%')).toBe(true);
  expect(isSameLine(P, '- [ ] Probe klären %%ob:k3x9 todo:AAMkTEST9%%')).toBe(true);
  expect(isSameLine(A1, A1E)).toBe(true);
  expect(isSameLine(`${P}\r`, PX)).toBe(true);
  expect(isSameLine('- [ ] A %%ob:k1 todo:T1%% Text %%quelle:[[2026-10-16]]%%', '- [x] A %%todo:T1 ob:k1%% Text %%quelle:[[2026-10-16]] gemeldet%%')).toBe(true);
  expect(isSameLine(P, '- [ ] Probe klären %%ob:zzzz%%')).toBe(false); // ein Wert hat sich geändert
  expect(isSameLine(P, '- [ ] Probe klären')).toBe(false); // ein Wort ist weg
  expect(isSameLine(P, '- [ ] Probe klären heute %%ob:k3x9%%')).toBe(false); // anderer Text
  expect(isSameLine('- Probe klären', '- [ ] Probe klären')).toBe(false); // ein Kästchen kam dazu
});

test('an answer under a point merges with a tick of that point, whichever side has which', () => {
  const base = n(P, Q, '');
  const both = n(PX, A1, Q, '');
  expect(mergeText(base, n(P, A1, Q, ''), n(PX, Q, ''))).toEqual({ ok: true, text: both });
  expect(mergeText(base, n(PX, Q, ''), n(P, A1, Q, ''))).toEqual({ ok: true, text: both });
});

test('a tick merges with a hint the routine put under the point', () => {
  const hint = '  - Hinweis (02.12.): Beispiel';
  expect(mergeText(n(P, Q, ''), n(PX, Q, ''), n(P, hint, Q, ''))).toEqual({ ok: true, text: n(PX, hint, Q, '') });
});

test('a new Ergänzung after the last one, which was ticked elsewhere, merges', () => {
  const base = n('## Ergänzungen', '- [ ] Muster anrufen', '');
  const r = mergeText(base, n('## Ergänzungen', '- [ ] Muster anrufen', '- [ ] Probe schreiben', ''), n('## Ergänzungen', '- [x] Muster anrufen', ''));
  expect(r).toEqual({ ok: true, text: n('## Ergänzungen', '- [x] Muster anrufen', '- [ ] Probe schreiben', '') });
});

test('a second answer merges with the first one marked as processed', () => {
  expect(mergeText(n(P, A1, Q, ''), n(P, A1, A2, Q, ''), n(P, A1E, Q, ''))).toEqual({ ok: true, text: n(P, A1E, A2, Q, '') });
});

test('a tick on one side and a new marker word on the other side of the same line give both', () => {
  const marked = '- [ ] Probe klären %%ob:k3x9 todo:AAMkTEST9%%';
  const both = n('- [x] Probe klären %%ob:k3x9 todo:AAMkTEST9%%', Q);
  expect(mergeText(n(P, Q), n(PX, Q), n(marked, Q))).toEqual({ ok: true, text: both });
  expect(mergeText(n(P, Q), n(marked, Q), n(PX, Q))).toEqual({ ok: true, text: both });
});

test('the same tick on both sides counts once, also when one side adds an answer under the point', () => {
  const base = n(P, Q, '');
  const both = n(PX, A1, Q, '');
  expect(mergeText(base, n(PX, Q, ''), n(PX, A1, Q, ''))).toEqual({ ok: true, text: both });
  expect(mergeText(base, n(PX, A1, Q, ''), n(PX, Q, ''))).toEqual({ ok: true, text: both });
});

test('a tick merges with a new marker word and an answer under the point from the other side', () => {
  const base = n(P, Q, '');
  const marked = '- [ ] Probe klären %%ob:k3x9 todo:AAMkTEST9%%';
  const both = n('- [x] Probe klären %%ob:k3x9 todo:AAMkTEST9%%', A1, Q, '');
  expect(mergeText(base, n(PX, Q, ''), n(marked, A1, Q, ''))).toEqual({ ok: true, text: both });
  expect(mergeText(base, n(marked, A1, Q, ''), n(PX, Q, ''))).toEqual({ ok: true, text: both });
});

test('a ticked or marked line that the other side does not have exactly once next to its new lines stays a conflict', () => {
  // Die andere Seite hat P zweimal (mit verschiedenen neuen Wörtern), dazwischen eine Antwort: Welches P ist es?
  const twice = n('- [ ] Probe klären %%ob:k3x9 eins%%', A1, '- [ ] Probe klären %%ob:k3x9 zwei%%', Q, '');
  expect(mergeText(n(P, Q, ''), n(PX, Q, ''), twice)).toEqual({ ok: false });
  // Dieselbe Antwort steht unter P und unter Q. Die andere Seite löscht Q samt Antwort und setzt die Antwort unter P auf
  // erledigt. Die Änderung an der gelöschten Antwort darf nicht in der verbliebenen aufgehen.
  const same = n(P, A1, Q, A1, '');
  expect(mergeText(same, n(P, A1, Q, A1E, ''), n(P, A1E, '  - Hinweis (02.12.): Beispiel', ''))).toEqual({ ok: false });
});

test('a tick goes onto the line in its place on the other side only if that line fits exactly one line from before', () => {
  // Die eine Seite hakt den schlichten Punkt ab. Die andere hat an seiner Stelle den Punkt mit ob:k3x9 und einem neuen Wort, darunter
  // einen neuen Punkt. Ebenso gut kann sie den schlichten Punkt gelöscht und den mit ob:k3x9 markiert haben: Der Haken säße dann auf
  // einem Punkt, den niemand abgehakt hat.
  const plain = n('- [ ] Probe klären', P, Q);
  const ticked = n('- [x] Probe klären', P, Q);
  const unclear = n('- [ ] Probe klären %%ob:k3x9 gemeldet%%', '- [ ] Beispiel neu', Q);
  expect(mergeText(plain, ticked, unclear)).toEqual({ ok: false });
  expect(mergeText(plain, unclear, ticked)).toEqual({ ok: false });
  // Passt die Zeile zu genau einer Zeile von vorher, gilt der Haken weiter: Der Text kommt nur einmal vor, oder bei gleichem Text
  // fehlt ihr ein Wort aus den Markern der anderen (ob:k3x9).
  const once = n('- [ ] Muster anrufen', P, Q);
  const onceMarked = n('- [ ] Muster anrufen %%todo:AAMkTEST9%%', '- [ ] Beispiel neu', Q);
  const onceBoth = n('- [x] Muster anrufen %%todo:AAMkTEST9%%', '- [ ] Beispiel neu', Q);
  expect(mergeText(once, n('- [x] Muster anrufen', P, Q), onceMarked)).toEqual({ ok: true, text: onceBoth });
  expect(mergeText(once, onceMarked, n('- [x] Muster anrufen', P, Q))).toEqual({ ok: true, text: onceBoth });
  const marked = n('- [ ] Probe klären %%gemeldet%%', '- [ ] Beispiel neu', Q);
  const both = n('- [x] Probe klären %%gemeldet%%', '- [ ] Beispiel neu', Q);
  expect(mergeText(plain, ticked, marked)).toEqual({ ok: true, text: both });
  expect(mergeText(plain, marked, ticked)).toEqual({ ok: true, text: both });
});

test('these stay a conflict: the point rewritten, deleted or with another id, two different boxes, different marker words', () => {
  const base = n(P, Q, '');
  const answered = n(P, A1, Q, '');
  expect(mergeText(base, answered, n('- [ ] Anderer Punkt', Q, '')).ok).toBe(false);
  expect(mergeText(base, answered, n(Q, '')).ok).toBe(false);
  expect(mergeText(base, answered, n('- [x] Probe klären %%ob:zzzz%%', Q, '')).ok).toBe(false);
  expect(mergeText(n(P, Q), n(PX, Q), n('- [X] Probe klären %%ob:k3x9%%', Q)).ok).toBe(false);
  expect(mergeText(n(P, Q), n('- [ ] Probe klären %%ob:k3x9 gemeldet%%', Q), n('- [ ] Probe klären %%ob:k3x9 erledigt%%', Q)).ok).toBe(false);
});

test('indented points and Windows line endings keep their indent and line ends', () => {
  const base = n('- [ ] Oben\r', '\t- [ ] Unterpunkt %%ob:abcd%%\r', '- [ ] Unten\r', '');
  const answered = n('- [ ] Oben\r', '\t- [ ] Unterpunkt %%ob:abcd%%\r', '\t  - Antwort (02.12.): ok %%antwort%%\r', '- [ ] Unten\r', '');
  const ticked = n('- [ ] Oben\r', '\t- [x] Unterpunkt %%ob:abcd%%\r', '- [ ] Unten\r', '');
  expect(mergeText(base, answered, ticked)).toEqual({ ok: true, text: answered.replace('\t- [ ] Unterpunkt', '\t- [x] Unterpunkt') });
});

test('a ticked line that slid to another place is not merged line by line', () => {
  // ours löscht P0 und schreibt oben "  - A", theirs schreibt oben dasselbe, hakt P0 ab und löscht P1. Zeile für Zeile
  // sähe theirs wie zwei Ersetzungen aus (P0 durch "  - A", P1 durch "- [x] P0"), und P0 käme zurück.
  const original = n('- [ ] P0', '- [ ] P1', '- [ ] P2');
  const deleted = n('  - A', '- [ ] P1', '- [ ] P2');
  const slid = n('  - A', '- [x] P0', '- [ ] P2');
  expect(mergeText(original, deleted, slid)).toEqual({ ok: false });
  expect(mergeText(original, slid, deleted)).toEqual({ ok: false });
  // Hat die andere Seite unter P1 geantwortet, landete die Antwort Zeile für Zeile unter P0.
  expect(mergeText(original, slid, n('- [ ] P0', '- [ ] P1', '  - A'))).toEqual({ ok: false });
});

test('no line is lost, doubled or put under another point when ticks meet insertions', () => {
  // Drei Punkte. Jede Seite behält, hakt ab oder löscht jeden davon und fügt höchstens eine Antwort "  - A" hinter
  // Punkt i ein (i = -1: ganz oben). Beide Seiten schreiben dieselbe Antwort: Gleicher Text unter verschiedenen
  // Punkten darf nichts verwechseln.
  const original = ['- [ ] P0', '- [ ] P1', '- [ ] P2'];
  const answer = '  - A';
  const sides = new Map<string, string[]>();
  for (let code = 0; code < 27 * 5; code++) {
    const fates = [code % 3, Math.floor(code / 3) % 3, Math.floor(code / 9) % 3]; // 0 behalten, 1 abhaken, 2 löschen
    const insertAfter = Math.floor(code / 27) - 2; // -2: nichts einfügen, -1: ganz oben
    const lines = insertAfter === -1 ? [answer] : [];
    original.forEach((line, i) => {
      if (fates[i] === 0) lines.push(line);
      if (fates[i] === 1) lines.push(line.replace('[ ]', '[x]'));
      if (insertAfter === i) lines.push(answer);
    });
    sides.set(lines.join('\n'), lines);
  }

  const point = (line: string) => line.replace('[x]', '[ ]'); // Punkte werden ohne Kästchen verglichen
  const ticked = (lines: string[], line: string) => lines.includes(line.replace('[ ]', '[x]'));
  const answers = (lines: string[]) => lines.filter((line) => line === answer).length;
  // Der Punkt über jeder Antwort: die nächste Punktzeile darüber, "oben", wenn keine darüber steht.
  const owners = (lines: string[]) => {
    let owner = 'oben';
    const result: string[] = [];
    for (const line of lines) {
      if (line === answer) result.push(owner);
      else owner = point(line);
    }
    return result;
  };
  const problems: string[] = [];
  let merged = 0;
  for (const [oursText, ours] of sides) {
    for (const [theirsText, theirs] of sides) {
      if ([oursText, theirsText].includes(original.join('\n')) || oursText === theirsText) continue; // Schnellwege
      const r = mergeText(original.join('\n'), oursText, theirsText);
      if (!r.ok) continue;
      merged++;
      const out = r.text.split('\n');
      const detail = `ours: ${ours.join(' | ')}\ntheirs: ${theirs.join(' | ')}\nErgebnis: ${out.join(' | ')}`;
      // Ein Punkt steht genau dann im Ergebnis, wenn beide Seiten ihn haben, in der alten Reihenfolge.
      const kept = original.filter((line) => [ours, theirs].every((side) => side.some((other) => point(other) === line)));
      if (out.filter((line) => line !== answer).map(point).join() !== kept.join()) problems.push(`Punkte: ${detail}`);
      // Er ist genau dann abgehakt, wenn mindestens eine Seite ihn abgehakt hat.
      if (kept.some((line) => ticked(out, line) !== (ticked(ours, line) || ticked(theirs, line)))) problems.push(`Haken: ${detail}`);
      // Keine Antwort geht verloren, und es entstehen keine neuen.
      const count = answers(out);
      if (count < Math.max(answers(ours), answers(theirs)) || count > answers(ours) + answers(theirs)) problems.push(`Antworten: ${detail}`);
      // Jede Antwort steht unter demselben Punkt wie auf einer Seite, die dort eine hat.
      const sideOwners = new Set([...owners(ours), ...owners(theirs)]);
      if (owners(out).some((owner) => !sideOwners.has(owner))) problems.push(`Antwort unter anderem Punkt: ${detail}`);
    }
  }
  expect(problems.slice(0, 3)).toEqual([]);
  expect(merged).toBeGreaterThan(50); // die Prüfung läuft nicht leer
});

test('Haken, Marker und Antworten bleiben richtig, zufällige Fälle mit Kennungen und gleichen Texten', () => {
  // Die Ausgangsnotiz hat sechs Punkte aus genau vier sichtbaren Texten, gleiche Texte nie direkt nebeneinander. Etwa jeder
  // zweite Punkt hat eine eigene Kennung %%ob:kN%%. So stehen gleiche Texte mit verschiedenen Kennungen da, einer mit und einer
  // ohne Kennung oder beide ganz gleich. Jede Seite macht eine bis drei Änderungen: einen Punkt abhaken, ein Wort an einen Marker
  // hängen (an einen Punkt mit Kennung oder an eine eigene Antwort), eine Antwort unter einen Punkt schreiben (wie `answerLine`:
  // hinter die Zeilen, die schon darunter eingerückt sind) oder einen Punkt samt seinen Antworten löschen. In jedem zehnten Lauf
  // ändert eine Seite nichts. Antworttexte gibt es je Lauf und Seite nur einmal ("links 1", "rechts 2"), so lässt sich jede
  // Antwort genau zählen. Wo es um denselben Punkt oder dieselbe Antwort geht, wird der sichtbare Text verglichen (ohne Marker,
  // das Kästchen immer als [ ]): Ganz gleiche Zeilen kann auch das Zusammenführen nicht auseinanderhalten.
  //
  // Zwei bekannte Ausnahmen aus Paket 18 sind ausgeschlossen, weil der Generator sie nicht erzeugt:
  // - „Löscht die andere Seite einen Punkt mit Kennung und setzt dieselbe Kennung an einen gleich lautenden Punkt, … landet der
  //   Haken auf dem Punkt mit Kennung“. Die Seiten hängen Wörter nur an Marker, die schon da sind, und nie eine Kennung ob:.
  // - „Eine Zeile nur aus `%%` zählt wie eine Leerzeile“. Marker stehen nur am Ende eines Punkts oder einer Antwort.
  // Alles andere, was das Zusammenführen still falsch machen könnte (zwei gleiche Nachbarzeilen, gleich lautende Punkte, die der
  // Vergleich anders paart, Antworten unter einem anderen Punkt), macht die Gegenprobe zum Konflikt. Darum läuft der Generator
  // für mehrere Startwerte ohne Ausnahmen.
  const texts = ['Probe klären', 'Muster bestellen', 'Beispiel prüfen', 'Vorlage senden'];

  type Answer = { text: string; words: string[] };
  type Point = { text: string; box: ' ' | 'x'; words: string[]; answers: Answer[] };
  type Note = (Point | null)[]; // Platz i: was aus Punkt i der Ausgangsnotiz wird, null heißt gelöscht

  const marker = (words: string[]) => (words.length > 0 ? ` %%${words.join(' ')}%%` : '');
  const linesOf = (note: Note) => [
    ...note.flatMap((point) =>
      point === null
        ? []
        : [
            `- [${point.box}] ${point.text}${marker(point.words)}`,
            ...point.answers.map((answer) => `  - Antwort (05.12.): ${answer.text}${marker(['antwort', ...answer.words])}`),
          ],
    ),
    '',
  ];

  const makeOriginal = (random: () => number, pick: (count: number) => number) => (): Note => {
    for (;;) {
      const chosen: string[] = [];
      while (chosen.length < 6) {
        const text = texts[pick(texts.length)];
        if (text !== chosen[chosen.length - 1]) chosen.push(text);
      }
      if (new Set(chosen).size === texts.length) {
        return chosen.map((text, i) => ({ text, box: ' ', words: random() < 0.5 ? [`ob:k${i + 1}`] : [], answers: [] }));
      }
    }
  };

  const makeEdit = (pick: (count: number) => number) => (from: Note, side: string, changes: number): Note => {
    const note: Note = from.map((point) => point && { ...point, words: [...point.words], answers: [] });
    let written = 0;
    for (let k = 0; k < changes; k++) {
      const points = note.filter((point): point is Point => point !== null);
      const moves: (() => void)[][] = [
        // abhaken
        points.filter((point) => point.box === ' ').map((point) => () => void (point.box = 'x')),
        // ein Wort an einen Marker hängen, den der Punkt oder die eigene Antwort schon hat
        [
          ...points
            .filter((point) => point.words.length > 0)
            .flatMap((point) => ['gemeldet', 'todo:T1'].filter((word) => !point.words.includes(word)).map((word) => () => void point.words.push(word))),
          ...points
            .flatMap((point) => point.answers)
            .filter((answer) => !answer.words.includes('erledigt'))
            .map((answer) => () => void answer.words.push('erledigt')),
        ],
        // eine Antwort unter einen Punkt, hinter die Antworten, die dort schon stehen
        points.map((point) => () => void point.answers.push({ text: `${side} ${++written}`, words: [] })),
        // einen Punkt samt seinen Antworten löschen
        points.map((point) => () => void (note[note.indexOf(point)] = null)),
      ].filter((options) => options.length > 0);
      const options = moves[pick(moves.length)];
      options[pick(options.length)]();
    }
    return note;
  };

  const shown = (line: string) => line.replace(/ %%[^%]*%%$/, '').replace(/^- \[x\] /, '- [ ] ');
  const isPoint = (line: string) => line.startsWith('- [');
  const isAnswer = (line: string) => line.startsWith('  - Antwort ');
  // Zu jeder Antwort der sichtbare Text des Punkts darüber.
  const owners = (lines: string[]) => {
    const found = new Map<string, string>();
    let owner = 'oben';
    for (const line of lines) {
      if (isAnswer(line)) found.set(shown(line), owner);
      else if (isPoint(line)) owner = shown(line);
    }
    return found;
  };

  const problems: string[] = [];
  let merged = 0;
  let conflicts = 0;
  let unchanged = 0;
  for (const seed of [2027, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    const random = seeded(seed);
    const pick = (count: number) => Math.floor(random() * count);
    const original = makeOriginal(random, pick);
    const edit = makeEdit(pick);
    for (let run = 0; run < 2000; run++) {
      const base = original();
      const idle = run % 10 === 0 ? (run % 20 === 0 ? 'links' : 'rechts') : null;
      const left = edit(base, 'links', idle === 'links' ? 0 : 1 + pick(3));
      const right = edit(base, 'rechts', idle === 'rechts' ? 0 : 1 + pick(3));
      const [o, a, b] = [base, left, right].map(linesOf);
      const r = mergeText(n(...o), n(...a), n(...b));
      const detail = `\nStartwert: ${seed}\nAusgang: ${o.join(' | ')}\nlinks: ${a.join(' | ')}\nrechts: ${b.join(' | ')}\nErgebnis: ${r.ok ? r.text.split('\n').join(' | ') : 'Konflikt'}`;

      // Hat eine Seite nichts geändert, ist das Ergebnis die andere.
      if (n(...a) === n(...o) || n(...b) === n(...o)) {
        unchanged++;
        const other = n(...a) === n(...o) ? b : a;
        if (!r.ok || r.text !== n(...other)) problems.push(`Eine Seite unverändert: ${detail}`);
        continue;
      }
      if (!r.ok) {
        conflicts++;
        continue;
      }
      merged++;
      const out = r.text.split('\n');
      // Die Punkte, die beide Seiten behalten haben, mit ihren Fassungen links und rechts.
      const kept: { point: Point; versions: Point[] }[] = [];
      base.forEach((point, i) => {
        const [mine, theirs] = [left[i], right[i]];
        if (point && mine && theirs) kept.push({ point, versions: [mine, theirs] });
      });
      const isTicked = (versions: Point[]) => versions.some((version) => version.box === 'x');

      // Das Ergebnis besteht aus Punkten und Antworten, nur die letzte Zeile ist leer.
      if (out.slice(0, -1).some((line) => !isPoint(line) && !isAnswer(line)) || out[out.length - 1] !== '') problems.push(`Aufbau: ${detail}`);
      // (a) Jeder Punkt steht so oft im Ergebnis, wie ihn beide Seiten haben, in der alten Reihenfolge.
      if (n(...out.filter(isPoint).map(shown)) !== n(...kept.map(({ point }) => `- [ ] ${point.text}`))) problems.push(`Punkte: ${detail}`);
      // (b) Ein Haken steht nur an einem Punkt, den eine Seite mit demselben sichtbaren Text abgehakt hat.
      const ticked = new Set([...a, ...b].filter((line) => line.startsWith('- [x] ')).map(shown));
      if (out.some((line) => line.startsWith('- [x] ') && !ticked.has(shown(line)))) problems.push(`Haken: ${detail}`);
      // (c) Keine Antwort geht verloren, keine entsteht neu.
      const answers = (...sides: string[][]) => sides.flat().filter(isAnswer).map(shown).sort();
      if (n(...answers(out)) !== n(...answers(a, b))) problems.push(`Antworten: ${detail}`);
      // (d) Jede Antwort steht unter einem Punkt mit demselben sichtbaren Text wie auf ihrer Seite.
      const before = new Map([...owners(a), ...owners(b)]);
      if ([...owners(out)].some(([answer, owner]) => before.get(answer) !== owner)) problems.push(`Antwort unter anderem Punkt: ${detail}`);

      // Zusätzlich zu (a) bis (d), damit auch verlorene Haken und Markerwörter auffallen:
      // (e) Kein Haken geht verloren: Je sichtbarem Text stehen mindestens so viele Haken im Ergebnis, wie es Punkte mit diesem Text
      // gibt, die beide Seiten behalten und eine abgehakt hat.
      for (const text of new Set(kept.map(({ point }) => point.text))) {
        const wanted = kept.filter(({ point, versions }) => point.text === text && isTicked(versions)).length;
        if (out.filter((line) => line.startsWith('- [x] ') && shown(line) === `- [ ] ${text}`).length < wanted) problems.push(`Haken verloren: ${detail}`);
      }
      // (f) Eine Kennung macht den Punkt eindeutig: Er steht genau dann im Ergebnis, wenn beide Seiten ihn behalten haben, einmal,
      // abgehakt, wenn eine Seite ihn abgehakt hat, und mit den Markerwörtern beider Seiten. Jede Antwort behält ihre Markerwörter.
      // Verglichen werden alle Zeilen mit Marker, die Wörter darin sortiert.
      const signature = (line: string) => `${line.replace(/ %%.*%%$/, '')} %%${(/ %%(.*)%%$/.exec(line)?.[1] ?? '').split(' ').sort().join(' ')}%%`;
      const withMarkers = [
        ...kept
          .filter(({ point }) => point.words.length > 0)
          .map(({ point, versions }) => {
            const words = [...new Set(versions.flatMap((version) => version.words))].sort().join(' ');
            return `- [${isTicked(versions) ? 'x' : ' '}] ${point.text} %%${words}%%`;
          }),
        ...[...a, ...b].filter(isAnswer).map(signature),
      ];
      if (n(...out.filter((line) => line.endsWith('%%')).map(signature).sort()) !== n(...withMarkers.sort())) problems.push(`Kennung oder Marker: ${detail}`);
    }
  }

  expect(problems.slice(0, 3)).toEqual([]);
  // Die Probe darf nicht leer laufen: genug Fälle, die sich zusammenführen lassen, und genug, die nicht.
  expect(merged).toBeGreaterThanOrEqual(3000);
  expect(conflicts).toBeGreaterThanOrEqual(3000);
  expect(unchanged).toBeGreaterThanOrEqual(1000);
}, 20000);

// Paket 24: Gegenprobe. Antwortzeilen wie in der Karte „Morgenbriefing“.
const answer = (text: string) => `  - Antwort (12.12.): ${text} %%antwort%%`;

test('Gegenprobe: eine gelöschte Zeile steht nicht wieder da, keine geht verloren, keine steht doppelt', () => {
  expect(verifyMerge(['- [ ] P', '- [ ] Q'], ['- [ ] P', '- [ ] Q'], ['- [ ] P'], ['- [ ] P', '- [ ] Q'])).toBe(false);
  expect(verifyMerge(['- [ ] P'], ['- [ ] P', '- [ ] C'], ['- [ ] P', '- [ ] D'], ['- [ ] P', '- [ ] C'])).toBe(false);
  expect(verifyMerge(['- [ ] P'], ['- [ ] P', '- [ ] C'], ['- [ ] P'], ['- [ ] P', '- [ ] C', '- [ ] C'])).toBe(false);
  expect(verifyMerge(['- [ ] P'], ['- [ ] P', '- [ ] C'], ['- [ ] P', '- [ ] D'], ['- [ ] P', '- [ ] C', '- [ ] D'])).toBe(true);
});

test('Gegenprobe: Haken, Marker und Windows-Zeilenenden ändern die Anzahl nicht', () => {
  expect(verifyMerge(['- [ ] P', '- [ ] Q'], ['- [x] P', '- [ ] Q'], ['- [ ] P', '- [ ] Q %%gemeldet%%'], ['- [x] P', '- [ ] Q %%gemeldet%%'])).toBe(true);
  expect(verifyMerge(['- [ ] P\r', ''], ['- [x] P\r', ''], ['- [ ] P\r', `${answer('ja')}\r`, ''], ['- [x] P\r', `${answer('ja')}\r`, ''])).toBe(true);
});

test('Gegenprobe: dieselbe Änderung auf beiden Seiten zählt einmal oder zweimal', () => {
  expect(verifyMerge(['- [ ] P'], ['- [ ] P', '- [ ] C'], ['- [ ] P', '- [ ] C'], ['- [ ] P', '- [ ] C'])).toBe(true);
  expect(verifyMerge(['- [ ] P'], ['- [ ] P', '- [ ] C'], ['- [ ] P', '- [ ] C'], ['- [ ] P', '- [ ] C', '- [ ] C'])).toBe(true);
  expect(verifyMerge(['- [ ] P', '- [ ] Q'], ['- [ ] P'], ['- [ ] P'], ['- [ ] P'])).toBe(true);
});

test('Gegenprobe: löschen beide Seiten einen Text, der mehrmals dasteht, ist es ein Konflikt', () => {
  expect(verifyMerge(['- [ ] P', '- [ ] Q', '- [ ] P'], ['- [ ] P', '- [ ] Q'], ['- [ ] Q', '- [ ] P'], ['- [ ] Q', '- [ ] P'])).toBe(false);
  expect(verifyMerge(['a', '', 'b', ''], ['a', 'b', ''], ['a', '', 'b'], ['a', 'b'])).toBe(false);
});

test('Gegenprobe: eine Zeile nur aus Markern zählt mit ihrem Text, nicht als Leerzeile', () => {
  const hidden = ['a', '%%', 'b', '%%'];
  expect(verifyMerge(hidden, hidden, [...hidden, 'c'], ['a', '', 'b', '%%', 'c'])).toBe(false);
  expect(verifyMerge(hidden, hidden, [...hidden, 'c'], [...hidden, 'c'])).toBe(true);
});

test('Gegenprobe: eine eindeutige Kennung steht genau einmal da, wenn beide Seiten sie behalten haben', () => {
  const k1 = '- [ ] V %%ob:k1%%';
  expect(verifyMerge([k1], ['- [x] V %%ob:k1%%'], [k1], ['- [x] V %%ob:k1%%'])).toBe(true);
  expect(verifyMerge([k1], ['- [x] V %%ob:k1%%'], [k1], [])).toBe(false);
  expect(verifyMerge([k1], ['- [x] V %%ob:k1%%'], [k1], ['- [x] V %%ob:k1%%', '- [x] V %%ob:k1%%'])).toBe(false);
});

test('Gegenprobe: hat eine Seite die Kennung gelöscht, steht sie nicht mehr da, und hat die andere die Zeile geändert, ist es ein Konflikt', () => {
  const k5 = '- [ ] V %%ob:k5%%';
  expect(verifyMerge([k5, '- [ ] M'], ['- [ ] M'], [k5, '- [ ] M'], ['- [ ] M'])).toBe(true);
  expect(verifyMerge([k5, '- [ ] M'], ['- [ ] M'], [k5, '- [ ] M'], [k5, '- [ ] M'])).toBe(false);
  expect(verifyMerge([k5, '- [ ] M'], ['- [ ] M'], ['- [ ] V %%ob:k5 todo:T1%%', '- [ ] M'], ['- [ ] M'])).toBe(false);
});

test('Gegenprobe: gleich lautende Punkte mit verschiedener Kennung sind verschiedene Punkte, quelle: ist keine Kennung', () => {
  expect(verifyMerge(['- [ ] V %%ob:k1%%', '- [ ] V %%ob:k5%%', '- [ ] M'], ['- [ ] V %%ob:k5%%', '- [ ] M'], ['- [ ] V %%ob:k1%%', '- [ ] M'], ['- [ ] M'])).toBe(true);
  expect(verifyMerge(['- [ ] V %%quelle:[[X]]%%', '- [ ] V %%quelle:[[Y]]%%', '- [ ] M'], ['- [ ] V %%quelle:[[Y]]%%', '- [ ] M'], ['- [ ] V %%quelle:[[X]]%%', '- [ ] M'], ['- [ ] M'])).toBe(false);
});

test('Gegenprobe: jede eingerückte Zeile steht unter demselben Punkt wie auf einer der beiden Seiten', () => {
  const base = ['- [ ] P', '- [ ] Q'];
  const ours = ['- [ ] P', answer('x'), '- [ ] Q'];
  expect(verifyMerge(base, ours, base, ours)).toBe(true);
  expect(verifyMerge(base, ours, base, ['- [ ] P', '- [ ] Q', answer('x')])).toBe(false);
  // Ein abgehakter Punkt ist derselbe Punkt.
  expect(verifyMerge(base, ours, ['- [x] P', '- [ ] Q'], ['- [x] P', answer('x'), '- [ ] Q'])).toBe(true);
  // Gleich lautende Punkte sind für die Gegenprobe derselbe Punkt.
  const twice = ['- [ ] P', '- [ ] Q', '- [ ] P'];
  expect(verifyMerge(twice, [...twice, answer('x')], twice, ['- [ ] P', answer('x'), '- [ ] Q', '- [ ] P'])).toBe(true);
});

test('Gegenprobe: Besitzer ist die nächste weniger eingerückte Zeile darüber, Abschnitte prüft sie nicht', () => {
  const base = ['- [ ] P', '  - [ ] p1', '', '## B', '- [ ] Q'];
  const ours = ['- [ ] P', '  - [ ] p1', '    - Antwort (12.12.): tief %%antwort%%', '', '## B', '- [ ] Q'];
  expect(verifyMerge(base, ours, base, ours)).toBe(true);
  expect(verifyMerge(base, ours, base, ['- [ ] P', '  - [ ] p1', '', '## B', '- [ ] Q', '    - Antwort (12.12.): tief %%antwort%%'])).toBe(false);
  expect(verifyMerge(base, ours, base, ['- [ ] P', '  - [ ] p1', '    - Antwort (12.12.): tief %%antwort%%', '', '- [ ] Q', '## B'])).toBe(true);
});

test('Gegenprobe: eine mit Tab eingerückte Antwort gehört zum Punkt darüber', () => {
  const base = ['- [ ] P', '- [ ] Q'];
  const ours = ['- [ ] P', '\t- Antwort (12.12.): x %%antwort%%', '- [ ] Q'];
  expect(verifyMerge(base, ours, base, ours)).toBe(true);
  expect(verifyMerge(base, ours, base, ['- [ ] P', '- [ ] Q', '\t- Antwort (12.12.): x %%antwort%%'])).toBe(false);
});

test('Gegenprobe: eine Zeile nur aus Markern zählt auch mit Windows-Zeilenende mit ihrem Text', () => {
  const hidden = ['a\r', '%%\r', 'b\r', '%%\r'];
  expect(verifyMerge(hidden, hidden, [...hidden, 'c\r'], ['a\r', '\r', 'b\r', '%%\r', 'c\r'])).toBe(false);
  expect(verifyMerge(hidden, hidden, [...hidden, 'c\r'], [...hidden, 'c\r'])).toBe(true);
});

test('Gegenprobe: eine Kennung an zwei Zeilen der Ausgangsfassung zählt nach dem Text', () => {
  const twice = ['- [ ] V %%ob:k1%%', '- [ ] V %%ob:k1%%', '- [ ] M'];
  const once = ['- [ ] V %%ob:k1%%', '- [ ] M'];
  // Beide Seiten löschen je eine Kopie: Der Text stand mehrmals da, also Konflikt.
  expect(verifyMerge(twice, once, ['- [ ] V %%ob:k1%%', '- [ ] M'], once)).toBe(false);
  // Nur eine Seite löscht eine Kopie.
  expect(verifyMerge(twice, once, twice, once)).toBe(true);
  expect(verifyMerge(twice, once, twice, twice)).toBe(false);
});

test('Gegenprobe: setzt eine Seite eine vorhandene Kennung an eine weitere Zeile, stehen beide Zeilen da', () => {
  const k1 = '- [ ] A %%ob:k1%%';
  expect(verifyMerge([k1, '- [ ] B'], [k1, '- [ ] B'], [k1, '- [ ] B %%ob:k1%%'], [k1, '- [ ] B %%ob:k1%%'])).toBe(true);
  expect(verifyMerge([k1, '- [ ] B'], [k1, '- [ ] B'], [k1, '- [ ] B %%ob:k1%%'], [k1, '- [ ] B %%ob:k1%%', '- [ ] C %%ob:k1%%'])).toBe(false);
  expect(verifyMerge([k1, '- [ ] B'], [k1, '- [ ] B'], [k1, '- [ ] B %%ob:k1%%'], [k1, '- [ ] B'])).toBe(false);
});

test('Paket 24: diese Fälle werden zum Konflikt statt still falsch', () => {
  // P, Q, P: die eine Seite hakt das erste P und Q ab, die andere löscht Q und ein P (beide Richtungen)
  expect(mergeText(n('- [ ] P', '- [ ] Q', '- [ ] P', ''), n('- [x] P', '- [x] Q', '- [ ] P', ''), n('- [ ] P', ''))).toEqual({ ok: false });
  expect(mergeText(n('- [ ] P', '- [ ] Q', '- [ ] P', ''), n('- [ ] P', ''), n('- [x] P', '- [x] Q', '- [ ] P', ''))).toEqual({ ok: false });
  // P, Q, R: „Q weg, Antwort unter P“ und „R weg, Antwort unter Q“
  expect(mergeText(n('- [ ] P', '- [ ] Q', '- [ ] R', ''), n('- [ ] P', answer('links'), '- [ ] R', ''), n('- [ ] P', '- [ ] Q', answer('rechts'), ''))).toEqual({ ok: false });
  // Eine neue Antwort unter einem Punkt, dessen Zeile die andere Seite gelöscht hat
  expect(mergeText(n('- [ ] O', '- [ ] P', answer('alt'), '- [ ] Q', ''), n('- [ ] O', answer('alt'), '- [ ] Q', ''), n('- [ ] O', '- [ ] P', answer('alt'), answer('neu'), '- [ ] Q', ''))).toEqual({ ok: false });
  // Zwei gleiche Nachbarzeilen (beide Richtungen)
  expect(mergeText(n('- [ ] P', '- [ ] P', ''), n('- [x] P', '- [ ] P', ''), n('- [ ] P', ''))).toEqual({ ok: false });
  expect(mergeText(n('- [ ] P', '- [ ] P', ''), n('- [ ] P', ''), n('- [x] P', '- [ ] P', ''))).toEqual({ ok: false });
  // Gleicher Text mit und ohne Kennung
  expect(mergeText(n('- [ ] V %%ob:k1%%', '- [ ] B', '- [ ] P', '- [ ] V', '- [ ] P', '- [ ] M', ''), n('- [ ] V %%ob:k1%%', '- [ ] B', '- [ ] P', '- [ ] M', ''), n('- [ ] B', '- [x] V', '- [ ] P', '- [ ] M', ''))).toEqual({ ok: false });
  // Punkt mit Kennung auf der einen Seite gelöscht, auf der anderen markiert
  expect(mergeText(n('- [ ] B', '- [ ] V %%ob:k2%%', '- [ ] P %%ob:k3%%', '- [ ] M', '- [ ] V %%ob:k5%%', '- [ ] M', ''), n('- [ ] B', '- [ ] V %%ob:k2%%', '- [ ] P %%ob:k3%%', '- [ ] M', ''), n('- [ ] B', '- [ ] V %%ob:k2 todo:T1%%', '- [ ] P %%ob:k3%%', '- [ ] V %%ob:k5 todo:T1%%', '- [ ] M', ''))).toEqual({ ok: false });
});

test('Paket 24: der Alltag geht weiter ohne Konflikt zusammen', () => {
  // Windows-Zeilenenden, Haken hier, Antwort dort
  expect(mergeText(n('- [ ] P\r', '- [ ] Q\r', ''), n('- [x] P\r', '- [ ] Q\r', ''), n('- [ ] P\r', '- [ ] Q\r', `${answer('ja')}\r`, ''))).toEqual({ ok: true, text: n('- [x] P\r', '- [ ] Q\r', `${answer('ja')}\r`, '') });
  // Ergänzung mit Leerzeile hier, die Routine löscht oben eine Leerzeile und schreibt den Abendüberblick neu
  expect(
    mergeText(
      n('# T', '', '', '## Morgenbriefing (automatisch)', '- [ ] P', '- [ ] Q', '', '## Abendüberblick (automatisch)', 'alt', ''),
      n('# T', '', '', '## Morgenbriefing (automatisch)', '- [ ] P', '- [ ] Q', '', '## Ergänzungen', '', '- neu', '', '## Abendüberblick (automatisch)', 'alt', ''),
      n('# T', '', '## Morgenbriefing (automatisch)', '- [ ] P', '- [ ] Q', '', '## Abendüberblick (automatisch)', 'neu am Abend', ''),
    ),
  ).toEqual({ ok: true, text: n('# T', '', '## Morgenbriefing (automatisch)', '- [ ] P', '- [ ] Q', '', '## Ergänzungen', '', '- neu', '', '## Abendüberblick (automatisch)', 'neu am Abend', '') });
  // Antwort hier gelöscht, ihr Punkt dort abgehakt
  expect(mergeText(n('- [ ] P', answer('weg'), '- [ ] Q', ''), n('- [ ] P', '- [ ] Q', ''), n('- [x] P', answer('weg'), '- [ ] Q', ''))).toEqual({ ok: true, text: n('- [x] P', '- [ ] Q', '') });
  // Unterpunkt hier abgehakt, Antwort unter einem anderen Punkt dort
  expect(mergeText(n('- [ ] P', '  - [ ] p1', '  - [ ] p2', '- [ ] Q', ''), n('- [ ] P', '  - [x] p1', '  - [ ] p2', '- [ ] Q', ''), n('- [ ] P', '  - [ ] p1', '  - [ ] p2', '- [ ] Q', answer('zu Q'), ''))).toEqual({ ok: true, text: n('- [ ] P', '  - [x] p1', '  - [ ] p2', '- [ ] Q', answer('zu Q'), '') });
  // Gleicher Antworttext unter zwei Punkten, Haken hier, neue Antwort dort
  expect(mergeText(n('- [ ] P', answer('ok'), '- [ ] Q', answer('ok'), '- [ ] R', ''), n('- [x] P', answer('ok'), '- [ ] Q', answer('ok'), '- [ ] R', ''), n('- [ ] P', answer('ok'), '- [ ] Q', answer('ok'), '- [ ] R', answer('neu'), ''))).toEqual({ ok: true, text: n('- [x] P', answer('ok'), '- [ ] Q', answer('ok'), '- [ ] R', answer('neu'), '') });
});

test('Paket 24: eine Routine setzt eine vorhandene Kennung an eine weitere Zeile, ein Haken geht weiter zusammen', () => {
  const base = n('- [ ] A %%ob:k1%%', '- [ ] B', '- [ ] C', '');
  const routine = n('- [ ] A %%ob:k1%%', '- [ ] B %%ob:k1%%', '- [ ] C', '');
  expect(mergeText(base, n('- [ ] A %%ob:k1%%', '- [ ] B', '- [x] C', ''), routine)).toEqual({ ok: true, text: n('- [ ] A %%ob:k1%%', '- [ ] B %%ob:k1%%', '- [x] C', '') });
  expect(mergeText(base, n('- [x] A %%ob:k1%%', '- [ ] B', '- [ ] C', ''), routine)).toEqual({ ok: true, text: n('- [x] A %%ob:k1%%', '- [ ] B %%ob:k1%%', '- [ ] C', '') });
});

test('Paket 24: Quellen, Überschriften und ein versteckter Block gehen weiter ohne Konflikt zusammen', () => {
  const base = n('## Morgenbriefing (automatisch)', '', '- [ ] A %%quelle:[[2026-12-10]]%%', '- [ ] B %%quelle:[[2026-12-10]]%%', '- [ ] C %%quelle:[[2026-12-09]]%%', '', '%%', 'versteckt', '%%', '', '## Ergänzungen', '', '- alt', '');
  const app = n('## Morgenbriefing (automatisch)', '', '- [x] A %%quelle:[[2026-12-10]]%%', '- [ ] B %%quelle:[[2026-12-10]]%%', '- [ ] C %%quelle:[[2026-12-09]]%%', '', '%%', 'versteckt', '%%', '', '## Ergänzungen', '', '- alt', '- neu', '');
  const routine = n('## Morgenbriefing (automatisch)', '', '- [ ] A %%quelle:[[2026-12-10]]%%', '- [ ] B %%quelle:[[2026-12-10]] gemeldet%%', '- [ ] C %%quelle:[[2026-12-09]]%%', '', '%%', 'versteckt', 'noch mehr', '%%', '', '## Ergänzungen', '', '- alt', '');
  expect(mergeText(base, app, routine)).toEqual({ ok: true, text: n('## Morgenbriefing (automatisch)', '', '- [x] A %%quelle:[[2026-12-10]]%%', '- [ ] B %%quelle:[[2026-12-10]] gemeldet%%', '- [ ] C %%quelle:[[2026-12-09]]%%', '', '%%', 'versteckt', 'noch mehr', '%%', '', '## Ergänzungen', '', '- alt', '- neu', '') });
});
