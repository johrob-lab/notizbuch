import { h, render } from 'preact';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { GestureFilter } from '../../src/ink/gestures';
import { DEFAULT_INK } from '../../src/lib/settings';
import { FuellerPanel, fuellerPanel } from '../../src/ui/FuellerPanel';
import { initInkPrefs } from '../../src/ui/inkPrefs';

// Das Füllfeder-Fenster hört auf Escape: Es schließt und verbraucht das Escape. Hat schon jemand anderes es verbraucht (etwa ein Feld),
// bleibt das Fenster offen. Das Fenster zeigt sich nur, solange die Füllfeder gewählt ist.

let host: HTMLDivElement;

const panel = () => host.querySelector('.fueller-fenster');
const escape = () => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });

beforeEach(async () => {
  initInkPrefs({ token: 'test-zugang-0123456789', repo: 'muster/vault-test', device: 'iPad', smoothing: 'mittel', prediction: true, ink: { ...DEFAULT_INK, tool: 'pen', pen: 'fueller' } });
  host = document.createElement('div');
  document.body.append(host);
  render(h(FuellerPanel, { filter: new GestureFilter() }), host);
  fuellerPanel.value = { at: 'mitte' };
  await Promise.resolve();
});

afterEach(() => {
  fuellerPanel.value = null;
  render(null, host);
  host.remove();
});

test('Escape schließt das Füllfeder-Fenster und gilt als verbraucht', async () => {
  await new Promise((r) => setTimeout(r, 0));
  expect(panel()).not.toBeNull();
  const e = escape();
  document.body.dispatchEvent(e);
  expect(fuellerPanel.value).toBeNull();
  expect(e.defaultPrevented).toBe(true);
});

test('ein Escape in einem Feld einer Rückfrage gehört der Rückfrage, das Fenster bleibt offen', async () => {
  await new Promise((r) => setTimeout(r, 0));
  const dialog = document.createElement('dialog');
  const feld = document.createElement('input');
  dialog.append(feld);
  document.body.append(dialog);
  const e = escape();
  feld.dispatchEvent(e);
  dialog.remove();
  expect(fuellerPanel.value).not.toBeNull();
  expect(e.defaultPrevented).toBe(false);
});

test('ein Escape, das schon verbraucht ist, lässt das Füllfeder-Fenster offen', async () => {
  await new Promise((r) => setTimeout(r, 0));
  const used = (e: Event) => e.preventDefault();
  document.body.addEventListener('keydown', used);
  document.body.dispatchEvent(escape());
  document.body.removeEventListener('keydown', used);
  expect(fuellerPanel.value).not.toBeNull();
  expect(panel()).not.toBeNull();
});
