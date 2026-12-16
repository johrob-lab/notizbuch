import { expect, test } from 'vitest';
import { menueOrt } from '../../src/ui/LassoMenue';

test('the menu sits centred above the anchor, inside the stage', () => {
  expect(menueOrt([200, 300, 400, 380], 8, { w: 100, h: 50 }, { w: 1000, h: 800 })).toEqual({ x: 250, y: 242 });
  expect(menueOrt([0, 300, 40, 380], 8, { w: 100, h: 50 }, { w: 1000, h: 800 })).toEqual({ x: 8, y: 242 });
  expect(menueOrt([950, 300, 1000, 380], 8, { w: 100, h: 50 }, { w: 1000, h: 800 })).toEqual({ x: 892, y: 242 });
});

test('without room above, the menu goes below the anchor', () => {
  expect(menueOrt([200, 20, 400, 80], 8, { w: 100, h: 50 }, { w: 1000, h: 800 })).toEqual({ x: 250, y: 88 });
  expect(menueOrt([200, 20, 400, 790], 8, { w: 100, h: 50 }, { w: 1000, h: 800 })).toEqual({ x: 250, y: 742 });
});
