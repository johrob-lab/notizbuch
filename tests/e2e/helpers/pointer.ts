import type { Page } from '@playwright/test';

// Synthetische Zeigerereignisse für die Schreibfläche. Playwright kann keinen Stift und keine zwei Finger, darum
// werden `PointerEvent`s gebaut und auf der obersten Ebene der Fläche abgeschickt. Orte sind Seiteneinheiten, den
// Weg zu Bildschirmkoordinaten kennt die App (`window.__notizbuch.toClient`). Die Füllfeder misst das Tempo aus den
// Zeiten der Ereignisse: Darum bekommen die Wege des Stifts gleichmäßige Zeiten (`SLOW_SPEED`), nicht die des Browsers.

export type Kind = 'pen' | 'touch' | 'mouse';
/** Ein Punkt eines Wegs in Seiteneinheiten. Mit `pressure` meldet der Zeiger dort diesen Druck statt seines eigenen. */
export type PathPoint = [x: number, y: number, pressure?: number];
/** `hover` ist eine Bewegung ohne Berührung (`pointermove` ohne gedrückte Taste). */
type Phase = 'down' | 'move' | 'up' | 'hover' | 'cancel';
/** Druck und Neigung, die ein Zeiger mit jedem Ereignis meldet. */
type Feel = { pressure: number; tiltX: number; tiltY: number };
type Step = { kind: Kind; id: number; primary: boolean; phase: Phase; x: number; y: number; size: number; feel: Feel };

const LIVE = 'canvas[data-layer="live"]';
/** Die Schreibfläche selbst, die alle Zeigerereignisse annimmt (die Ebenen liegen in ihr). */
const SURFACE = '[data-testid="surface"]';
/** So groß ist die Auflagefläche eines Fingers im Test (ein Handballen ist größer als 120). */
const FINGER_SIZE = 1;
const PALM_SIZE = 150;
/** Ohne Angabe: halber Druck und keine Neigung. */
const PLAIN: Feel = { pressure: 0.5, tiltX: 0, tiltY: 0 };
/** Beim Schweben berührt der Stift nicht: kein Druck. Die Neigung meldet Safari dabei nicht. */
const HOVERING: Feel = { pressure: 0, tiltX: 0, tiltY: 0 };
/**
 * So schnell (Bildschirmpunkte je ms) zieht der Stift seine Wege, wenn nichts anderes gesagt ist: langsamer als 0,15, so ändert das
 * Tempo die Breite der Füllfeder nicht (ihre Spitzen sind dann kurz). Schickte der Test die Ereignisse mit den Zeiten des Browsers,
 * wäre jeder Strich fast unendlich schnell, und wie schnell genau, hinge davon ab, wie rasch der Browser sie abarbeitet.
 */
const SLOW_SPEED = 0.1;

/**
 * Spielt die Schritte in der Reihenfolge ab, alle in einem Aufruf: Zwischen zwei Ereignissen vergeht keine Wartezeit.
 * Alle Orte werden vorab in Bildschirmkoordinaten umgerechnet. Der Finger bewegt sich also über den Bildschirm,
 * auch wenn die Seite unter ihm wandert. Ein Weg des Stifts (mehr als ein Ereignis, ohne Schweben) bekommt Zeiten, als zöge
 * er ihn gleichmäßig mit `speed` Bildschirmpunkten je ms, und sein letztes Ereignis ist jetzt: Das Abheben hat also die Zeit
 * des Browsers, die Pause nach dem Stift für Finger gilt wie gewohnt. Alle anderen Ereignisse behalten die Zeit des Browsers.
 */
