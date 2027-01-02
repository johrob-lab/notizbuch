import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, test, vi } from 'vitest';
import { GestureFilter } from '../../src/ink/gestures';
import { capturePointer, inside, schluckeDoppeltipp, schluckeKlickNachStift, useLeistenKnopf, type Pressable } from '../../src/ui/pointerBits';

const at = (clientX: number, clientY: number) => ({ clientX, clientY }) as PointerEvent;
const box = { left: 10, right: 50, top: 20, bottom: 60 };

describe('inside', () => {
  it('takes a rectangle, edges included', () => {
    expect(inside(at(10, 20), box)).toBe(true);
    expect(inside(at(50, 60), box)).toBe(true);
    expect(inside(at(51, 40), box)).toBe(false);
    expect(inside(at(30, 19), box)).toBe(false);
  });

  it('takes an element and uses its current box', () => {
    const el = { getBoundingClientRect: () => box } as unknown as Element;
    expect(inside(at(30, 40), el)).toBe(true);
    expect(inside(at(0, 0), el)).toBe(false);
  });
});

describe('capturePointer', () => {
  it('does not throw for a synthetic pointer without an active id', () => {
    const el = {
      setPointerCapture: () => {
        throw new Error('NotFoundError');
      },
    } as unknown as Element;
    expect(() => capturePointer(el, 7)).not.toThrow();
  });

  it('captures the pointer on the element', () => {
    const ids: number[] = [];
    const el = { setPointerCapture: (id: number) => ids.push(id) } as unknown as Element;
    capturePointer(el, 7);
    expect(ids).toEqual([7]);
  });
});

// ---------- Knöpfe der Werkzeugleiste ----------

type Kind = 'pen' | 'touch' | 'mouse';

let host: HTMLDivElement | null = null;
let filter: GestureFilter;
/** Welche Knöpfe in welcher Reihenfolge ausgelöst haben. */
let acted: string[];

/** Zwei Knöpfe aus einem Hook wie in der Werkzeugleiste. Der Radierer kann gesperrt sein (nur für den Hook, nicht im DOM). */
function Leiste({ gesperrt }: { gesperrt: boolean }) {
  const knopf = useLeistenKnopf(filter, (b: Pressable) => acted.push(b.key));
  return h(
    'div',
    null,
    h('button', { type: 'button', ...knopf({ key: 'radierer', disabled: gesperrt }) }),
    h('button', { type: 'button', ...knopf({ key: 'lasso' }) }),
  );
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

/** Radierer von 0 bis 44, Lasso von 44 bis 88, beide 44 hoch. happy-dom rechnet keine Größen aus. */
function mount(gesperrt = false): { radierer: HTMLButtonElement; lasso: HTMLButtonElement } {
  const el = document.createElement('div');
  host = el;
  document.body.append(el);
  render(h(Leiste, { gesperrt }), el);
  const [radierer, lasso] = el.querySelectorAll('button');
  radierer.getBoundingClientRect = () => rect(0, 0, 44, 44);
  lasso.getBoundingClientRect = () => rect(44, 0, 44, 44);
  return { radierer, lasso };
}

/** Ein Zeigerereignis am Element mit der Zeit `t`, ohne Ortsangabe in der Mitte des Radierers. */
function zeiger(el: Element, type: string, kind: Kind, t: number, x = 22, y = 22): void {
  const ev = new PointerEvent(type, { pointerId: 11, pointerType: kind, clientX: x, clientY: y, bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'timeStamp', { value: t });
  el.dispatchEvent(ev);
}

/** Ein Tipp in der Mitte des Elements: aufsetzen zur Zeit `t`, 40 ms später abheben. */
function tipp(el: Element, kind: Kind, t: number): void {
  const r = el.getBoundingClientRect();
  const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
  zeiger(el, 'pointerdown', kind, t, x, y);
  zeiger(el, 'pointerup', kind, t + 40, x, y);
}

/** Ein Klick zur Zeit `t`: Nach Maus, Finger und Stift schickt der Browser `detail` 1, die Tastatur 0. */
function klick(el: Element, detail: number, t: number): void {
  const ev = new MouseEvent('click', { detail, bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'timeStamp', { value: t });
  el.dispatchEvent(ev);
}

beforeEach(() => {
  filter = new GestureFilter();
  acted = [];
});

afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = null;
  }
  vi.useRealTimers();
});

