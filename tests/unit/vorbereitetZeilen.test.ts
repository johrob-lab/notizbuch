import { h, render } from 'preact';
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';
import type { VorbereitetZeile } from '../../src/lib/vorbereitet';
import { VorbereitetZeilen, type Kaestchen } from '../../src/ui/VorbereitetZeilen';

// Die Zeilen der vorbereiteten Punkte, wie beide Karten sie zeichnen: Titel, Aufgaben mit Kästchen und Text mit Punkt. Das Kästchen
// ist auf den Notizseiten handgezeichnet und auf der Karte hinter „Vorbereitet (n)“ glatt.

const ZEILEN: VorbereitetZeile[] = [
  { art: 'titel', text: 'Erster Block' },
  { art: 'aufgabe', text: 'Muster prüfen', done: false, line: 4, source: '- [ ] Muster prüfen' },
  { art: 'aufgabe', text: 'Probe melden', done: true, line: 5, source: '- [x] Probe melden' },
  { art: 'text', text: 'Hinweis zur Probe' },
];

let host: HTMLUListElement;
let onToggle: Mock<(line: number, source: string) => void>;

function mount(o: { gesperrt?: boolean; kaestchen?: Kaestchen } = {}) {
  render(h(VorbereitetZeilen, { zeilen: ZEILEN, gesperrt: o.gesperrt ?? false, kaestchen: o.kaestchen ?? 'hand', onToggle }), host);
}

beforeEach(() => {
  host = document.createElement('ul');
  document.body.append(host);
  onToggle = vi.fn<(line: number, source: string) => void>();
});

afterEach(() => {
  render(null, host);
  host.remove();
});

test('zeichnet Titel, Aufgaben und Text wie die Karten', () => {
  mount();
  const items = Array.from(host.querySelectorAll('li'));
  expect(items.map((li) => li.getAttribute('class'))).toEqual(['titel', 'aufgabe', 'aufgabe erledigt', 'text']);
  const haken = Array.from(host.querySelectorAll('button.haken[role="checkbox"]'));
  expect(haken.map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'true']);
  expect(haken.map((b) => b.getAttribute('aria-label'))).toEqual(['Muster prüfen', 'Probe melden']);
  expect(items.map((li) => li.querySelector('.strich') !== null)).toEqual([false, false, true, false]);
  expect(items[3].querySelector('span.punkt')?.getAttribute('aria-hidden')).toBe('true');
});

test('das Kästchen hängt von der Karte ab', () => {
  mount({ kaestchen: 'hand' });
  expect(host.querySelectorAll('path.kasten')).toHaveLength(2);
  expect(host.querySelectorAll('rect')).toHaveLength(0);
  const handStrich = host.querySelector('path.strich')?.getAttribute('d');

  mount({ kaestchen: 'glatt' });
  expect(host.querySelectorAll('path.kasten')).toHaveLength(0);
  const rects = Array.from(host.querySelectorAll('rect.kasten'));
  expect(rects).toHaveLength(2);
  for (const r of rects) {
    expect(['x', 'y', 'width', 'height', 'rx'].map((a) => r.getAttribute(a))).toEqual(['4', '4', '22', '22', '5']);
  }
  const glattStrich = host.querySelector('path.strich')?.getAttribute('d');
  expect(handStrich).toBeTruthy();
  expect(glattStrich).toBeTruthy();
  expect(glattStrich).not.toBe(handStrich);
});

test('gesperrt sind alle Kästchen aus, sonst meldet ein Klick Zeile und Text', () => {
  mount({ gesperrt: true });
  const haken = Array.from(host.querySelectorAll<HTMLButtonElement>('button.haken'));
  expect(haken.every((b) => b.disabled)).toBe(true);
  haken[0].click();
  expect(onToggle).not.toHaveBeenCalled();

  mount({ gesperrt: false });
  const frei = Array.from(host.querySelectorAll<HTMLButtonElement>('button.haken'));
  expect(frei.some((b) => b.disabled)).toBe(false);
  frei[0].click();
  expect(onToggle).toHaveBeenCalledTimes(1);
  expect(onToggle).toHaveBeenCalledWith(4, '- [ ] Muster prüfen');
});