async function play(page: Page, steps: Step[], speed = SLOW_SPEED): Promise<void> {
  await page.evaluate(
    ({ steps: list, target, speed: v }) => {
      const surface = document.querySelector(target);
      if (!surface) throw new Error('Keine Schreibfläche gefunden.');
      const placed = list.map((s) => ({ s, at: window.__notizbuch.toClient(s.x, s.y) }));
      // Vom letzten Ereignis des Stifts rückwärts: jedes um seinen Abstand zum nächsten, geteilt durch das Tempo, früher.
      const drawn = placed.filter(({ s }) => s.kind === 'pen' && s.phase !== 'hover');
      const stamps = new Map<(typeof placed)[number], number>();
      if (drawn.length > 1) {
        let t = performance.now();
        for (let i = drawn.length - 1; i >= 0; i--) {
          stamps.set(drawn[i], t);
          if (i) t -= Math.hypot(drawn[i].at.x - drawn[i - 1].at.x, drawn[i].at.y - drawn[i - 1].at.y) / v;
        }
      }
      for (const item of placed) {
        const { s, at } = item;
        const touching = s.phase === 'down' || s.phase === 'move';
        const ev = new PointerEvent(s.phase === 'hover' ? 'pointermove' : `pointer${s.phase}`, {
          pointerId: s.id,
          pointerType: s.kind,
          isPrimary: s.primary,
          pressure: s.feel.pressure,
          tiltX: s.feel.tiltX,
          tiltY: s.feel.tiltY,
          width: s.size,
          height: s.size,
          clientX: at.x,
          clientY: at.y,
          button: s.phase === 'down' || s.phase === 'up' ? 0 : -1,
          buttons: touching ? 1 : 0,
          bubbles: true,
          cancelable: true,
          composed: true,
        });
        // Die Zeit lässt sich beim Bauen nicht angeben: Eine eigene Eigenschaft verdeckt die des Browsers.
        const stamp = stamps.get(item);
        if (stamp !== undefined) Object.defineProperty(ev, 'timeStamp', { value: stamp });
        surface.dispatchEvent(ev);
      }
    },
    { steps, target: LIVE, speed },
  );
}

/** Der Zeiger verlässt die Schreibfläche: `pointerleave` an der Fläche selbst (das Ereignis steigt nicht auf). */
async function leaveSurface(page: Page, kind: Kind, id: number, primary: boolean): Promise<void> {
  await page.evaluate(
    ({ kind: pointerType, id: pointerId, primary: isPrimary, target }) => {
      const surface = document.querySelector(target);
      if (!surface) throw new Error('Keine Schreibfläche gefunden.');
      surface.dispatchEvent(new PointerEvent('pointerleave', { pointerId, pointerType, isPrimary, bubbles: false, cancelable: false, composed: true }));
    },
    { kind, id, primary, target: SURFACE },
  );
}

type OnElementEvent = { type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel'; x: number; y: number };

/** Schickt Zeigerereignisse an ein Element außerhalb der Schreibfläche. Orte sind Bildschirmkoordinaten. */
async function sendOn(page: Page, selector: string, kind: Kind, id: number, size: number, feel: Feel, events: OnElementEvent[]): Promise<void> {
  await page.evaluate(
    ({ selector: sel, kind: pointerType, id: pointerId, size: contact, feel: { pressure, tiltX, tiltY }, events: list }) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`Nichts gefunden für ${sel}.`);
      for (const ev of list) {
        el.dispatchEvent(
          new PointerEvent(ev.type, {
            pointerId,
            pointerType,
            isPrimary: true,
            pressure,
            tiltX,
            tiltY,
            width: contact,
            height: contact,
            clientX: ev.x,
            clientY: ev.y,
            button: ev.type === 'pointermove' ? -1 : 0,
            buttons: ev.type === 'pointerdown' || ev.type === 'pointermove' ? 1 : 0,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
      }
    },
    { selector, kind, id, size, feel, events },
  );
}

/** Die Mitte eines Elements in Bildschirmkoordinaten. */
export function centerOf(page: Page, selector: string): Promise<{ x: number; y: number }> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`Nichts gefunden für ${sel}.`);
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, selector);
}

