import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, test } from 'vitest';
import type { Settings } from '../../src/lib/settings';
import { SettingsPage } from '../../src/ui/Settings';
import { vorgeschlagenesGeraet } from '../../src/ui/Setup';

// Das Gerät „iPhone“: Der Vorschlag bei der Einrichtung und die schmale Fassung der Einstellungen (nur Gerät, Zugang, Version).

const BASE: Settings = { token: 'test-zugang-0123456789', repo: 'muster/vault-test', device: 'iPad', smoothing: 'mittel', prediction: true };

const hosts: HTMLElement[] = [];

async function mount(settings: Settings, handy?: boolean): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  await act(() => {
    render(
      h(SettingsPage, {
        settings,
        warning: null,
        passive: false,
        handy,
        onChange: async () => undefined,
        onAccess: async () => null,
        onKiKey: async () => null,
        onKiRemove: async () => undefined,
      }),
      host,
    );
  });
  return host;
}

afterEach(() => {
  for (const host of hosts.splice(0)) {
    render(null, host);
    host.remove();
  }
});

const legends = (host: HTMLElement) => [...host.querySelectorAll('legend')].map((l) => l.textContent);

test('schlägt iPhone vor, wenn die kürzere Seite unter 600 ist', () => {
  expect(vorgeschlagenesGeraet({ width: 390, height: 844 })).toBe('iPhone');
  expect(vorgeschlagenesGeraet({ width: 844, height: 390 })).toBe('iPhone');
  expect(vorgeschlagenesGeraet({ width: 599, height: 900 })).toBe('iPhone');
  expect(vorgeschlagenesGeraet({ width: 600, height: 900 })).toBe('iPad');
  expect(vorgeschlagenesGeraet({ width: 1024, height: 1366 })).toBe('iPad');
  expect(vorgeschlagenesGeraet({ width: 1920, height: 1080 })).toBe('iPad');
  // Größe unbekannt (0 × 0): lieber iPad als ein falsches iPhone.
  expect(vorgeschlagenesGeraet({ width: 0, height: 0 })).toBe('iPad');
  expect(vorgeschlagenesGeraet({ width: 0, height: 844 })).toBe('iPad');
});

test('Einstellungen am iPhone zeigen nur Gerät, Zugang und Version', async () => {
  const host = await mount({ ...BASE, device: 'iPhone' }, true);
  expect(legends(host)).toEqual(['Gerät']);
  const checked = host.querySelector<HTMLInputElement>('input[name="geraet"]:checked');
  expect(checked?.value).toBe('iPhone');
  expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Zugang ändern')).toBe(true);
  expect(host.textContent).toContain('Version vom');
  for (const weg of ['Glättung', 'Vorhersage', 'Werkzeuge im Vollbild', 'Kritzeln löscht', 'Messung anzeigen']) {
    expect(host.textContent).not.toContain(weg);
  }
  expect([...host.querySelectorAll('h2')].map((x) => x.textContent)).toEqual(['Zugang']);
});

test('Gerät bietet iPad, iPhone und Firmen-PC in dieser Reihenfolge', async () => {
  const host = await mount(BASE);
  const geraet = [...host.querySelectorAll('fieldset.wahl')].find((f) => f.querySelector('legend')?.textContent === 'Gerät');
  expect([...(geraet?.querySelectorAll('label') ?? [])].map((l) => l.textContent)).toEqual(['iPad', 'iPhone', 'Firmen-PC']);
  expect(legends(host)).toContain('Glättung');
});
