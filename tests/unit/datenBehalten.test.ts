import { afterEach, expect, test, vi } from 'vitest';
import { datenBehalten } from '../../src/lib/datenBehalten';

// Die Bitte an den Browser, die Daten zu behalten, darf die App nie stören: nicht warten, nie werfen, nichts unbehandelt lassen.

const original = Object.getOwnPropertyDescriptor(navigator, 'storage');

function setStorage(storage: unknown) {
  Object.defineProperty(navigator, 'storage', { value: storage, configurable: true });
}

afterEach(() => {
  if (original) Object.defineProperty(navigator, 'storage', original);
  else delete (navigator as { storage?: unknown }).storage;
});

test('fragt einmal', () => {
  const persist = vi.fn(async () => true);
  setStorage({ persist });
  datenBehalten();
  expect(persist).toHaveBeenCalledTimes(1);
});

test('wirft nicht, wenn persist sofort wirft', () => {
  setStorage({
    persist: () => {
      throw new Error('sofort');
    },
  });
  expect(() => datenBehalten()).not.toThrow();
});

test('ein abgelehntes persist bleibt still', async () => {
  const persist = vi.fn(() => Promise.reject(new Error('nein')));
  setStorage({ persist });
  expect(() => datenBehalten()).not.toThrow();
  await Promise.resolve();
  await Promise.resolve();
  expect(persist).toHaveBeenCalledTimes(1);
});

test('ohne navigator.storage geschieht nichts', () => {
  setStorage(undefined);
  expect(() => datenBehalten()).not.toThrow();
});