export type Pointer = {
  /**
   * Zeichnet einen Weg: aufsetzen am ersten Punkt, zu jedem weiteren bewegen, am letzten abheben. Ein Punkt kann seinen Druck
   * mitbringen. Mit `lift: false` bleibt der Zeiger am letzten Punkt liegen, `up` hebt ihn später ab.
   */
  stroke(points: PathPoint[], o?: { lift?: boolean }): Promise<void>;
  tap(x: number, y: number): Promise<void>;
  down(x: number, y: number): Promise<void>;
  move(x: number, y: number): Promise<void>;
  up(x: number, y: number): Promise<void>;
  /** Das System bricht die Berührung ab: `pointercancel` an der Fläche, statt des Abhebens. */
  cancel(x: number, y: number): Promise<void>;
  /**
   * Schwebt über der Seite, ohne sie zu berühren: `pointermove` ohne gedrückte Taste (`buttons` 0), ohne Druck und ohne
   * Neigung. So meldet Safari den Apple Pencil kurz über dem Bildschirm.
   */
  hover(x: number, y: number): Promise<void>;
  /** Verlässt die Schreibfläche (`pointerleave` an der Fläche). */
  leave(): Promise<void>;
  /** Tippt in die Mitte eines Elements außerhalb der Schreibfläche (zum Beispiel den Schnellwechsel). */
  tapOn(selector: string): Promise<void>;
  /**
   * Setzt in der Mitte eines Elements außerhalb der Schreibfläche auf, zieht um `dx` und `dy` Bildschirmpunkte und hebt ab
   * (mit `cancel` bricht das System die Berührung stattdessen ab).
   */
  dragOn(selector: string, dx: number, dy: number, o?: { cancel?: boolean }): Promise<void>;
  /** Einzelne Ereignisse an ein Element außerhalb der Schreibfläche, an Orten in Bildschirmkoordinaten. */
  downOn(selector: string, x: number, y: number): Promise<void>;
  moveOn(selector: string, x: number, y: number): Promise<void>;
  upOn(selector: string, x: number, y: number): Promise<void>;
  cancelOn(selector: string, x: number, y: number): Promise<void>;
};

const BASE_ID: Record<Kind, number> = { mouse: 1, pen: 11, touch: 21 };

/** Die Kennung (`pointerId`), unter der der Stift seine Ereignisse schickt: für Tests, die Ereignisse selbst bauen. */
export const penId = (n = 0): number => BASE_ID.pen + n;

function pointer(page: Page, kind: Kind, n: number, size = FINGER_SIZE, feel = PLAIN, speed = SLOW_SPEED): Pointer {
  const id = BASE_ID[kind] + n;
  const step = (phase: Phase, [x, y, pressure]: PathPoint): Step => ({
    kind,
    id,
    primary: n === 0,
    phase,
    x,
    y,
    size,
    feel: pressure === undefined ? feel : { ...feel, pressure },
  });
  const path = (points: PathPoint[], lift = true): Step[] => [
    step('down', points[0]),
    ...points.slice(1).map((p) => step('move', p)),
    ...(lift ? [step('up', points[points.length - 1])] : []),
  ];
  const on = (selector: string, events: OnElementEvent[]) => sendOn(page, selector, kind, id, size, feel, events);
  return {
    stroke: (points, o = {}) => play(page, path(points, o.lift ?? true), speed),
    tap: (x, y) => play(page, path([[x, y]]), speed),
    down: (x, y) => play(page, [step('down', [x, y])]),
    move: (x, y) => play(page, [step('move', [x, y])]),
    up: (x, y) => play(page, [step('up', [x, y])]),
    cancel: (x, y) => play(page, [step('cancel', [x, y])]),
    hover: (x, y) => play(page, [{ ...step('hover', [x, y]), feel: HOVERING }]),
    leave: () => leaveSurface(page, kind, id, n === 0),
    async tapOn(selector) {
      const c = await centerOf(page, selector);
      await on(selector, [
        { type: 'pointerdown', ...c },
        { type: 'pointerup', ...c },
      ]);
    },
    async dragOn(selector, dx, dy, o = {}) {
      const c = await centerOf(page, selector);
      const at = (f: number) => ({ x: c.x + dx * f, y: c.y + dy * f });
      await on(selector, [
        { type: 'pointerdown', ...c },
        ...(dx || dy ? [0.25, 0.5, 0.75, 1].map((f): OnElementEvent => ({ type: 'pointermove', ...at(f) })) : []),
        { type: o.cancel ? 'pointercancel' : 'pointerup', ...at(1) },
      ]);
    },
    downOn: (selector, x, y) => on(selector, [{ type: 'pointerdown', x, y }]),
    moveOn: (selector, x, y) => on(selector, [{ type: 'pointermove', x, y }]),
    upOn: (selector, x, y) => on(selector, [{ type: 'pointerup', x, y }]),
    cancelOn: (selector, x, y) => on(selector, [{ type: 'pointercancel', x, y }]),
  };
}

