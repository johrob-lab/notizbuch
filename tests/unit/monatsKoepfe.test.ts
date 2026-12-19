import { signal } from '@preact/signals';
import { h, render } from 'preact';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { View } from '../../src/ink/gestures';
import { MonatsKoepfe, stehenderKopfOben } from '../../src/ui/MonatsKoepfe';

// Die Monatskästchen bleiben am oberen Rand der Bühne stehen, sobald die Kästchen des Blatts oben herausgerutscht sind.

let host: HTMLDivElement;
const koepfe = () => Array.from(host.querySelectorAll<HTMLElement>('.monatskopf'));

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(() => {
  render(null, host);
  host.remove();
});

test('stehenderKopfOben is null while the boxes on the paper are visible', () => {
  expect(stehenderKopfOben(null, 31)).toBeNull();
  expect(stehenderKopfOben({ s: 0.69, x: 10, y: 20 }, 31)).toBeNull();
  expect(stehenderKopfOben({ s: 1, x: 0, y: -148 }, 31)).toBeNull();
});

test('stehenderKopfOben is null for a zero scale', () => {
  expect(stehenderKopfOben({ s: 0, x: 0, y: -300 }, 31)).toBeNull();
  expect(stehenderKopfOben({ s: -1, x: 0, y: -300 }, 31)).toBeNull();
});

test('stehenderKopfOben follows the top edge of the stage', () => {
  expect(stehenderKopfOben({ s: 1, x: 0, y: -149 }, 31)).toBe(149);
  expect(stehenderKopfOben({ s: 0.5, x: 0, y: -300 }, 31)).toBe(600);
  expect(stehenderKopfOben({ s: 2, x: -500, y: -2000 }, 31)).toBe(1000);
});

test('stehenderKopfOben stops above the last day of its month', () => {
  expect(stehenderKopfOben({ s: 1, x: 0, y: -1540 }, 31)).toBe(1516);
  expect(stehenderKopfOben({ s: 1, x: 0, y: -1400 }, 28)).toBe(1384);
});

test('MonatsKoepfe shows nothing while the boxes on the paper are visible', () => {
  const ansicht = signal<View | null>({ s: 1, x: 0, y: 0 });
  render(h(MonatsKoepfe, { monate: ['2027-03', '2027-04'], ansicht }), host);
  expect(koepfe()).toHaveLength(0);
});

test('MonatsKoepfe puts both month boxes at the top over their columns', () => {
  const ansicht = signal<View | null>({ s: 1, x: 0, y: -600 });
  render(h(MonatsKoepfe, { monate: ['2027-03', '2027-04'], ansicht }), host);
  const k = koepfe();
  expect(k.map((e) => e.textContent)).toEqual(['März 2027', 'April 2027']);
  expect(k.map((e) => e.style.left)).toEqual(['40px', '608px']);
  for (const e of k) {
    expect(e.style.top).toBe('600px');
    expect(e.style.width).toBe('544px');
    expect(e.style.height).toBe('32px');
    expect(e.getAttribute('aria-hidden')).toBe('true');
  }
});

test('MonatsKoepfe follows the view and stops each box with its month', async () => {
  const ansicht = signal<View | null>({ s: 1, x: 0, y: -600 });
  render(h(MonatsKoepfe, { monate: ['2027-01', '2027-02'], ansicht }), host);
  ansicht.value = { s: 1, x: 0, y: -1450 };
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
  expect(koepfe().map((e) => e.style.top)).toEqual(['1450px', '1384px']);
});
