import { useRef } from 'preact/hooks';
import type { GestureFilter, TouchMark } from '../ink/gestures';

// Was Ring, Lasche, Rad, das Regler-Fenster und die Werkzeugleiste gemeinsam brauchen: den Zeiger an einem Knopf festhalten, auf
// sein Abheben warten, prüfen, ob er noch auf dem Knopf liegt, und die Regeln, wer einen Knopf auslöst.

/** Hält den Zeiger am Element fest. Ein künstliches Ereignis hat keinen aktiven Zeiger, dann bleibt es beim Versuch. */
export function capturePointer(el: Element, id: number): void {
  try {
    el.setPointerCapture(id);
  } catch {
    // ein künstliches Ereignis hat keinen aktiven Zeiger
  }
}

/** Wartet auf das Abheben (oder den Abbruch) des Zeigers `id`, wo auch immer es ankommt. Gibt zurück, wie man das Warten beendet. */
export function untilLifted(id: number, then: (ev: PointerEvent) => void): () => void {
  function stop() {
    window.removeEventListener('pointerup', end, true);
    window.removeEventListener('pointercancel', end, true);
  }
  function end(ev: PointerEvent) {
    if (ev.pointerId !== id) return;
    stop();
    then(ev);
  }
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
  return stop;
}

type Box = { left: number; right: number; top: number; bottom: number };

/** Liegt der Zeiger noch auf dem Element (oder in dem Rechteck, das es beim Aufsetzen hatte)? */
export function inside(e: PointerEvent, target: Element | Box): boolean {
  const box = 'getBoundingClientRect' in target ? target.getBoundingClientRect() : target;
  return e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
}

export type Pressable = { key: string; disabled?: boolean };

/**
 * Wer einen Knopf auslöst, in Ring und Lasche gleich: Stift und Maus beim Abheben, die Tastatur mit einem Klick ohne Zeigerereignisse
 * (`detail` ist dann 0). Ein Finger nur, wenn das Tor gegen Handballen ihn beim Aufsetzen und beim Abheben annimmt (`acceptTouch`) und
 * er dann noch tippt (`stillTap`): Setzte inzwischen der Stift auf, war der Finger die Hand, und lag er länger als ein Tipp, hielt er
 * nur. Der Stift meldet dem Tor sein Aufsetzen und Abheben. Gibt für jeden Knopf die Ereignisse zurück, die man ihm gibt.
 */
export function useActivation<B extends Pressable>(filter: GestureFilter, act: (b: B) => void) {
  /** Welcher Zeiger auf welchem Knopf liegt (sein `key`) und der Stand des Tors, als er aufsetzte (`mark`, für `stillTap`). */
  const pressed = useRef(new Map<number, { key: string; mark: TouchMark }>());

  function press(e: PointerEvent, b: B) {
    if (e.pointerType === 'pen') filter.penDown(e.timeStamp);
    else if (e.pointerType === 'touch' ? !filter.acceptTouch(e, e.timeStamp) : e.button !== 0) return;
    if (b.disabled) return;
    pressed.current.set(e.pointerId, { key: b.key, mark: filter.mark(e.timeStamp) });
    capturePointer(e.currentTarget as Element, e.pointerId);
  }

  function release(e: PointerEvent, b: B) {
    if (e.pointerType === 'pen') filter.penUp(e.timeStamp);
    const down = pressed.current.get(e.pointerId);
    pressed.current.delete(e.pointerId);
    if (down?.key !== b.key || e.type !== 'pointerup' || b.disabled) return;
    // Kam der Stift, während der Finger auf dem Knopf lag, war der Finger die Hand.
    // Ein Finger, der schon lag, als der Stift aufsetzte, oder der nur hält, war die Hand und tippt nichts.
    if (e.pointerType === 'touch' && (!filter.acceptTouch(e, e.timeStamp) || !filter.stillTap(down.mark, e.timeStamp))) return;
    if (inside(e, e.currentTarget as Element)) act(b);
  }

  return (b: B) => ({
    onPointerDown: (e: PointerEvent) => press(e, b),
    onPointerUp: (e: PointerEvent) => release(e, b),
    onPointerCancel: (e: PointerEvent) => release(e, b),
    onClick: (e: MouseEvent) => {
      if (e.detail === 0) act(b);
    },
  });
}

/** So lange nach dem Stift kann noch der Klick kommen, den der Browser aus seinem Tipp macht. */
const KLICK_NACH_STIFT_MS = 1000;

/**
 * Knöpfe der Werkzeugleiste: Der Stift löst beim Abheben aus (über dem Knopf), Tastatur, Maus und Finger wie bisher über den Klick.
 * Den Klick, den der Browser nach dem Stift noch schickt, nimmt der Hook nicht noch einmal.
 */