/**
 * Der Apple Pencil. Jedes Ereignis meldet `pressure` (ohne Angabe 0,5), `tiltX` und `tiltY` (ohne Angabe 0). Seine Wege zieht er
 * gleichmäßig mit `speed` Bildschirmpunkten je ms (ohne Angabe langsam, `SLOW_SPEED`).
 */
export const pen = (page: Page, o: { pressure?: number; tiltX?: number; tiltY?: number; speed?: number } = {}): Pointer =>
  pointer(page, 'pen', 0, FINGER_SIZE, { pressure: o.pressure ?? PLAIN.pressure, tiltX: o.tiltX ?? PLAIN.tiltX, tiltY: o.tiltY ?? PLAIN.tiltY }, o.speed);
/** Ein Finger. `n` unterscheidet mehrere Finger zugleich (0 ist der erste). */
export const touch = (page: Page, n = 0): Pointer => pointer(page, 'touch', n);
/** Die Maus. */
export const mouse = (page: Page): Pointer => pointer(page, 'mouse', 0);
/** Ein Handballen: eine Berührung mit sehr großer Auflagefläche (150, erlaubt sind für einen Finger bis 120). */
export const palm = (page: Page): Pointer => pointer(page, 'touch', 0, PALM_SIZE);

const finger = (n: number, phase: Phase, [x, y]: [number, number]): Step => ({
  kind: 'touch',
  id: BASE_ID.touch + n,
  primary: n === 0,
  phase,
  x,
  y,
  size: FINGER_SIZE,
  feel: PLAIN,
});

/** Zwei Finger setzen gleichzeitig auf und heben ohne Bewegung wieder ab, alles in einem Zug. */
export function twoFingerTap(page: Page, a: [number, number], b: [number, number]): Promise<void> {
  return play(page, [finger(0, 'down', a), finger(1, 'down', b), finger(0, 'up', a), finger(1, 'up', b)]);
}

/** Zwei Finger setzen auf `from` auf, ziehen in vier Schritten gleichzeitig nach `to` und heben ab. */
export function pinch(page: Page, from: [[number, number], [number, number]], to: [[number, number], [number, number]]): Promise<void> {
  const mid = (n: 0 | 1, f: number): [number, number] => [from[n][0] + (to[n][0] - from[n][0]) * f, from[n][1] + (to[n][1] - from[n][1]) * f];
  const moves = [0.25, 0.5, 0.75, 1].flatMap((f) => [finger(0, 'move', mid(0, f)), finger(1, 'move', mid(1, f))]);
  return play(page, [finger(0, 'down', from[0]), finger(1, 'down', from[1]), ...moves, finger(0, 'up', to[0]), finger(1, 'up', to[1])]);
}

/**
 * Ein Mausrad-Ereignis an einem Ort der Seite. Mit `ctrl` zoomt es, sonst blättert es. Rückgabe ist der Ort des
 * Ereignisses in Bildschirmkoordinaten, wie die App ihn sieht: Der Browser rundet ihn bei Mausereignissen auf ganze Punkte.
 */
export function wheel(page: Page, at: [number, number], o: { dx?: number; dy?: number; ctrl?: boolean }): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ({ at: [x, y], o: opts, target }) => {
      const surface = document.querySelector(target)!;
      const c = window.__notizbuch.toClient(x, y);
      const ev = new WheelEvent('wheel', { clientX: c.x, clientY: c.y, deltaX: opts.dx ?? 0, deltaY: opts.dy ?? 0, ctrlKey: !!opts.ctrl, bubbles: true, cancelable: true });
      surface.dispatchEvent(ev);
      return { x: ev.clientX, y: ev.clientY };
    },
    { at, o, target: LIVE },
  );
}

