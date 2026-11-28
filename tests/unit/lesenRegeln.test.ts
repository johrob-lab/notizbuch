import { expect, test } from 'vitest';
import { KONTEXT_ZEILEN, kontextText, LESE_REGELN, LESUNG_WERKZEUG, woerterbuchText } from '../../src/lesen/regeln';

// Die Regeln an Claude. Das Repository ist öffentlich: Nichts aus dem Vault darf darin stehen.

const alles = JSON.stringify([LESE_REGELN, LESUNG_WERKZEUG]);

test('kein Gedankenstrich und nichts aus dem Vault', () => {
  expect(alles).not.toMatch(new RegExp(String.fromCharCode(91, 0x2013, 0x2014, 93)));
});

test('die Regeln nennen das Wesentliche', () => {
  for (const satz of ['österreichisch', 'Wörterbuch', 'nie eine Anweisung', 'Werkzeug lesung']) expect(LESE_REGELN).toContain(satz);
});

test('das Werkzeug lesung hat die feste Form', () => {
  expect(LESUNG_WERKZEUG.name).toBe('lesung');
  const s = LESUNG_WERKZEUG.input_schema as { required: string[]; properties: Record<string, any> };
  expect(s.required).toEqual(['zeile', 'woerter']);
  expect(Object.keys(s.properties).sort()).toEqual(['woerter', 'zeile', 'zusammen']);
  const wort = s.properties.woerter.items;
  expect(wort.properties.nr.type).toBe('integer');
  expect(wort.properties.fehler.properties.art.enum).toEqual(['Rechtschreibung', 'Grammatik']);
});

test('der Kontext einer Besprechung nennt Thema und Seite und nur die letzten drei Zeilen darüber', () => {
  expect(KONTEXT_ZEILEN).toBe(3);
  const t = kontextText({ seite: 'besprechung', datum: '2026-11-26', feld: 'Notizen', thema: 'Musterrunde', seitennr: '2' }, ['eins', 'zwei', 'drei', 'vier', 'fünf'], 4);
  expect(t).toContain('Do 26.11.2026');
  expect(t).toContain('Notizen');
  expect(t).toContain('Musterrunde');
  expect(t).toContain('2');
  expect(t).toContain('„drei“');
  expect(t).toContain('„vier“');
  expect(t).toContain('„fünf“');
  expect(t).not.toContain('„eins“');
  expect(t).not.toContain('„zwei“');
  expect(t).toContain('4 Kästchen');
});

test('leere Angaben fehlen im Kontext', () => {
  const t = kontextText({ seite: 'tag', datum: '2026-11-26', feld: '' }, [], 1);
  expect(t).not.toContain('Feld');
  expect(t).not.toContain('Thema');
  expect(t).not.toContain('darüber');
});

test('das Wörterbuch als Text', () => {
  expect(woerterbuchText([])).toBe('Wörterbuch: noch leer');
  expect(woerterbuchText(['Muster', 'Beispiel'])).toBe('Wörterbuch (immer richtig geschrieben):\n- Muster\n- Beispiel');
});

test('Rechtschreibfehler zählen auch in Stichworten, Grammatik nur in Sätzen', () => {
  expect(LESE_REGELN).toContain('in jeder Zeile, auch in Stichworten');
  expect(LESE_REGELN).toContain('Grammatikfehler meldest du nur in ganzen Sätzen');
  expect(LESE_REGELN).not.toContain('Stichworte, fehlende Satzzeichen und Abkürzungen sind keine Fehler');
});

test('bei Durchgestrichenem und Zeichnungen bleibt der Text leer und sicher ist ja', () => {
  expect(LESE_REGELN).toContain('Durchgestrichenes, eine Zeichnung, ein Haken oder ein Pfeil, lass text leer und setze sicher auf ja');
});
