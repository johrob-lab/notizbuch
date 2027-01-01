import { stepSperrenKey, parseSperrenKey, neuerSperrenKey, seitenMonate } from '../lib/sperren';
import { addDays, isValidDay, isoWeekKey, monthKey, todayVienna, weekDays, type Day } from '../lib/dates';

// Die Adresse (`window.location.hash`) bestimmt, welche Seite offen ist. Jede Seite hat genau eine gültige Adresse,
// und `leseAdresse` liest nur Adressen mit einem Schlüssel, den es gibt: Alles andere zeigt den heutigen Tag (`parseRoute`).

export type View = 'tag' | 'woche' | 'monat' | 'besprechung' | 'besprechungen' | 'todos' | 'einstellungen' | 'sperren' | 'handschrift' | 'jahr' | 'halbjahr';

/**
 * Eine Seite des Notizbuchs. Der Schlüssel ist je nach Ansicht der Tag (`2026-10-29`), die Woche (`2026-W44`),
 * der Monat (`2026-10`), beim Jahresplaner das Jahr (`2027`), bei der Jahresübersicht das Halbjahr (`2027-1` Jänner bis Juni, `2027-2` Juli bis Dezember) oder der Name der Besprechung ohne Seitennummer, bei den Sperren die Seite mit zwei Monaten einer Fachlinie, benannt nach dem ersten Monat (`IB-2027-03`), bei der Liste der offenen Punkte das Thema, das aufgehen soll (leer: keines). Die Einstellungen, die Liste der Besprechungen und das Alphabet-Blatt haben keinen Schlüssel.
 */
export type Route = { view: View; key: string; n?: number };

/**
 * Wohin ‹ und › der Leiste oben von einer Seite aus führen, wenn die Seite das selbst weiß: Die Seiten einer Besprechung
 * hängen davon ab, welche es gibt. `null` heißt, in diese Richtung gibt es keinen Schritt.
 */
export type Steps = { prev: Route | null; next: Route | null };

const WEEK = /^\d{4}-W\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const YEAR = /^\d{4}$/;
const HALF = /^\d{4}-[12]$/;
const COUNT = /^[1-9]\d*$/;
const PAGE_ADDRESS = /^#\/(tag|woche|monat|jahr|halbjahr)\/(.*)$/;
const SPERREN_ADDRESS = /^#\/sperren\/(.*)$/;
const MEETING_ADDRESS = /^#\/besprechung\/([^/]+)\/(.*)$/;
const TODOS_ADDRESS = /^#\/todos(?:\/([^/]+))?$/;

function isValidWeek(key: string): boolean {
  // Die Woche gibt es, wenn ihr Donnerstag in dieser Woche und diesem ISO-Jahr liegt: 2026-W53 ja, 2027-W53 nein.
  return WEEK.test(key) && isoWeekKey(weekDays(key)[3]) === key;
}

// Die Jahre, die eine Adresse haben kann. Darüber und darunter ist kein Kalender mehr, den jemand braucht, und so bleibt jeder
// Tag, den eine Seite zeigt oder in den sie hineinragt (die Woche über Neujahr, das Raster eines Monats), vierstellig.
const FIRST_YEAR = 1000;
const LAST_YEAR = 9998;

type PageViewName = 'tag' | 'woche' | 'monat' | 'jahr' | 'halbjahr';

function isValidKey(view: PageViewName, key: string): boolean {
  const year = Number(key.slice(0, 4));
  if (!(year >= FIRST_YEAR && year <= LAST_YEAR)) return false;
  if (view === 'tag') return isValidDay(key);
  if (view === 'jahr') return YEAR.test(key);
  if (view === 'halbjahr') return HALF.test(key);
  return view === 'woche' ? isValidWeek(key) : MONTH.test(key);
}

// Der Name einer Besprechung beginnt mit ihrem Tag und enthält nie einen Pfad: Er wird zum Dateinamen.
function isValidMeeting(base: string): boolean {
  return isValidDay(base.slice(0, 10)) && base[10] === ' ' && !/[\\/\u0000-\u001f\u007f]/.test(base);
}

