import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { IDBFactory } from 'fake-indexeddb';
import { deleteDB } from 'idb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { kopieImSpeicher } from '../../src/gehirn/kopie';
import type { CopyClient } from '../../src/sync/github';
import { useKopie, type KopieHaken } from '../../src/ui/useKopie';

// Alles hier ist erfunden. Die Datenbank liegt im Speicher (fake-indexeddb), pro Test eine frische.

let host: HTMLElement | null = null;

beforeEach(() => {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
});
afterEach(() => {
  if (host) act(() => render(null, host!));
  host?.remove();
  host = null;
});

const client: CopyClient = {
  async headSha() {
    return 'h1';
  },
  async vaultTree() {
    return { entries: [], truncated: false };
  },
  async copyText() {
    return '';
  },
};

const endetBald = (p: Promise<unknown>) =>
  Promise.race([p.then(() => 'fertig'), new Promise((r) => setTimeout(() => r('wartet'), 1000))]);

test('löscht ein anderes Fenster die Kopie, gibt der Haken sie sofort frei und zeigt keine mehr', async () => {
  let haken!: KopieHaken;
  function Probe() {
    haken = useKopie(client, 'beispiel/vault');
    return null;
  }
  host = document.createElement('div');
  document.body.append(host);
  act(() => render(h(Probe, {}), host!));
  await vi.waitFor(() => expect(haken.kopie).not.toBeNull());
  expect(await endetBald(deleteDB('notizbuch-gehirn'))).toBe('fertig');
  await vi.waitFor(() => expect(haken.kopie).toBeNull());
  expect(haken.stand).toBeNull();
  expect(haken.jetzt()).toBeNull();
  expect(haken.laeuft).toBe(false);
  expect(kopieImSpeicher()).toBeNull();
});
