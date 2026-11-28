import { expect, test, vi } from 'vitest';
import { mitWort, schreibeWort, WOERTERBUCH_PFAD, woerterAus } from '../../src/lesen/woerterbuch';
import { onNoteWrite } from '../../src/ui/noteQueue';

// Das Wörterbuch fürs Mitlesen. Alle Wörter sind erfunden.

const DATEI = [
  '---',
  'tags:',
  '- notizbuch',
  'date: 2026-11-01',
  '---',
  '# Wörterbuch',
  '',
  'Ein Satz dazu, mit `- Wort` mitten im Text.',
  '- Musterweg',
  '- XQ: eine erfundene Abkürzung',
  '',
  '## Orte',
  '-  Talblick  ',
  '- 7:30',
  '- ',
  '  - eingerückt',
].join('\n');

test('woerterAus nimmt nur die Einträge', () => {
  expect(woerterAus(DATEI)).toEqual(['Musterweg', 'XQ', 'Talblick', '7:30']);
  expect(woerterAus('- Bergau\r\n- Talblick: zweites Wort\r\n')).toEqual(['Bergau', 'Talblick']);
  expect(woerterAus(null)).toEqual([]);
  expect(woerterAus('')).toEqual([]);
});

test('mitWort legt eine neue Datei mit Kopf und Datum an', () => {
  const neu = mitWort(null, 'Musterweg', '2026-11-28')!;
  expect(neu.startsWith('---\ntags: [notizbuch]\ndate: 2026-11-28\n---\n# Wörterbuch\n\n')).toBe(true);
  expect(neu).toContain('`- Wort` oder `- Wort: Erklärung`');
  expect(neu.endsWith('\n\n- Musterweg\n')).toBe(true);
  // Der Kopf selbst bringt keine Wörter mit.
  expect(woerterAus(neu)).toEqual(['Musterweg']);
  expect(neu).not.toMatch(new RegExp(String.fromCharCode(91, 0x2013, 0x2014, 93)));
});

test('mitWort hängt ein neues Wort als letzte Zeile an', () => {
  expect(mitWort('# Wörterbuch\n\n- Musterweg\n', 'Talblick', '2026-11-28')).toBe('# Wörterbuch\n\n- Musterweg\n- Talblick\n');
  // Ohne Zeilenumbruch am Ende und mit Leerzeilen danach: Das Wort kommt direkt hinter den letzten Eintrag.
  expect(mitWort('# Wörterbuch\n\n- Musterweg', 'Talblick', '2026-11-28')).toBe('# Wörterbuch\n\n- Musterweg\n- Talblick\n');
  expect(mitWort('- Musterweg\r\n\r\n', 'Talblick', '2026-11-28')).toBe('- Musterweg\r\n- Talblick\r\n');
  // Nach Text ohne Eintrag trennt eine Leerzeile, eine leere Datei bekommt nur die Zeile.
  expect(mitWort('# Wörterbuch\nNur Text.\n', 'Talblick', '2026-11-28')).toBe('# Wörterbuch\nNur Text.\n\n- Talblick\n');
  expect(mitWort('', ' Tal\nblick ', '2026-11-28')).toBe('- Tal blick\n');
});

test('mitWort gibt null, wenn das Wort schon drin steht, auch in anderer Schreibung', () => {
  expect(mitWort(DATEI, 'musterweg', '2026-11-28')).toBeNull();
  expect(mitWort(DATEI, ' xq ', '2026-11-28')).toBeNull();
  expect(mitWort(DATEI, '   ', '2026-11-28')).toBeNull();
});

/** Eine falsche Engine mit Dateien in einer Map. */
function falscheEngine() {
  const dateien = new Map<string, string>();
  const geschrieben: { path: string; kind: string }[] = [];
  return {
    dateien,
    geschrieben,
    async lookupFresh(path: string) {
      return { text: dateien.get(path) ?? null, unknown: false };
    },
    async write(path: string, text: string, kind: 'md' | 'svg') {
      dateien.set(path, text);
      geschrieben.push({ path, kind });
    },
  };
}

test('schreibeWort legt die Datei an und hängt beim zweiten Wort an', async () => {
  expect(WOERTERBUCH_PFAD).toBe('07 Anhänge/Notizbuch/_Wörterbuch.md');
  const engine = falscheEngine();
  const gemeldet: string[] = [];
  const abmelden = onNoteWrite(engine, (path) => gemeldet.push(path));
  await schreibeWort(engine, 'Musterweg', '2026-11-28');
  await schreibeWort(engine, 'Talblick', '2026-11-29');
  await schreibeWort(engine, 'TALBLICK', '2026-11-29'); // steht schon drin: nichts geschrieben, nichts gemeldet
  abmelden();
  const text = engine.dateien.get(WOERTERBUCH_PFAD)!;
  expect(text).toContain('date: 2026-11-28');
  expect(text.endsWith('\n\n- Musterweg\n- Talblick\n')).toBe(true);
  expect(woerterAus(text)).toEqual(['Musterweg', 'Talblick']);
  expect(engine.geschrieben).toEqual([
    { path: WOERTERBUCH_PFAD, kind: 'md' },
    { path: WOERTERBUCH_PFAD, kind: 'md' },
  ]);
  expect(gemeldet).toEqual([WOERTERBUCH_PFAD, WOERTERBUCH_PFAD]);
});

test('schreibeWort schreibt nichts, wenn offen ist, ob es die Datei gibt', async () => {
  const write = vi.fn(async () => undefined);
  const engine = { lookupFresh: async () => ({ text: null, unknown: true }), write };
  await expect(schreibeWort(engine, 'Musterweg', '2026-11-28')).rejects.toThrow();
  expect(write).not.toHaveBeenCalled();
});
