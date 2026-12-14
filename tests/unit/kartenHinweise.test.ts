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

test('ohne Hinweis stehen beide Zeilen leer da', () => {
  render(h(KartenHinweise, { notice: null }), host);
  expect(zeilen().map((p) => p.getAttribute('role'))).toEqual(['status', 'alert']);
  expect(zeilen().map((p) => p.textContent)).toEqual(['', '']);
});

test('ein Hinweis steht in der Statuszeile, ein Fehler in der Alarmzeile', () => {
  render(h(KartenHinweise, { notice: { text: 'Die Zeile hat sich geändert.', alert: false } }), host);
  expect(zeilen().map((p) => p.textContent)).toEqual(['Die Zeile hat sich geändert.', '']);
  render(h(KartenHinweise, { notice: { text: 'Die Zeile hat sich geändert.', alert: true } }), host);
  expect(zeilen().map((p) => p.textContent)).toEqual(['', 'Die Zeile hat sich geändert.']);
  expect(zeilen()[1].classList.contains('fehler')).toBe(true);
});
