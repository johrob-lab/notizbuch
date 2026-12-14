import { h, render } from 'preact';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { KartenHinweise } from '../../src/ui/KartenHinweise';

// Die zwei Meldezeilen unter den Karten: Hinweise in der Statuszeile, Fehler in der Alarmzeile. Beide stehen immer im Baum.

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(() => {
  render(null, host);
  host.remove();
});

function zeilen() {
  return Array.from(host.querySelectorAll('p.karten-hinweis'));
}

test('ohne Meldung stehen beide Zeilen leer da', () => {
  render(h(KartenHinweise, { hinweis: null, fehler: null }), host);
  expect(zeilen().map((p) => p.getAttribute('role'))).toEqual(['status', 'alert']);
  expect(zeilen().map((p) => p.textContent)).toEqual(['', '']);
});

test('ein Hinweis steht nur in der Statuszeile, ein Fehler nur in der Alarmzeile', () => {
  render(h(KartenHinweise, { hinweis: { text: 'Die Zeile hat sich geändert.' }, fehler: null }), host);
  expect(zeilen().map((p) => p.textContent)).toEqual(['Die Zeile hat sich geändert.', '']);
  render(h(KartenHinweise, { hinweis: null, fehler: { text: 'Das hat nicht geklappt.' } }), host);
  expect(zeilen().map((p) => p.textContent)).toEqual(['', 'Das hat nicht geklappt.']);
  expect(zeilen()[1].classList.contains('fehler')).toBe(true);
});

test('Hinweis und Fehler stehen gleichzeitig da', () => {
  render(h(KartenHinweise, { hinweis: { text: 'Die Zeile hat sich geändert.' }, fehler: { text: 'Das hat nicht geklappt.' } }), host);
  expect(zeilen().map((p) => p.textContent)).toEqual(['Die Zeile hat sich geändert.', 'Das hat nicht geklappt.']);
});