/** Wo die Seite auf dem Bildschirm liegt: Ort des Seitenursprungs und Maßstab (Bildschirmpunkte je Seiteneinheit). */
export function viewOf(page: Page): Promise<{ x: number; y: number; scale: number }> {
  return page.evaluate(() => {
    const a = window.__notizbuch.toClient(0, 0);
    const b = window.__notizbuch.toClient(1000, 0);
    return { x: a.x, y: a.y, scale: (b.x - a.x) / 1000 };
  });
}

/**
 * Wie viele Bildpunkte rund um einen Ort der Seite dunkel sind, auf der Grundebene (dort liegen fertige Striche).
 * Papier ist fast weiß, Tinte ist dunkel oder kräftig gefärbt. `radius` in Bildschirmpunkten.
 */
export function inkNear(page: Page, at: [number, number], radius = 6): Promise<number> {
  return page.evaluate(
    ({ at: [x, y], radius: r }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-layer="grund"]')!;
      const box = canvas.getBoundingClientRect();
      const c = window.__notizbuch.toClient(x, y);
      const k = canvas.width / box.width;
      const left = Math.max(0, Math.round((c.x - box.left - r) * k));
      const top = Math.max(0, Math.round((c.y - box.top - r) * k));
      const size = Math.max(1, Math.round(2 * r * k));
      const data = canvas.getContext('2d')!.getImageData(left, top, size, size).data;
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 128 && data[i] + data[i + 1] + data[i + 2] < 450) dark++;
      }
      return dark;
    },
    { at, radius },
  );
}

/**
 * Der Ort der Seite nahe `at`, der auf den Ebenen genau in die Mitte eines Bildpunkts fällt. Ein Punkt, der nur etwa einen
 * Bildpunkt groß ist, deckt dort diesen einen Bildpunkt fast ganz, sonst je nach Lage keinen zu mehr als der Hälfte.
 */
export const onPixelCentre = (page: Page, at: [number, number]): Promise<[number, number]> =>
  page.evaluate(([x, y]) => {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-layer="grund"]')!;
    const box = canvas.getBoundingClientRect();
    const k = canvas.width / box.width;
    const origin = window.__notizbuch.toClient(0, 0);
    const scale = window.__notizbuch.toClient(1, 0).x - origin.x;
    const c = window.__notizbuch.toClient(x, y);
    const centre = (v: number, edge: number) => edge + (Math.floor((v - edge) * k) + 0.5) / k;
    return [x + (centre(c.x, box.left) - c.x) / scale, y + (centre(c.y, box.top) - c.y) / scale] as [number, number];
  }, at);

/** Die Farbe der Grundebene an einem Ort der Seite als `[rot, grün, blau]` (0 bis 255), dort liegen Papier, Hintergrund und Striche. */
export function colorAt(page: Page, at: [number, number]): Promise<[number, number, number]> {
  return page.evaluate(
    ({ at: [x, y] }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-layer="grund"]')!;
      const box = canvas.getBoundingClientRect();
      const c = window.__notizbuch.toClient(x, y);
      const k = canvas.width / box.width;
      const [r, g, b] = canvas.getContext('2d')!.getImageData(Math.round((c.x - box.left) * k), Math.round((c.y - box.top) * k), 1, 1).data;
      return [r, g, b] as [number, number, number];
    },
    { at },
  );
}

/**
 * Wie weit oben in einem Ausschnitt des Bildschirms die Farbe `color` zum ersten Mal steht: die Oberkante der obersten Reihe mit so einem
 * Bildpunkt als Anteil der Höhe (0 ist ganz oben), `null` ohne. Anders als `inkNear` und `colorAt` sieht das auch, was als Karte über
 * der Seite steht. Jeder Kanal darf um 40 abweichen: Die Ränder der Schrift sind geglättet.
 */
export async function topOfColor(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
  color: [number, number, number],
): Promise<number | null> {
  const shot = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(
    async ({ shot: data, color: soll }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const { data: px } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < px.length; i += 4) {
        if (soll.every((wert, k) => Math.abs(px[i + k] - wert) <= 40)) return Math.floor(i / 4 / canvas.width) / canvas.height;
      }
      return null;
    },
    { shot, color },
  );
}
