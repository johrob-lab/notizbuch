import { expect, test } from 'vitest';
import { tagUeberschrift } from '../../src/ui/handy/handyText';

test('tagUeberschrift', () => {
  expect(tagUeberschrift('2026-10-29', '2026-10-29')).toBe('Heute');
  expect(tagUeberschrift('2026-10-30', '2026-10-29')).toBe('Morgen');
  expect(tagUeberschrift('2026-10-31', '2026-10-29')).toBe('Sa 31.10.');
});
