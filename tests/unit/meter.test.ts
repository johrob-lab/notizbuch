import { expect, test } from 'vitest';
import { InkMeter, meterLabel } from '../../src/ink/meter';

test('meterLabel', () => {
  const m = new InkMeter();
  m.event(0.4, 0);
  m.points(6);
  m.frame(0);
  m.frame(8.3);
  expect(meterLabel(m.summary())).toBe('Arbeit 0,4 ms (max 0,4) · Bild 8,3 ms · Punkte je Bewegung 6');
});

test('empty meter', () => {
  expect(new InkMeter().summary()).toEqual({ events: 0, workAvg: 0, workMax: 0, frameAvg: 0, frames: 0, ptsMax: 0 });
});

test('summary zählt die gemessenen Bildabstände', () => {
  const m = new InkMeter();
  m.frame(0);
  expect(m.summary().frames).toBe(0);
  m.frame(16);
  expect(m.summary().frames).toBe(1);
  m.pause();
  m.frame(100);
  expect(m.summary().frames).toBe(1);
  m.frame(116);
  expect(m.summary().frames).toBe(2);
});

test('meterLabel ist leer, solange kein Bildabstand gemessen ist', () => {
  const m = new InkMeter();
  m.event(0.4, 0);
  m.points(6);
  m.frame(0);
  expect(meterLabel(m.summary())).toBe('');
  m.frame(8.3);
  expect(meterLabel(m.summary())).toBe('Arbeit 0,4 ms (max 0,4) · Bild 8,3 ms · Punkte je Bewegung 6');
});
