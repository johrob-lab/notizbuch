import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';
import type { Settings } from '../../src/lib/settings';
import { SettingsPage } from '../../src/ui/Settings';
import { confirmDialog } from '../../src/ui/Dialog';
import { FAILED } from '../../src/ui/texts';

// Der Abschnitt „KI“ der Einstellungen mit erfundenen Funktionen für die Props: Hier lässt sich bestimmen, was die Probe des
// Schlüssels antwortet. Der Weg durch den Browser (und die Probe bei der Schnittstelle) ist Sache von tests/e2e/settings.spec.ts.

vi.mock('../../src/ui/Dialog', () => ({ confirmDialog: vi.fn() }));

const BASE: Settings = { token: 'test-zugang-0123456789', repo: 'muster/vault-test', device: 'iPad', smoothing: 'mittel', prediction: true };

const hosts: HTMLElement[] = [];

type Fakes = {
  onKiKey: Mock<(key: string) => Promise<string | null>>;
  onKiRemove: Mock<() => Promise<void>>;
  onChange: Mock<(patch: Partial<Settings>) => Promise<void>>;
};

/** Was der Zähler von „Prüfen“ für den laufenden Monat liefert. */
type Zaehler = { monat: string; zeilen: number; cents: number };
/** Was zu „Prüfen“ in die Einstellungen kommt: der Zähler und, solange es pausiert, warum. */
type Pruefen = { pruefenZaehler?: () => Promise<Zaehler>; pruefenPause?: string | null };

function mount(settings: Settings = BASE, fakes: Partial<Fakes> = {}, pruefen: Pruefen = {}): { host: HTMLElement; rerender(pruefen: Pruefen): void } & Fakes {
  const all: Fakes = {
    onKiKey: fakes.onKiKey ?? vi.fn(async (_key: string) => null),
    onKiRemove: fakes.onKiRemove ?? vi.fn(async () => undefined),
    onChange: fakes.onChange ?? vi.fn(async (_patch: Partial<Settings>) => undefined),
  };
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  const show = (more: Pruefen) => render(h(SettingsPage, { settings, warning: null, passive: false, onAccess: async () => null, ...more, ...all }), host);
  show(pruefen);
  return { host, rerender: show, ...all };
}

beforeEach(() => {
  vi.mocked(confirmDialog).mockReset();
});

afterEach(() => {
  for (const host of hosts.splice(0)) {
    render(null, host);
    host.remove();
  }
});

const field = (host: HTMLElement) => host.querySelector<HTMLInputElement>('input[type="password"]')!;
const button = (host: HTMLElement, name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name);
const message = (host: HTMLElement) => host.querySelector('.ki [role="status"]')!;
const section = (host: HTMLElement) => host.querySelector('section.ki')!;