/** Der Text aus einem Teil der Adresse, `null` bei kaputter Prozent-Kodierung: Dann ist sie keine Seite. */
function decoded(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

/** Die Seite zur Adresse, `null` ohne gültige Seite. */
export function leseAdresse(hash: string): Route | null {
  if (hash === '#/einstellungen') return { view: 'einstellungen', key: '' };
  if (hash === '#/besprechungen') return { view: 'besprechungen', key: '' };
  if (hash === '#/handschrift') return { view: 'handschrift', key: '' };

  const page = PAGE_ADDRESS.exec(hash);
  if (page) {
    const view = page[1] as PageViewName;
    return isValidKey(view, page[2]) ? { view, key: page[2] } : null;
  }

  const sperren = SPERREN_ADDRESS.exec(hash);
  if (sperren) {
    // Eine alte Adresse mit Quartalsschlüssel (`IB-2027-Q2`) öffnet die neue Seite (`IB-2027-03`).
    const key = neuerSperrenKey(sperren[1]);
    return key ? { view: 'sperren', key } : null;
  }

  const todos = TODOS_ADDRESS.exec(hash);
  if (todos) {
    const thema = decoded(todos[1] ?? '');
    return thema === null ? null : { view: 'todos', key: thema };
  }

  const meeting = MEETING_ADDRESS.exec(hash);
  if (meeting && COUNT.test(meeting[2]) && Number.isSafeInteger(Number(meeting[2]))) {
    const base = decoded(meeting[1]);
    if (base !== null && isValidMeeting(base)) return { view: 'besprechung', key: base, n: Number(meeting[2]) };
  }
  return null;
}

/** Die Seite zur Adresse. Fehlt die Adresse oder ist sie ungültig, gilt der heutige Tag in Wiener Zeit. */
export function parseRoute(hash: string): Route {
  return leseAdresse(hash) ?? { view: 'tag', key: todayVienna() };
}

export function routeHash(r: Route): string {
  if (r.view === 'einstellungen') return '#/einstellungen';
  if (r.view === 'besprechungen') return '#/besprechungen';
  if (r.view === 'handschrift') return '#/handschrift';
  if (r.view === 'todos') return r.key === '' ? '#/todos' : `#/todos/${encodeURIComponent(r.key)}`;
  if (r.view === 'besprechung') return `#/besprechung/${encodeURIComponent(r.key)}/${r.n ?? 1}`;
  return `#/${r.view}/${r.key}`;
}

function stepMonth(key: string, delta: number): string {
  const index = Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1 + delta;
  const year = Math.floor(index / 12);
  return `${String(year).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

function stepHalf(key: string, delta: number): string {
  const index = Number(key.slice(0, 4)) * 2 + Number(key.slice(5)) - 1 + delta;
  return `${String(Math.floor(index / 2)).padStart(4, '0')}-${(index % 2) + 1}`;
}

// Einen Tag, eine Woche, einen Monat, ein Jahr oder ein Halbjahr weiter. Am Rand des Kalenders (Jahr 1000 und 9998) und bei Besprechung, den
// beiden Listen, Alphabet-Blatt und Einstellungen bleibt die Seite, wo sie ist, statt einen Schlüssel zu erfinden, den es nicht gibt. Die Seiten einer
// Besprechung blättert die Seite selbst (siehe `Steps`): Welche Seiten es gibt, steht nicht in der Adresse.
function step(r: Route, delta: 1 | -1): Route {
  if (r.view === 'besprechung' || r.view === 'besprechungen' || r.view === 'todos' || r.view === 'einstellungen' || r.view === 'handschrift') return r;
  if (r.view === 'sperren') return { view: 'sperren', key: stepSperrenKey(r.key, delta) };
  let key: string;
  if (r.view === 'tag') key = addDays(r.key, delta);
  else if (r.view === 'woche') key = isoWeekKey(addDays(weekDays(r.key)[0], 7 * delta));
  else if (r.view === 'jahr') key = String(Number(r.key) + delta);
  else if (r.view === 'halbjahr') key = stepHalf(r.key, delta);
  else key = stepMonth(r.key, delta);
  return isValidKey(r.view, key) ? { view: r.view, key } : r;
}

export function prevRoute(r: Route): Route {
  return step(r, -1);
}

export function nextRoute(r: Route): Route {
  return step(r, 1);
}

/**
 * Der Tag, den die Seite zeigt, wenn man die Ansicht wechselt: bei einer Woche oder einem Monat mit heute der heutige
 * Tag, sonst der Montag bzw. der Erste. Ebenso bei Jahr und Halbjahr: heute, wenn es darin liegt, sonst der 1. Jänner bzw.
 * 1. Juli. Eine Besprechung zeigt den Tag aus ihrem Namen, die beiden Listen, die Einstellungen und das Alphabet-Blatt heute.
 */
export function shownDay(r: Route, today: Day = todayVienna()): Day {
  if (r.view === 'tag') return r.key;
  if (r.view === 'woche') {
    const days = weekDays(r.key);
    return days.includes(today) ? today : days[0];
  }
  if (r.view === 'monat') return monthKey(today) === r.key ? today : `${r.key}-01`;
  if (r.view === 'jahr') return today.startsWith(`${r.key}-`) ? today : `${r.key}-01-01`;
  if (r.view === 'halbjahr') {
    const year = r.key.slice(0, 4);
    const second = r.key.endsWith('-2');
    const inside = today.startsWith(`${year}-`) && Number(today.slice(5, 7)) > 6 === second;
    return inside ? today : `${year}-${second ? '07' : '01'}-01`;
  }
  if (r.view === 'sperren') {
    const s = parseSperrenKey(r.key);
    if (!s) return today;
    const months = seitenMonate(s);
    return months.includes(monthKey(today)) ? today : `${months[0]}-01`;
  }
  const day = r.key.slice(0, 10);
  return r.view === 'besprechung' && isValidDay(day) ? day : today;
}

/**
 * Der Monat, zu dem die Monatsreiter gehören (Jahr und hervorgehobener Monat), als `YYYY-MM`: der Monat von `shownDay`. Eine
 * Woche gehört wie in ISO 8601 zu Jahr und Monat ihres Donnerstags. Die KW 01, deren Montag noch im alten Jahr liegt, zeigt
 * also das neue Jahr, auch wenn heute in ihr liegt.
 */
export function shownMonth(r: Route, today: Day = todayVienna()): string {
  return monthKey(r.view === 'woche' ? weekDays(r.key)[3] : shownDay(r, today));
}

/** Dieselbe Zeit in einer anderen Ansicht: der Tag, die Woche oder der Monat, in dem `shownDay` liegt. */
export function viewRoute(r: Route, view: 'tag' | 'woche' | 'monat', today: Day = todayVienna()): Route {
  const day = shownDay(r, today);
  if (view === 'tag') return { view, key: day };
  return { view, key: view === 'woche' ? isoWeekKey(day) : monthKey(day) };
}

/** Der Jahresplaner zu einer Seite: das Jahr, zu dem auch ihre Monatsreiter gehören. */
export function jahrRoute(r: Route, today: Day = todayVienna()): Route {
  return { view: 'jahr', key: shownMonth(r, today).slice(0, 4) };
}

/** Die Beschriftung von ‹ und › je Ansicht. */
export const STEP_LABELS: Record<Route['view'], [string, string]> = {
  tag: ['Voriger Tag', 'Nächster Tag'],
  woche: ['Vorige Woche', 'Nächste Woche'],
  monat: ['Voriger Monat', 'Nächster Monat'],
  besprechung: ['Vorige Seite', 'Nächste Seite'],
  besprechungen: ['Vorige Seite', 'Nächste Seite'],
  todos: ['Vorige Seite', 'Nächste Seite'],
  sperren: ['Vorige zwei Monate', 'Nächste zwei Monate'],
  einstellungen: ['Vorige Seite', 'Nächste Seite'],
  handschrift: ['Vorige Seite', 'Nächste Seite'],
  jahr: ['Voriges Jahr', 'Nächstes Jahr'],
  halbjahr: ['Voriges Halbjahr', 'Nächstes Halbjahr'],
};

/**
 * Wohin ‹ und › führen: Eine Seite, die ihre Schritte selbst bestimmt (`steps`), gibt sie vor, `null` ergibt die Seite selbst
 * (ein Schritt, den es nicht gibt). Sonst geht es einen Tag, eine Woche oder einen Monat weiter.
 */
export function stepTargets(route: Route, steps?: Steps): { back: Route; forward: Route } {
  return {
    back: steps ? (steps.prev ?? route) : prevRoute(route),
    forward: steps ? (steps.next ?? route) : nextRoute(route),
  };
}
