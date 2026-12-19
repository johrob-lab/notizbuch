import { expect, test } from 'vitest';
import type { Kasten } from '../../src/ink/bounds';
import { knopfFuer, LEISTE_TREFFER_PX, naechsterKnopf, SCHUTZSTREIFEN_PX, schutzstreifenVon } from '../../src/ui/leisteTreffer';

// Wohin ein Stifttipp an der Werkzeugleiste gehört: auf den Knopf, den er trifft, sonst auf den nächsten, höchstens 16 Punkte daneben.
// Ein Tipp unter der Leiste zählt, als läge er auf ihrer Unterkante. Die Leiste ist hier 800 breit und 61 hoch, die Knöpfe 44 x 44 bei top 8.

const LEISTE: Kasten = { left: 0, top: 0, right: 800, bottom: 61 };
const knopf = (left: number, top = 8): Kasten => ({ left, top, right: left + 44, bottom: top + 44 });
/** Zwei Knöpfe dicht nebeneinander, dann 5 Punkte Abstand (wie an einer Trennlinie) und der dritte. */
const KNOEPFE = [knopf(0), knopf(44), knopf(93)];

test('a point on a button is that button, a point in the margin the nearest one', () => {
  expect(naechsterKnopf(KNOEPFE, LEISTE, 20, 30)).toBe(0);
  // zwischen 88 und 93: 2 Punkte zum zweiten Knopf, 3 zum dritten, und umgekehrt
  expect(naechsterKnopf(KNOEPFE, LEISTE, 90, 30)).toBe(1);
  expect(naechsterKnopf(KNOEPFE, LEISTE, 91.5, 30)).toBe(2);
  // im Rand unten, 6 Punkte unter dem ersten Knopf
  expect(naechsterKnopf(KNOEPFE, LEISTE, 40, 58)).toBe(0);
});

test('nothing beyond 16 points', () => {
  expect(LEISTE_TREFFER_PX).toBe(16);
  expect(naechsterKnopf(KNOEPFE, LEISTE, 400, 30)).toBe(-1);
  expect(naechsterKnopf(KNOEPFE, LEISTE, 137 + 16, 30)).toBe(2);
  expect(naechsterKnopf(KNOEPFE, LEISTE, 137 + 16.5, 30)).toBe(-1);
  // Wer weniger zulässt, gibt es mit.
  expect(naechsterKnopf(KNOEPFE, LEISTE, 137 + 16, 30, 10)).toBe(-1);
});

test('a point in the strip below counts from the lower edge of the bar', () => {
  expect(naechsterKnopf(KNOEPFE, LEISTE, 22, 70)).toBe(naechsterKnopf(KNOEPFE, LEISTE, 22, 61));
  expect(naechsterKnopf(KNOEPFE, LEISTE, 22, 70)).toBe(0);
  expect(naechsterKnopf(KNOEPFE, LEISTE, 60, 73)).toBe(1);
});

test('in a bar with two rows the strip goes to the lower row', () => {
  // Wie auf dem iPad mini: Der letzte Knopf bricht in eine zweite Reihe um, rechts unter dem Knopf darüber.
  const leiste: Kasten = { left: 0, top: 0, right: 744, bottom: 109 };
  const knoepfe = [knopf(0), knopf(44), knopf(692), knopf(692, 56)];
  expect(naechsterKnopf(knoepfe, leiste, 714, 115)).toBe(3);
  // Unter einem Knopf der oberen Reihe, unter dem keiner mehr steht: Die Unterkante der Leiste ist 57 Punkte von ihm weg.
  expect(naechsterKnopf(knoepfe, leiste, 22, 115)).toBe(-1);
});

test('schutzstreifenVon is 12 points high below the bar', () => {
  expect(SCHUTZSTREIFEN_PX).toBe(12);
  expect(schutzstreifenVon({ left: 4, top: 10, right: 700, bottom: 71 })).toEqual({ left: 4, top: 71, right: 700, bottom: 83 });
});

// ---------- Im DOM ----------

/** Ein Rechteck, wie der Browser es liefert. happy-dom rechnet keine Größen aus: Leiste und Knöpfe bekommen feste Maße. */
const rect = (k: Kasten): DOMRect =>
  ({ ...k, x: k.left, y: k.top, width: k.right - k.left, height: k.bottom - k.top, toJSON: () => ({}) }) as DOMRect;

function leisteImDom(): { leiste: HTMLDivElement; gruppe: HTMLDivElement } {
  const leiste = document.createElement('div');
  const gruppe = document.createElement('div');
  leiste.append(gruppe);
  leiste.getBoundingClientRect = () => rect(LEISTE);
  return { leiste, gruppe };
}

function knopfImDom(eltern: HTMLElement, name: string, kasten: Kasten, gesperrt = false): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('aria-label', name);
  b.disabled = gesperrt;
  b.getBoundingClientRect = () => rect(kasten);
  eltern.append(b);
  return b;
}

test('knopfFuer passes over disabled buttons', () => {
  const { leiste, gruppe } = leisteImDom();
  knopfImDom(gruppe, 'Rückgängig', knopf(0), true);
  const wiederholen = knopfImDom(gruppe, 'Wiederholen', knopf(44));
  // 6 Punkte unter Rückgängig, 10 Punkte links von Wiederholen und 6 darunter
  expect(knopfFuer(leiste, 34, 58)).toBe(wiederholen);
  wiederholen.disabled = true;
  expect(knopfFuer(leiste, 34, 58)).toBeNull();
});

test('knopfFuer passes over buttons without a size', () => {
  const { leiste, gruppe } = leisteImDom();
  // Ein Knopf, der nicht zu sehen ist, hat kein Rechteck: Er läge sonst genau unter dem Tipp.
  knopfImDom(gruppe, 'Versteckt', { left: 34, top: 58, right: 34, bottom: 58 });
  const radierer = knopfImDom(gruppe, 'Radierer', knopf(0));
  expect(knopfFuer(leiste, 34, 58)).toBe(radierer);
  expect(knopfFuer(leiste, 400, 30)).toBeNull();
});