test('useLeistenKnopf: the pen acts on lift, the click after it is not counted again', () => {
  const { radierer } = mount();
  const down = vi.spyOn(filter, 'penDown');
  const up = vi.spyOn(filter, 'penUp');
  zeiger(radierer, 'pointerdown', 'pen', 1000);
  expect(down).toHaveBeenCalledWith(1000);
  expect(acted).toEqual([]);
  zeiger(radierer, 'pointerup', 'pen', 1040);
  expect(up).toHaveBeenCalledWith(1040);
  expect(acted).toEqual(['radierer']);
  // Den Klick, den der Browser aus dem Tipp des Stifts macht, nimmt der Knopf nicht noch einmal.
  klick(radierer, 1, 1060);
  expect(acted).toEqual(['radierer']);
  // Nur diesen einen: Der nächste Klick ist wieder ein Klick.
  klick(radierer, 1, 1500);
  expect(acted).toEqual(['radierer', 'radierer']);
  // Kommt der Klick erst mehr als 1 s nach dem Abheben, stammt er nicht mehr vom Stift.
  tipp(radierer, 'pen', 3000);
  klick(radierer, 1, 4041);
  expect(acted).toEqual(['radierer', 'radierer', 'radierer', 'radierer']);
});

test('useLeistenKnopf: only the click on the button the pen chose is not counted again', () => {
  const { radierer, lasso } = mount();
  tipp(radierer, 'pen', 1000);
  klick(lasso, 1, 1050);
  klick(radierer, 1, 1060);
  expect(acted).toEqual(['radierer', 'lasso']);
});

test('useLeistenKnopf: mouse, finger and keyboard act on the click as before', () => {
  const { radierer } = mount();
  const down = vi.spyOn(filter, 'penDown');
  // Maus und Finger lösen nicht schon mit ihren Zeigerereignissen aus, sondern mit dem Klick danach.
  tipp(radierer, 'mouse', 1000);
  expect(acted).toEqual([]);
  klick(radierer, 1, 1050);
  expect(acted).toEqual(['radierer']);
  tipp(radierer, 'touch', 2000);
  klick(radierer, 1, 2050);
  expect(acted).toEqual(['radierer', 'radierer']);
  // die Tastatur
  klick(radierer, 0, 3000);
  expect(acted).toEqual(['radierer', 'radierer', 'radierer']);
  expect(down).not.toHaveBeenCalled();
});

test('useLeistenKnopf: a click without a pointer always acts, also right after the pen', () => {
  const { radierer } = mount();
  tipp(radierer, 'pen', 1000);
  // `click()` hat `detail` 0 wie die Tastatur: So löst auch ein Stifttipp neben dem Knopf ihn aus.
  radierer.click();
  expect(acted).toEqual(['radierer', 'radierer']);
});

test('useLeistenKnopf: a pen lifted beside the button does nothing', () => {
  const { radierer } = mount();
  const up = vi.spyOn(filter, 'penUp');
  zeiger(radierer, 'pointerdown', 'pen', 1000);
  // Der Knopf hat den Zeiger gefangen: Sein Abheben kommt hier an, auch neben dem Knopf.
  zeiger(radierer, 'pointerup', 'pen', 1040, 60, 22);
  expect(acted).toEqual([]);
  expect(up).toHaveBeenCalledWith(1040);
  // Bricht das System den Stift ab, löst er auch nichts aus. Das Tor hört trotzdem, dass er weg ist.
  zeiger(radierer, 'pointerdown', 'pen', 2000);
  zeiger(radierer, 'pointercancel', 'pen', 2040);
  expect(acted).toEqual([]);
  expect(up).toHaveBeenCalledWith(2040);
});

test('useLeistenKnopf: a disabled button never acts', () => {
  const { radierer } = mount(true);
  tipp(radierer, 'pen', 1000);
  klick(radierer, 1, 2000);
  klick(radierer, 0, 3000);
  expect(acted).toEqual([]);
});

