import 'fake-indexeddb/auto';
import { forceCloseDatabase, IDBFactory } from 'fake-indexeddb';
import { unwrap } from 'idb';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { handschriftAn, kiModelOf, loadSettings, pruefenAn, saveSettings, updateSettings, vollbildOf, type Settings } from '../../src/lib/settings';
import { openStore, type Store } from '../../src/sync/store';

// Alles hier ist erfunden, auch der Token.
const settings: Settings = {
  token: 'test-zugang-0123456789',
  repo: 'johrob-lab/2-gehirn-test',
  device: 'iPad',
  smoothing: 'mittel',
  prediction: true,
  quickSwitchPos: [40, 120],
  tokenExpiry: '2027-10-29',
};

let store: Store;

beforeEach(async () => {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  store = await openStore();
});
afterEach(() => store.close());

test('the store has its four areas', () => {
  expect([...store.objectStoreNames].sort()).toEqual(['files', 'meta', 'outbox', 'settings']);
});

test('without saved settings it reads null', async () => {
  expect(await loadSettings(store)).toBeNull();
});

test('settings round trip', async () => {
  await saveSettings(store, settings);
  expect(await loadSettings(store)).toEqual(settings);
});

test('settings are kept under the key settings in the area settings', async () => {
  await saveSettings(store, settings);
  expect(await store.get('settings', 'settings')).toEqual(settings);
});

test('saving again replaces the old settings', async () => {
  await saveSettings(store, settings);
  const next: Settings = { token: 'test-zugang-neu', repo: settings.repo, device: 'Firmen-PC', smoothing: 'aus', prediction: false };
  await saveSettings(store, next);
  expect(await loadSettings(store)).toEqual(next);
});

test('settings survive closing and opening the store again', async () => {
  await saveSettings(store, settings);
  const again = await openStore();
  expect(await loadSettings(again)).toEqual(settings);
  again.close();
});

test('stores with different names do not share settings', async () => {
  await saveSettings(store, settings);
  const other = await openStore('anderes-notizbuch');
  expect(await loadSettings(other)).toBeNull();
  other.close();
});

test('the token is kept in IndexedDB only', async () => {
  await saveSettings(store, settings);
  expect(JSON.stringify({ ...localStorage })).not.toContain(settings.token);
  expect(JSON.stringify({ ...sessionStorage })).not.toContain(settings.token);
  expect(await store.getAll('files')).toEqual([]);
  expect(await store.getAll('outbox')).toEqual([]);
  expect(await store.getAll('meta')).toEqual([]);
});

test('settings still save after the browser closed the connection in the background', async () => {
  await saveSettings(store, settings);
  await store.run(async (db) => db.close());
  const next: Settings = { ...settings, device: 'Firmen-PC', prediction: false };
  await saveSettings(store, next);
  expect(await loadSettings(store)).toEqual(next);
  const again = await openStore(); // und sie stehen wirklich in der Datenbank
  expect(await loadSettings(again)).toEqual(next);
  again.close();
});

test('settings still load after the browser terminated the connection', async () => {
  await saveSettings(store, settings);
  await store.run(async (db) => forceCloseDatabase(unwrap(db) as never));
  expect(await loadSettings(store)).toEqual(settings);
});

// ---------- Einstellungen ändern ----------

test('an update changes what the callback changes and keeps the rest', async () => {
  await saveSettings(store, settings);
  const saved = await updateSettings(store, (now) => ({ ...now, smoothing: 'stark', prediction: false }));
  expect(saved).toEqual({ ...settings, smoothing: 'stark', prediction: false });
  expect(await loadSettings(store)).toEqual(saved);
  // Auch das, was die Einstellungsseite nicht kennt, bleibt: Ort des Schnellwechsels und Ablaufdatum
  expect(saved?.quickSwitchPos).toEqual([40, 120]);
  expect(saved?.tokenExpiry).toBe('2027-10-29');
});

test('an update of a device that is not set up writes nothing', async () => {
  let called = false;
  const saved = await updateSettings(store, (now) => {
    called = true;
    return now;
  });
  expect(saved).toBeNull();
  expect(called).toBe(false);
  expect(await loadSettings(store)).toBeNull();
});

test('two updates at once both apply', async () => {
  await saveSettings(store, settings);
  const [a, b, c] = await Promise.all([
    updateSettings(store, (now) => ({ ...now, smoothing: 'leicht' })),
    updateSettings(store, (now) => ({ ...now, prediction: false })),
    updateSettings(store, (now) => ({ ...now, device: 'Firmen-PC' })),
  ]);
  expect(a).not.toBeNull();
  expect(b).not.toBeNull();
  expect(c).not.toBeNull();
  expect(await loadSettings(store)).toEqual({ ...settings, smoothing: 'leicht', prediction: false, device: 'Firmen-PC' });
});

test('an update still saves after the browser closed the connection in the background', async () => {
  await saveSettings(store, settings);
  await store.run(async (db) => db.close());
  const saved = await updateSettings(store, (now) => ({ ...now, smoothing: 'aus' }));
  expect(saved?.smoothing).toBe('aus');
  const again = await openStore();
  expect((await loadSettings(again))?.smoothing).toBe('aus');
  again.close();
});

test('vollbildOf fills gaps and ignores garbage', () => {
  expect(vollbildOf(null)).toEqual({ an: false, werkzeuge: 'kreis' });
  expect(vollbildOf({ vollbild: { an: true } })).toEqual({ an: true, werkzeuge: 'kreis' });
  expect(vollbildOf({ vollbild: { an: 'ja', werkzeuge: 'stern' } })).toEqual({ an: false, werkzeuge: 'kreis' });
  expect(vollbildOf({ vollbild: { an: true, werkzeuge: 'tab' } })).toEqual({ an: true, werkzeuge: 'tab' });
});

test('kiModelOf falls back to sonnet', () => {
  expect(kiModelOf(undefined)).toBe('sonnet');
  expect(kiModelOf({})).toBe('sonnet');
  expect(kiModelOf({ kiModel: 'opus' })).toBe('sonnet');
  expect(kiModelOf({ kiModel: 'haiku' })).toBe('haiku');
});

test('pruefenAn is on without a value, with true and with garbage, and off only with false', () => {
  expect(pruefenAn(undefined)).toBe(true);
  expect(pruefenAn(null)).toBe(true);
  expect(pruefenAn({})).toBe(true);
  expect(pruefenAn({ pruefen: true })).toBe(true);
  expect(pruefenAn({ pruefen: 'aus' })).toBe(true);
  expect(pruefenAn({ pruefen: 0 })).toBe(true);
  expect(pruefenAn({ pruefen: null })).toBe(true);
  expect(pruefenAn({ pruefen: false })).toBe(false);
});

test('handschriftAn is off only with false', () => {
  expect(handschriftAn(undefined)).toBe(true);
  expect(handschriftAn({})).toBe(true);
  expect(handschriftAn({ handschrift: 'nein' })).toBe(true);
  expect(handschriftAn({ handschrift: false })).toBe(false);
});
