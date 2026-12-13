import { expect, test } from 'vitest';
import { historieNach } from '../../src/ui/historie';

test('ohne Änderung bleibt es dasselbe Objekt, sonst kommt ein neues', () => {
  const alt = { canUndo: true, canRedo: false };
  expect(historieNach(alt, true, false)).toBe(alt);
  expect(historieNach(alt, true, true)).toEqual({ canUndo: true, canRedo: true });
  expect(historieNach(alt, false, false)).not.toBe(alt);
});