test('schluckeKlickNachStift: the next click of the browser reaches nobody, until a pointer goes down, at most 1 s', () => {
  vi.useFakeTimers();
  const { radierer } = mount();
  schluckeKlickNachStift();
  // Die Tastatur klickt mit `detail` 0: Das geht durch und beendet nichts.
  klick(radierer, 0, 1000);
  expect(acted).toEqual(['radierer']);
  // Der Klick, den der Browser aus dem Stifttipp macht, erreicht niemanden. Der nächste ist wieder ein Klick.
  klick(radierer, 1, 1010);
  expect(acted).toEqual(['radierer']);
  klick(radierer, 1, 1020);
  expect(acted).toEqual(['radierer', 'radierer']);

  // Ein echter Klick setzt zuerst als Zeiger auf: Dann ist das Warten vorbei.
  schluckeKlickNachStift();
  zeiger(radierer, 'pointerdown', 'mouse', 2000);
  klick(radierer, 1, 2050);
  expect(acted).toEqual(['radierer', 'radierer', 'radierer']);

  // Nach 1 s ebenso.
  schluckeKlickNachStift();
  vi.advanceTimersByTime(1000);
  klick(radierer, 1, 4000);
  expect(acted).toEqual(['radierer', 'radierer', 'radierer', 'radierer']);
});

// ---------- Doppeltipp auf einen Link, der den Inhalt wechselt ----------

test('schluckeDoppeltipp: for 400 ms after the change no tap reaches the content, the keyboard and everything beside it do', () => {
  vi.useFakeTimers();
  const app = document.createElement('div');
  app.innerHTML = '<div class="inhalt"><a href="#/todos">Thema</a><input type="checkbox"><canvas></canvas></div><nav><button></button></nav>';
  document.body.append(app);
  const [link, kaestchen, seite, reiter] = [...app.querySelectorAll<HTMLElement>('a, input, canvas, nav button')];
  const angekommen: string[] = [];
  for (const [name, el] of [['Kästchen', kaestchen], ['Seite', seite], ['Reiter', reiter]] as const) {
    for (const type of ['pointerdown', 'mousedown', 'click']) el.addEventListener(type, () => angekommen.push(`${type} ${name}`));
  }
  /** Schickt ein Ereignis und gibt zurück, was es ausgelöst hat, und ob der Browser etwas daraus machen darf. */
  const schick = (el: HTMLElement, e: MouseEvent): [string[], boolean] => {
    angekommen.length = 0;
    const erlaubt = el.dispatchEvent(e);
    return [[...angekommen], erlaubt];
  };
  const maus = (type: string, detail = 1) => new MouseEvent(type, { bubbles: true, cancelable: true, detail, clientX: 100, clientY: 100 });
  const zeiger = (pointerType: string, clientX: number) => new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType, clientX, clientY: 100 });

  link.addEventListener('click', schluckeDoppeltipp);
  link.dispatchEvent(maus('click'));
  // Im ersten Bild steht oft noch der alte Inhalt, der neue ist spätestens im zweiten da. Ab dort zählen die 400 ms.
  vi.advanceTimersToNextFrame();
  vi.advanceTimersToNextFrame();
  vi.advanceTimersByTime(399);
  expect(schick(kaestchen, maus('mousedown'))).toEqual([[], false]);
  expect(schick(kaestchen, maus('click'))).toEqual([[], false]);
  expect(schick(kaestchen, maus('click', 0))).toEqual([['click Kästchen'], true]); // die Tastatur
  expect(schick(reiter, maus('click'))).toEqual([['click Reiter'], true]);
  // Ein Finger, der zieht, setzt auch erst einmal auf. Ein Stift schriebe schon damit, darum zählt er an derselben Stelle nicht.
  expect(schick(seite, zeiger('touch', 100))).toEqual([['pointerdown Seite'], true]);
  expect(schick(seite, zeiger('pen', 120))).toEqual([[], false]);
  expect(schick(seite, zeiger('pen', 130))).toEqual([['pointerdown Seite'], true]);

  vi.advanceTimersByTime(1);
  expect(schick(kaestchen, maus('click'))).toEqual([['click Kästchen'], true]);
  expect(schick(seite, zeiger('pen', 100))).toEqual([['pointerdown Seite'], true]);
  app.remove();
});

test.each(['ctrlKey', 'metaKey', 'shiftKey'])('schluckeDoppeltipp: with %s the page stays, and so does every tap on it', (taste) => {
  const app = document.createElement('div');
  app.innerHTML = '<div class="inhalt"><a href="#/todos">Thema</a><button></button></div>';
  document.body.append(app);
  const klicks = vi.fn();
  app.querySelector('a')!.addEventListener('click', schluckeDoppeltipp);
  app.querySelector('button')!.addEventListener('click', klicks);
  const klick = (o: MouseEventInit = {}) => new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ...o });
  app.querySelector('a')!.dispatchEvent(klick({ [taste]: true }));
  app.querySelector('button')!.dispatchEvent(klick());
  expect(klicks).toHaveBeenCalledTimes(1);
  app.remove();
});