export function useLeistenKnopf<B extends Pressable>(filter: GestureFilter, act: (b: B) => void) {
  /** Welcher Stift auf welchem Knopf liegt (sein `key`). */
  const pressed = useRef(new Map<number, string>());
  /** Der Knopf, den der Stift zuletzt ausgelöst hat, und bis wann der nächste Klick des Browsers auf ihm noch von diesem Tipp stammt. */
  const vomStift = useRef<{ key: string; bis: number } | null>(null);

  // Der Stift meldet dem Tor sein Aufsetzen und Abheben, auch auf einem gesperrten Knopf: Solange er aufliegt, ist ein Finger die Hand.
  function press(e: PointerEvent, b: B) {
    if (e.pointerType !== 'pen') return;
    filter.penDown(e.timeStamp);
    if (b.disabled) return;
    pressed.current.set(e.pointerId, b.key);
    capturePointer(e.currentTarget as Element, e.pointerId);
  }

  function release(e: PointerEvent, b: B) {
    if (e.pointerType !== 'pen') return;
    filter.penUp(e.timeStamp);
    const key = pressed.current.get(e.pointerId);
    pressed.current.delete(e.pointerId);
    if (key !== b.key || e.type !== 'pointerup' || b.disabled || !inside(e, e.currentTarget as Element)) return;
    vomStift.current = { key: b.key, bis: e.timeStamp + KLICK_NACH_STIFT_MS };
    act(b);
  }

  function click(e: MouseEvent, b: B) {
    const s = vomStift.current;
    // Der Klick, den der Browser aus dem Tipp des Stifts macht (`detail` ab 1), kommt nach dem Abheben: Der Stift hat schon ausgelöst.
    // Ohne Zeiger (`detail` 0: Tastatur, `click()`) löst er immer aus.
    if (e.detail >= 1 && s?.key === b.key && e.timeStamp <= s.bis) {
      vomStift.current = null;
      return;
    }
    if (!b.disabled) act(b);
  }

  return (b: B) => ({
    onPointerDown: (e: PointerEvent) => press(e, b),
    onPointerUp: (e: PointerEvent) => release(e, b),
    onPointerCancel: (e: PointerEvent) => release(e, b),
    onClick: (e: MouseEvent) => click(e, b),
  });
}

/**
 * Ein Stifttipp neben einem Knopf der Leiste hat ihn eben ausgelöst (`click()`, `detail` 0). Safari macht aus dem Tipp danach noch einen
 * eigenen Klick und gibt ihn oft einem Knopf neben dem Tipp, diesem oder einem anderen: Der Tipp wirkte sonst zweimal. Darum erreicht
 * der nächste Klick mit Zeiger (`detail` ab 1) niemanden, bis ein neuer Zeiger aufsetzt, höchstens 1 s lang. Ein echter Klick setzt
 * immer zuerst als Zeiger auf, die Tastatur klickt mit `detail` 0. Gibt zurück, wie man das vorzeitig beendet.
 */
export function schluckeKlickNachStift(): () => void {
  const stop = () => {
    window.removeEventListener('click', schlucke, true);
    window.removeEventListener('pointerdown', stop, true);
    clearTimeout(timer);
  };
  const schlucke = (e: MouseEvent) => {
    if (e.detail < 1) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    stop();
  };
  const timer = setTimeout(stop, KLICK_NACH_STIFT_MS);
  window.addEventListener('click', schlucke, true);
  window.addEventListener('pointerdown', stop, true);
  return stop;
}

/** So lange zählt kein Tipp in einem Inhalt, der eben gewechselt hat. */
const RUHE_MS = 400;
/** So nah am ersten Tipp setzt ein Stift auf, der doppelt tippt. Weiter weg schreibt er. */
const DOPPELTIPP_RADIUS_PX = 24;

/** Nimmt ein Ereignis, das in `bereich` ankommt, aus dem Verkehr: Es hat keine Wirkung und erreicht niemanden mehr. */
function verwirf(e: Event, bereich: Element): void {
  if (!(e.target instanceof Node) || !bereich.contains(e.target)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}

/**
 * Was in `bereich` steht, hat eben gewechselt: Ein Tipp, der noch dem Alten galt, träfe etwas Fremdes, zum Beispiel das Kästchen eines
 * anderen Punkts. Darum erreicht ihn 400 ms lang kein Klick mit Zeiger (`detail` ab 1), auch nicht die Maustaste davor, die einem Feld den
 * Fokus gäbe. Ziehen geht weiter, ebenso die Tastatur und alles neben `bereich`. Das Signal, das zurückkommt, meldet das Ende.
 */
export function schluckeTipps(bereich: Element): AbortSignal {
  const ende = new AbortController();
  const klick = (e: MouseEvent) => {
    if (e.detail >= 1) verwirf(e, bereich);
  };
  window.addEventListener('mousedown', klick, { capture: true, signal: ende.signal });
  window.addEventListener('click', klick, { capture: true, signal: ende.signal });
  // Die Zeit läuft ab dem zweiten Bild: Auf dem ersten steht nach einem Link oft noch das Alte. Dauert der Wechsel länger, wartet auch der
  // Tipp so lange.
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => ende.abort(), RUHE_MS)));
  return ende.signal;
}

/**
 * Für einen Link, der den Inhalt wechselt (ein Thema der offenen Punkte, ein Tag), als `onClick`: Wer aus Versehen doppelt tippt, trifft
 * mit dem zweiten Tipp, was jetzt an derselben Stelle steht. Darum zählen danach kurz keine Tipps im Inhalt (`schluckeTipps`), nur daneben:
 * in der Leiste oben, am iPhone im Kopf und auf den Reitern. Ein Stift macht schon mit dem Aufsetzen einen Punkt auf die Seite: An
 * derselben Stelle zählt auch das so lange nicht. Weiter weg schreibt er sofort, damit nie ein Strich verloren geht.
 */
export function schluckeDoppeltipp(e: MouseEvent): void {
  // So öffnet der Link ein eigenes Fenster, und diese Seite bleibt, wie sie ist.
  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
  const inhalt = (e.currentTarget as Element).closest('.handy-inhalt, .inhalt');
  if (!inhalt) return;
  const aufsetzen = (zweiter: PointerEvent) => {
    const nah = Math.hypot(zweiter.clientX - e.clientX, zweiter.clientY - e.clientY) <= DOPPELTIPP_RADIUS_PX;
    if (zweiter.pointerType === 'pen' && nah) verwirf(zweiter, inhalt);
  };
  window.addEventListener('pointerdown', aufsetzen, { capture: true, signal: schluckeTipps(inhalt) });
}