async function type(host: HTMLElement, value: string) {
  await act(() => {
    const input = field(host);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit(host: HTMLElement) {
  await act(() => {
    button(host, 'Prüfen und speichern')!.click();
  });
}

test('a key that does not look like one is refused at once', async () => {
  const { host, onKiKey } = mount();
  expect(host.querySelector(`label[for="${field(host).id}"]`)!.textContent).toBe('KI-Schlüssel');
  await type(host, 'abc');
  await submit(host);
  expect(message(host).textContent).toBe('Das ist kein KI-Schlüssel. Er beginnt mit sk-ant-.');
  expect(onKiKey).not.toHaveBeenCalled();
});

test('the key is checked, saved and never shown', async () => {
  const { host, onKiKey } = mount();
  await type(host, ' sk-ant-test-0000 ');
  await submit(host);
  await vi.waitFor(() => expect(message(host).textContent).toBe('Gespeichert.'));
  expect(onKiKey).toHaveBeenCalledWith('sk-ant-test-0000');
  expect(field(host).value).toBe('');

  const stored = mount({ ...BASE, kiKey: 'sk-ant-test-0000' });
  expect(section(stored.host).textContent).toContain('Schlüssel: gespeichert');
  expect(section(stored.host).textContent).not.toContain('sk-ant');
  expect(section(stored.host).innerHTML).not.toContain('sk-ant');
  expect(field(stored.host).value).toBe('');
  expect(mount().host.querySelector('section.ki')!.textContent).toContain('Schlüssel: keiner');
});

test('a failed check says why and keeps the field', async () => {
  let release!: (text: string) => void;
  const onKiKey = vi.fn((_key: string) => new Promise<string | null>((resolve) => (release = resolve)));
  const { host } = mount(BASE, { onKiKey });
  await type(host, 'sk-ant-test-0000');
  await submit(host);
  const busy = button(host, 'Wird geprüft …')!;
  expect(busy).toBeDefined();
  expect(busy.disabled).toBe(true);
  await act(() => release('Dieser Schlüssel passt nicht.'));
  await vi.waitFor(() => expect(message(host).textContent).toBe('Dieser Schlüssel passt nicht.'));
  expect(field(host).value).toBe('sk-ant-test-0000');
  expect(button(host, 'Prüfen und speichern')!.disabled).toBe(false);
});

test('removing asks first', async () => {
  const stored = { ...BASE, kiKey: 'sk-ant-test-0000' };
  vi.mocked(confirmDialog).mockResolvedValueOnce(true);
  const yes = mount(stored);
  await act(() => {
    button(yes.host, 'Schlüssel entfernen')!.click();
  });
  expect(confirmDialog).toHaveBeenCalledWith({ frage: 'Den KI-Schlüssel und die Kopie deiner Notizen von diesem iPad entfernen?', ja: 'Entfernen' });
  await vi.waitFor(() => expect(yes.onKiRemove).toHaveBeenCalledTimes(1));

  vi.mocked(confirmDialog).mockResolvedValueOnce(false);
  const no = mount(stored);
  await act(() => {
    button(no.host, 'Schlüssel entfernen')!.click();
  });
  await vi.waitFor(() => expect(confirmDialog).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(no.onKiRemove).not.toHaveBeenCalled();

  expect(button(mount().host, 'Schlüssel entfernen')).toBeUndefined();
});

test('lässt sich die Rückfrage nicht öffnen, bleibt der Schlüssel und die Einstellungen sagen es', async () => {
  const { host, onKiRemove } = mount({ ...BASE, kiKey: 'sk-ant-test-0000' });
  vi.mocked(confirmDialog).mockRejectedValueOnce(new Error('geht nicht'));
  await act(() => {
    button(host, 'Schlüssel entfernen')!.click();
  });
  await vi.waitFor(() => expect(message(host).textContent).toBe(FAILED));
  expect(onKiRemove).not.toHaveBeenCalled();
  // Beim nächsten Versuch bleibt die alte Meldung nicht stehen.
  vi.mocked(confirmDialog).mockResolvedValueOnce(false);
  await act(() => {
    button(host, 'Schlüssel entfernen')!.click();
  });
  await vi.waitFor(() => expect(message(host).textContent).toBe(''));
  expect(onKiRemove).not.toHaveBeenCalled();
});

test('the model choice applies at once', async () => {
  const { host, onChange } = mount();
  const radio = (label: string) => [...host.querySelectorAll<HTMLInputElement>('input[name="modell"]')].find((i) => i.parentElement!.textContent === label)!;
  expect(radio('Sonnet (genauer)').checked).toBe(true);
  expect(radio('Haiku (sparsam)').checked).toBe(false);
  await act(() => {
    radio('Haiku (sparsam)').click();
  });
  expect(onChange).toHaveBeenCalledWith({ kiModel: 'haiku' });
});

test('no KI section on the Firmen-PC', () => {
  const { host } = mount({ ...BASE, device: 'Firmen-PC' });
  const headings = [...host.querySelectorAll('h1, h2')].map((e) => e.textContent);
  expect(headings).not.toContain('KI');
  expect(host.querySelector('section.ki')).toBeNull();
  expect([...mount().host.querySelectorAll('h2')].map((e) => e.textContent)).toContain('KI');
});

// ---------- Die Zeile zu „Prüfen“ ----------

const WITH_KEY: Settings = { ...BASE, kiKey: 'sk-ant-test-0000' };
const pruefenLine = (host: HTMLElement) => host.querySelector('section.ki .ki-pruefen')?.textContent ?? null;
const counter = (zeilen: number, cents: number) => vi.fn(async (): Promise<Zaehler> => ({ monat: 'November', zeilen, cents }));

test('the section names the lines Prüfen read this month and about what they cost', async () => {
  const many = mount(WITH_KEY, {}, { pruefenZaehler: counter(312, 94) });
  await vi.waitFor(() => expect(pruefenLine(many.host)).toBe('Prüfen im November: 312 Zeilen, etwa 0,94 $'));
  const cheap = mount(WITH_KEY, {}, { pruefenZaehler: counter(312, 0.4) });
  await vi.waitFor(() => expect(pruefenLine(cheap.host)).toBe('Prüfen im November: 312 Zeilen, unter 1 Cent'));
  const one = mount(WITH_KEY, {}, { pruefenZaehler: counter(1, 0.65) });
  await vi.waitFor(() => expect(pruefenLine(one.host)).toBe('Prüfen im November: 1 Zeile, unter 1 Cent'));
  const none = mount(WITH_KEY, {}, { pruefenZaehler: counter(0, 0) });
  await vi.waitFor(() => expect(pruefenLine(none.host)).toBe('Prüfen im November: noch keine Zeilen'));
});

test('without a key there is no line about Prüfen, and the counter is not asked', async () => {
  const ask = counter(312, 94);
  const { host } = mount(BASE, {}, { pruefenZaehler: ask });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(pruefenLine(host)).toBeNull();
  expect(ask).not.toHaveBeenCalled();
});

test('a counter that can not be read leaves the line out', async () => {
  const broken = vi.fn(async (): Promise<Zaehler> => {
    throw new Error('Speicher geht nicht');
  });
  const { host } = mount(WITH_KEY, {}, { pruefenZaehler: broken });
  await vi.waitFor(() => expect(broken).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(pruefenLine(host)).toBeNull();
  expect(section(host).textContent).toContain('Schlüssel: gespeichert');
});

test('while Prüfen is paused, the section says why right before the cost line, and the line goes with the pause', async () => {
  const why = 'Der KI-Schlüssel passt nicht. Bitte in den Einstellungen prüfen.';
  const pauseLine = (host: HTMLElement) => host.querySelector('section.ki .ki-pruefen-pause');
  const view = mount(WITH_KEY, {}, { pruefenZaehler: counter(3, 1.2), pruefenPause: why });
  await vi.waitFor(() => expect(pruefenLine(view.host)).toBe('Prüfen im November: 3 Zeilen, etwa 0,01 $'));
  expect(pauseLine(view.host)?.textContent).toBe(`Prüfen pausiert: ${why}`);
  expect(pauseLine(view.host)?.nextElementSibling).toBe(view.host.querySelector('section.ki .ki-pruefen'));

  // Ist die Pause vorbei, ist die Zeile weg. Die Zeile mit den Kosten bleibt.
  await act(() => view.rerender({ pruefenZaehler: counter(3, 1.2), pruefenPause: null }));
  expect(pauseLine(view.host)).toBeNull();
  await vi.waitFor(() => expect(pruefenLine(view.host)).toBe('Prüfen im November: 3 Zeilen, etwa 0,01 $'));
  expect(pauseLine(mount(WITH_KEY).host)).toBeNull();
});
