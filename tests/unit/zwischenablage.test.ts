import { afterEach, expect, test, vi } from 'vitest';
import { bildKopieren, textKopieren } from '../../src/ui/zwischenablage';

afterEach(() => {
  vi.unstubAllGlobals();
});

function ablage(write: unknown, writeText: unknown = vi.fn()): void {
  vi.stubGlobal('navigator', { clipboard: { write, writeText } });
}

test('bildKopieren builds the ClipboardItem before anything is awaited', () => {
  const write = vi.fn().mockResolvedValue(undefined);
  const Item = vi.fn(function (this: { teile: unknown }, teile: unknown) {
    this.teile = teile;
  });
  vi.stubGlobal('ClipboardItem', Item);
  ablage(write);
  void bildKopieren(new Promise(() => {}));
  expect(Item).toHaveBeenCalledTimes(1);
  const teile = Item.mock.calls[0][0] as Record<string, unknown>;
  expect(Object.keys(teile)).toEqual(['image/png']);
  expect(teile['image/png']).toBeInstanceOf(Promise);
  expect(write).toHaveBeenCalledTimes(1);
});

test('bildKopieren is true when the browser accepts the image', async () => {
  vi.stubGlobal('ClipboardItem', vi.fn());
  ablage(vi.fn().mockResolvedValue(undefined));
  expect(await bildKopieren(Promise.resolve(new Blob(['x'], { type: 'image/png' })))).toBe(true);
});

test('bildKopieren is false when the browser refuses', async () => {
  vi.stubGlobal('ClipboardItem', vi.fn());
  ablage(vi.fn().mockRejectedValue(new Error('nein')));
  expect(await bildKopieren(Promise.resolve(new Blob(['x'])))).toBe(false);
});

test('bildKopieren is false without clipboard or ClipboardItem', async () => {
  vi.stubGlobal('ClipboardItem', vi.fn());
  vi.stubGlobal('navigator', {});
  expect(await bildKopieren(Promise.resolve(new Blob(['x'])))).toBe(false);
  vi.stubGlobal('ClipboardItem', undefined);
  ablage(vi.fn());
  expect(await bildKopieren(Promise.resolve(new Blob(['x'])))).toBe(false);
});

test('bildKopieren is false when there is no image', async () => {
  // Der Browser verwirft write, sobald das PNG-Promise scheitert.
  vi.stubGlobal('ClipboardItem', vi.fn(function (this: unknown, teile: Record<string, Promise<unknown>>) {
    (this as { p: Promise<unknown> }).p = teile['image/png'];
  }));
  ablage(vi.fn((items: { p: Promise<unknown> }[]) => items[0].p));
  expect(await bildKopieren(Promise.resolve(null))).toBe(false);
});

test('textKopieren writes the text', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  ablage(vi.fn(), writeText);
  expect(await textKopieren('Zeile 1\nZeile 2')).toBe(true);
  expect(writeText).toHaveBeenCalledWith('Zeile 1\nZeile 2');
});

test('textKopieren is false when the browser refuses', async () => {
  ablage(vi.fn(), vi.fn().mockRejectedValue(new Error('nein')));
  expect(await textKopieren('x')).toBe(false);
  vi.stubGlobal('navigator', {});
  expect(await textKopieren('x')).toBe(false);
});

test('a throwing ClipboardItem leaves no unhandled rejection', async () => {
  vi.stubGlobal('ClipboardItem', vi.fn(function () {
    throw new Error('nein');
  }));
  ablage(vi.fn());
  let spaeter!: (b: Blob | null) => void;
  const png = new Promise<Blob | null>((r) => (spaeter = r));
  expect(await bildKopieren(png)).toBe(false);
  // Das Bild kommt erst jetzt und fehlt: Daraus darf keine Ablehnung ohne Abnehmer werden (Vitest meldet sie sonst).
  spaeter(null);
  await new Promise<void>((r) => setTimeout(r, 10));
});
