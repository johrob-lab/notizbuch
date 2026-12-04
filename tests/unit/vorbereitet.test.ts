import { describe, expect, it } from 'vitest';
import { tickLine } from '../../src/lib/briefingEdit';
import { knopfText, splitBase, vorbereitetFuer, type VorbereitetZeile } from '../../src/lib/vorbereitet';

const NOTE = [
  '---',
  'date: 2026-10-29',
  '---',
  '# 2026-10-29',
  '',
  '## Morgenbriefing (automatisch)',
  '- [ ] Nicht gemeint',
  '',
  '## Besprechungen (vorbereitet)',
  '',
  '### 08:30 Abstimmung Beispiel',
  'Quelle: Einladung Muster',
  '**Sperren 2027**',
  '- [ ] Liste [[Projekt A|prüfen]] %%ob:ab12%%',
  '- [x] Termin fixiert',
  '- Hinweis ohne Kästchen',
  '',
  '### Jour fixe',
  '- [ ] Punkt Jour fixe',
  '',
  '## Abendüberblick (automatisch)',
  '- [ ] Auch nicht gemeint',
].join('\n');

describe('splitBase', () => {
  it('teilt Tag, Uhrzeit und Thema', () => {
    expect(splitBase('2026-10-29 0830 Abstimmung Beispiel')).toEqual({ day: '2026-10-29', zeit: '0830', thema: 'Abstimmung Beispiel' });
    expect(splitBase('2026-10-29  Ohne Zeit')).toEqual({ day: '2026-10-29', zeit: '', thema: 'Ohne Zeit' });
    expect(splitBase('kein Name')).toBeNull();
  });
});

describe('vorbereitetFuer', () => {
  it('liest den Block mit gleicher Uhrzeit und gleichem Thema', () => {
    const block = vorbereitetFuer(NOTE, '2026-10-29 0830 Abstimmung Beispiel');
    expect(block?.heading).toBe('08:30 Abstimmung Beispiel');
    expect(block?.zeilen).toEqual([
      { art: 'titel', text: 'Sperren 2027' },
      { art: 'aufgabe', text: 'Liste prüfen', done: false, line: 13, source: '- [ ] Liste [[Projekt A|prüfen]] %%ob:ab12%%' },
      { art: 'aufgabe', text: 'Termin fixiert', done: true, line: 14, source: '- [x] Termin fixiert' },
      { art: 'text', text: 'Hinweis ohne Kästchen' },
    ]);
  });

  it('findet den Block an der Uhrzeit, wenn das Thema anders heißt', () => {
    expect(vorbereitetFuer(NOTE, '2026-10-29 0830 Anderes Thema')?.heading).toBe('08:30 Abstimmung Beispiel');
  });

  it('findet den Block am Thema, auch ohne Uhrzeit in der Überschrift und bei anderer Schreibung', () => {
    expect(vorbereitetFuer(NOTE, '2026-10-29 1400 jour FIXE')?.zeilen).toHaveLength(1);
  });

  it('gibt nichts ohne passenden Block, ohne Notiz oder ohne Abschnitt', () => {
    expect(vorbereitetFuer(NOTE, '2026-10-29 1000 Fremd')).toBeNull();
    expect(vorbereitetFuer(null, '2026-10-29 0830 Abstimmung Beispiel')).toBeNull();
    expect(vorbereitetFuer('# 2026-10-29\n\n### 08:30 Abstimmung Beispiel\n- [ ] x', '2026-10-29 0830 Abstimmung Beispiel')).toBeNull();
  });

  it('nimmt bei zwei Blöcken mit gleicher Uhrzeit nur den mit passendem Thema', () => {
    const md = '## Besprechungen (vorbereitet)\n### 09:00 A\n- [ ] a\n### 09:00 B\n- [ ] b';
    expect(vorbereitetFuer(md, '2026-10-29 0900 B')?.zeilen[0]).toMatchObject({ text: 'b' });
    expect(vorbereitetFuer(md, '2026-10-29 0900 C')).toBeNull();
  });

  it('liefert Zeilen, die sich mit tickLine abhaken lassen, auch mit Windows-Zeilenenden', () => {
    const md = NOTE.replace(/\n/g, '\r\n');
    const task = vorbereitetFuer(md, '2026-10-29 0830 Abstimmung Beispiel')?.zeilen[1];
    if (task?.art !== 'aufgabe') throw new Error('keine Aufgabe');
    const result = tickLine(md, task.line, task.source);
    expect(result.ok && result.text.split('\r\n')[13]).toBe('- [x] Liste [[Projekt A|prüfen]] %%ob:ab12%%');
  });
});

const aufgabe = (text: string, done: boolean, line: number): VorbereitetZeile => ({
  art: 'aufgabe',
  text,
  done,
  line,
  source: `- [${done ? 'x' : ' '}] ${text}`,
});
const titel: VorbereitetZeile = { art: 'titel', text: 'Zwischentitel' };
const hinweis: VorbereitetZeile = { art: 'text', text: 'Hinweis' };

it('knopfText zählt offene Aufgaben, ✓ wenn alle erledigt, ohne Aufgaben nur Vorbereitet, ohne Zeilen nichts', () => {
  const heading = '08:00 Thema';
  expect(knopfText(null)).toBeNull();
  expect(knopfText({ heading, zeilen: [] })).toBeNull();
  expect(knopfText({ heading, zeilen: [titel, aufgabe('Eins', false, 4), aufgabe('Zwei', true, 5), aufgabe('Drei', false, 6)] })).toBe('Vorbereitet (2)');
  expect(knopfText({ heading, zeilen: [aufgabe('Eins', true, 4), hinweis, aufgabe('Zwei', true, 6)] })).toBe('Vorbereitet ✓');
  expect(knopfText({ heading, zeilen: [titel, hinweis] })).toBe('Vorbereitet');
});

describe('vorbereitetFuer mit Antworten', () => {
  it('lässt Antworten und Hinweise unter vorbereiteten Punkten weg', () => {
    const md = ['## Besprechungen (vorbereitet)', '', '### 10:00 Musterbesprechung', '- [ ] Probe klären', '  - Antwort (01.12.): geklärt %%antwort%%', '  - Hinweis (01.12.): Beispiel', '- [ ] Muster bestellen', ''].join('\n');
    const block = vorbereitetFuer(md, '2026-12-01 1000 Musterbesprechung');
    expect(block!.zeilen.map((z) => z.text)).toEqual(['Probe klären', 'Muster bestellen']);
    expect(block!.zeilen[1]).toMatchObject({ line: 6 });
  });
});
