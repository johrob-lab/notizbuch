import { isValidDay, weekDays } from '../lib/dates';
import { istTabelle } from '../lib/meetings';
import { strichSchluessel } from '../lesen/schluessel';
import { outlineDOf } from './outline';
import { BLEISTIFT_OPACITY, PENS, TEXTMARKER_OPACITY, isShape, istSchrift, markerZuerst, type PenKind } from './pens';
import { repairOldLine } from './repair';
import { fmtCoord, fmtNum, parsePathD, pathD, toHundredths } from './stroke';
import {
  INK,
  hexOf,
  strokeColorOf,
  PAGE_H,
  PAGE_W,
  type Bestaetigung,
  type FieldBox,
  type StrokeColor,
  type Page,
  type PageKind,
  type Pt,
  type Stroke,
} from './types';

// Eine Seite ist eine SVG-Datei: Kopfdaten als data-Attribute am <svg>, eine Hintergrundgruppe für Papier, Rahmen
// und Feldnamen (beim Lesen ignoriert) und je Feld eine Gruppe mit den Strichen, die dort liegen. Ein Strich ist
// ein <path>. Schreiben ist reine Textarbeit und braucht keinen DOM. Nur Lesen und Zusammenführen brauchen
// den DOMParser.

/**
 * Höchste Formatversion, die diese App liest. 1: nur Kugelschreiber, 2: dazu Fineliner, Füllfeder und Bleistift,
 * 3: Tabellenseite der Arbeitsvorbereitung (ältere Apps würden sie falsch lesen und überschreiben),
 * 4: Textmarker (ältere Apps würden ihn als Tinte lesen, und die Markierung läge dann über der Schrift).
 */
export const FORMAT_VERSION = 4;

/** Die Seite hat eine höhere Versionsnummer, als diese App kennt. */
export class PageTooNewError extends Error {
  readonly version: number;
  constructor(version: number) {
    super('Diese Seite stammt aus einer neueren Version der App.');
    this.name = 'PageTooNewError';
    this.version = version;
  }
}

/** Die Körnung des Bleistifts, einmal je Datei in <defs>: Rauschen als Maske, die das Grau stellenweise wegnimmt. */
const PENCIL_FILTER =
  '<filter id="bleistift"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="1" seed="7" result="korn"/><feColorMatrix in="korn" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -2.4 1.9" result="maske"/><feComposite in="SourceGraphic" in2="maske" operator="in"/></filter>';

const SVG_NS = 'http://www.w3.org/2000/svg';
const PAGE_KINDS: readonly string[] = ['tag', 'woche', 'monat', 'besprechung', 'sperren', 'handschrift'];
/** Gruppe für Striche, die in keinem Feld liegen. */
export const FREI = 'frei';
/** Kopfangaben der Datei. Als Meta-Schlüssel gäben sie doppelte Attribute und machten die Datei unlesbar. */
const HEADER_KEYS = new Set(['notizbuch', 'seite', 'schluessel']);
const META_KEY = /^[a-z][a-z0-9]*$/;
/** Grenzen für bestätigte Wörter beim Lesen: Was darüber liegt, stammt nicht von dieser App und fällt weg. */
const WORT_MAX = 100;
const ZEILE_MAX = 500;

type Attr = [name: string, value: string];

// ---------- Text für XML ----------

// Zeichen, die XML 1.0 nirgends erlaubt: Steuerzeichen außer Tab, Zeilenumbruch und Wagenrücklauf, einzelne
// Surrogate sowie U+FFFE und U+FFFF. Ein einziges davon macht die ganze Datei für den Browser unlesbar.
const INVALID_XML_CHARS = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;
const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\n': '&#10;',
  '\r': '&#13;',
  '\t': '&#9;',
};

function stripInvalid(text: string): string {
  return text.replace(INVALID_XML_CHARS, '');
}

/** Wert eines Attributs. Zeilenumbruch und Tab werden Zeichenverweise, sonst machen Parser Leerzeichen daraus. */
export function escAttr(value: string): string {
  return stripInvalid(String(value)).replace(/[&<>"\n\r\t]/g, (c) => ESCAPES[c]);
}

export function escText(text: string): string {
  return stripInvalid(text).replace(/[&<>]/g, (c) => ESCAPES[c]);
}

function attrs(list: Attr[]): string {
  return list.map(([name, value]) => ` ${name}="${escAttr(value)}"`).join('');
}

// ---------- Schreiben ----------

/**
 * Breite eines Punkts in `data-linie`: auf zwei Nachkommastellen gerundet, ohne Nullen am Ende und nie als `-0`. Eine
 * Nachkommastelle gäbe bei dünnen Linien sichtbare Stufen. Was keine endliche Zahl ist, wird `0` wie bei `fmtNum`.
 */
function fmtWidth(n: number): string {
  return String(toHundredths(n));
}

/** Die mittlere Breite der Punkte: die Breite `w` eines Strichs von Füllfeder oder Bleistift. */
function meanWidth(pts: readonly Pt[]): number {
  return pts.reduce((sum, p) => sum + p.w, 0) / pts.length;
}

/**
 * Der Strich so, wie die Datei ihn festhält: neue Punkte mit x und y auf zwei Nachkommastellen, bei Füllfeder und Bleistift auch
 * die Breite je Punkt, und `w` so, wie `parsePage` es aus der Datei rechnet: bei Füllfeder und Bleistift das Mittel der Breiten je
 * Punkt, bei Kugelschreiber und Fineliner mit einer Nachkommastelle wie `stroke-width`. Sonst bleibt alles gleich. Kugelschreiber und
 * Fineliner behalten die Breite je Punkt, ihre Datei hat eine Breite für den ganzen Strich. Jede Zahl ist genau die, die `parsePage`
 * aus der Datei liest (`fmtCoord` und `fmtWidth` schreiben `toHundredths`). In dieser Form nimmt die Fläche einen fertigen Strich auf
 * (nach dem Abheben und die Stücke beim Teil-Radieren): Was dann zu sehen ist, ist genau das, was nach dem Speichern und Neuladen zu
 * sehen ist.
 */
export function storedForm(s: Stroke): Stroke {
  if (isShape(s.tool)) {
    const pts = s.pts.map((p) => ({ x: toHundredths(p.x), y: toHundredths(p.y), w: toHundredths(p.w) }));
    return { ...s, w: pts.length ? meanWidth(pts) : s.w, pts };
  }
  return { ...s, w: Number(fmtNum(s.w)), pts: s.pts.map((p) => ({ x: toHundredths(p.x), y: toHundredths(p.y), w: p.w })) };
}

/**
 * Ein <path> je Strich. Orte (x und y in `data-linie`, alle Zahlen in `d`) und die Breiten in `data-linie` mit höchstens zwei
 * Nachkommastellen, Nennbreite (`data-breite`), Zeit (`data-t`) und `stroke-width` mit höchstens einer.
 */
export function strokeMarkup(s: Stroke): string {
  if (isShape(s.tool)) {
    const list: Attr[] = [
      ['data-id', s.id],
      ['data-werkzeug', s.tool],
      ['data-farbe', s.color],
      ['data-breite', fmtNum(s.widthMm)],
      ['data-t', fmtNum(s.t)],
      ['data-linie', s.pts.map((p) => `${fmtCoord(p.x)} ${fmtCoord(p.y)} ${fmtWidth(p.w)}`).join(' ')],
      ['d', outlineDOf(s)],
      ['fill', hexOf(s.color)],
    ];
    if (s.tool === 'bleistift') list.push(['fill-opacity', String(BLEISTIFT_OPACITY)], ['filter', 'url(#bleistift)']);
    return `<path${attrs(list)}/>`;
  }
  const list: Attr[] = [
    ['data-id', s.id],
    ['data-werkzeug', s.tool],
    ['data-farbe', s.color],
    ['data-breite', fmtNum(s.widthMm)],
    ['data-t', fmtNum(s.t)],
    ['d', pathD(s.pts)],
    ['fill', 'none'],
    ['stroke', hexOf(s.color)],
    ['stroke-width', fmtNum(s.w)],
    ['stroke-linecap', 'round'],
    ['stroke-linejoin', 'round'],
  ];
  if (s.tool === 'textmarker') list.push(['stroke-opacity', String(TEXTMARKER_OPACITY)], ['style', 'mix-blend-mode:multiply']);
  return `<path${attrs(list)}/>`;
}

/** Index des ersten Feldes, das die Mitte des Rahmens um die Punkte enthält (Ränder zählen mit), sonst -1. */
export function fieldIndex(fields: readonly Pick<FieldBox, 'id' | 'rect'>[], pts: readonly Pt[]): number {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return fields.findIndex(({ rect: [x, y, w, h] }) => cx >= x && cx <= x + w && cy >= y && cy <= y + h);
}

/**
 * Datum der Gruppe „frei“: bei einem Tag der Schlüssel, bei einer Besprechung ihr Datum, bei einer Woche der Montag,
 * bei einem Monat der Erste. Lässt sich aus der Seite kein Datum ableiten, ist es leer. Das Speichern bricht deshalb
 * nie ab (`weekDays` wirft bei einem kaputten Schlüssel).
 */
function pageDate(p: Page): string {
  let day = '';
  if (p.kind === 'tag') day = p.key;
  else if (p.kind === 'besprechung') day = p.meta.datum ?? '';
  else if (p.kind === 'monat') day = `${p.key}-01`;
  else if (/^\d{4}-W\d{2}$/.test(p.key)) day = weekDays(p.key)[0];
  return isValidDay(day) ? day : '';
}

/** Eine Feldgruppe, wie sie in der Datei steht: `paths` sind fertige <path>-Texte. */
type OutGroup = { feld: string; datum: string; paths: string[]; tools?: PenKind[] };

/** Nur die Bestätigungen, deren Striche alle in `ids` sind. Eine Bestätigung ohne ihr Wort auf der Seite hätte keinen Sinn mehr. */
function mitStrichen(liste: readonly Bestaetigung[], ids: ReadonlySet<string>): Bestaetigung[] {
  return liste.filter((b) => b.striche.every((id) => ids.has(id)));
}

function writeSvg(
  head: Pick<Page, 'kind' | 'key' | 'meta'>,
  background: string,
  groups: OutGroup[],
  tools: ReadonlySet<PenKind>,
  bestaetigt: readonly Bestaetigung[],
): string {
  const root: Attr[] = [
    ['xmlns', SVG_NS],
    ['viewBox', `0 0 ${PAGE_W} ${PAGE_H}`],
    ['width', String(PAGE_W)],
    ['height', String(PAGE_H)],
    ['data-notizbuch', tools.has('textmarker') ? '4' : istTabelle(head.meta) ? '3' : [...tools].some((t) => t !== 'kugel') ? '2' : '1'],
    ['data-seite', head.kind],
    ['data-schluessel', head.key],
  ];
  for (const [key, value] of Object.entries(head.meta)) {
    if (META_KEY.test(key) && !HEADER_KEYS.has(key)) root.push([`data-${key}`, value]);
  }
  const lines = [`<svg${attrs(root)}>`];
  if (tools.has('bleistift')) lines.push(`  <defs>${PENCIL_FILTER}</defs>`);
  lines.push(`  <g data-hintergrund="1">${background}</g>`);
  // Direkt unter <svg>: Dort liest das Render-Skript im Vault den Block (nur mit data-lesungen="1") und gibt die Wörter je Feld aus.
  if (bestaetigt.length) lines.push(`  <metadata data-lesungen="1">${escText(JSON.stringify(bestaetigt))}</metadata>`);
  for (const g of groups) {
    if (!g.paths.length) continue;
    const open: Attr[] = [['data-feld', g.feld]];
    if (g.datum) open.push(['data-datum', g.datum]);
    lines.push(`  <g${attrs(open)}>`, ...g.paths.map((path) => `    ${path}`), '  </g>');
  }
  lines.push('</svg>', '');
  return lines.join('\n');
}

/**
 * Schreibt eine Seite als SVG-Text. `background` ist fertiges SVG für die Hintergrundgruppe (Papier, Rahmen,
 * Feldnamen), nur unzulässige XML-Zeichen werden daraus entfernt. Ein Strich kommt in das erste Feld, das die Mitte seines Rahmens enthält, sonst in die Gruppe „frei“.
 * Die Gruppen stehen in der Reihenfolge der Felder, „frei“ zuletzt, und nur wenn sie Striche enthalten. Striche ohne
 * Punkte werden nicht geschrieben. Meta-Daten werden zu `data-<schlüssel>` am <svg>, Schlüssel außerhalb von
 * `[a-z][a-z0-9]*` fallen weg. Bestätigte Wörter (`bestaetigt`) kommen als `<metadata data-lesungen="1">` mit JSON-Text hinter
 * die Hintergrundgruppe, aber nur die, deren Striche alle geschrieben werden, und nur wenn es welche gibt: Eine Seite ohne
 * Bestätigungen bleibt Byte für Byte wie vor dieser Erweiterung, die Formatversion bleibt dieselbe.
 */
export function serializePage(p: Page, fields: FieldBox[], background: string): string {
  const groups: OutGroup[] = fields.map((f) => ({ feld: f.id, datum: f.datum, paths: [] }));
  const frei: OutGroup = { feld: FREI, datum: pageDate(p), paths: [] };
  const tools = new Set<PenKind>();
  const ids = new Set<string>();
  for (const s of markerZuerst(p.strokes)) {
    if (!s.pts.length) continue;
    tools.add(s.tool);
    ids.add(s.id);
    const i = fieldIndex(fields, s.pts);
    (i < 0 ? frei : groups[i]).paths.push(strokeMarkup(s));
  }
  return writeSvg(p, stripInvalid(background), [...groups, frei], tools, mitStrichen(p.bestaetigt ?? [], ids));
}

/**
 * Die `id`s der Felder, in denen Schrift liegt, nach derselben Regel wie `serializePage`: Ein Strich gehört zum ersten Feld, das
 * die Mitte seines Rahmens enthält. Striche ohne Punkte, Striche außerhalb aller Felder und Textmarker zählen nicht: Eine Markierung
 * allein ist kein Eintrag.
 */
export function belegteFelder(strokes: readonly Stroke[], fields: readonly FieldBox[]): Set<string> {
  const belegt = new Set<string>();
  for (const s of strokes) {
    if (!s.pts.length || !istSchrift(s)) continue;
    const i = fieldIndex(fields, s.pts);
    if (i >= 0) belegt.add(fields[i].id);
  }
  return belegt;
}

// ---------- Lesen ----------

/** Ein gelesener Strich mit seinem <path>, aus dem das Zusammenführen den Text noch einmal schreibt. */
type Item = { stroke: Stroke; el: Element };
type Group = { feld: string; datum: string; items: Item[] };
type Doc = {
  head: Pick<Page, 'kind' | 'key' | 'meta'>;
  background: Element | null;
  groups: Group[];
  /** Die gültigen bestätigten Wörter, deren Striche alle in der Datei stehen. */
  bestaetigt: Bestaetigung[];
};

/** Zahl aus einem Attribut, `null` wenn das Attribut fehlt, leer ist oder keine endliche Zahl enthält. */
function toNumber(value: string | null): number | null {
  if (value === null || value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Die Mittellinie aus `data-linie` (x y w je Punkt), oder `null`, wenn sie fehlt, unvollständig oder unbrauchbar ist. */
function readLine(value: string | null): Pt[] | null {
  const parts = (value ?? '').trim().split(/\s+/);
  if (parts.length < 3 || parts.length % 3 !== 0) return null;
  const nums = parts.map(Number);
  if (!nums.every(Number.isFinite)) return null;
  const pts: Pt[] = [];
  for (let i = 0; i < nums.length; i += 3) {
    if (nums[i + 2] < 0) return null;
    pts.push({ x: nums[i], y: nums[i + 1], w: nums[i + 2] });
  }
  return pts;
}

/**
 * Der Strich zu einem <path>, oder `null`, wenn ein Attribut fehlt oder nicht stimmt. Ein alter, gezoomt geschriebener Strich von
 * Füllfeder oder Bleistift wird dabei repariert (`repairOldLine`).
 */
function readStroke(el: Element): Stroke | null {
  const id = el.getAttribute('data-id');
  const t = toNumber(el.getAttribute('data-t'));
  const widthMm = toNumber(el.getAttribute('data-breite'));
  const tool = el.getAttribute('data-werkzeug') ?? 'kugel';
  if (!(PENS as readonly string[]).includes(tool)) return null;
  const pen = tool as PenKind;
  const farbe0 = el.getAttribute('data-farbe') ?? '';
  // Eine Farbe, die nicht zum Stift passt, wird die Grundfarbe des Stifts: gelb beim Textmarker, grau beim Bleistift, sonst schwarz.
  const color0: StrokeColor = strokeColorOf(pen, farbe0) ?? (pen === 'textmarker' ? 'gelb' : pen === 'bleistift' ? 'grau' : 'schwarz');
  if (isShape(pen)) {
    if (!id || t === null || widthMm === null) return null;
    const line = readLine(el.getAttribute('data-linie'));
    if (!line) return null;
    const pts = repairOldLine(line);
    return { id, tool: pen, color: color0, widthMm, t, w: meanWidth(pts), pts };
  }
  const w = toNumber(el.getAttribute('stroke-width'));
  const points = parsePathD(el.getAttribute('d') ?? '');
  if (!id || t === null || widthMm === null || w === null || !points.length) return null;
  return { id, tool: pen, color: color0, widthMm, t, w, pts: points.map((p) => ({ x: p.x, y: p.y, w })) };
}

/** Eine Bestätigung aus dem JSON, oder `null`, wenn Form oder Länge nicht stimmen. */
function readBestaetigung(value: unknown): Bestaetigung | null {
  if (typeof value !== 'object' || value === null) return null;
  const { wort, zeile, striche } = value as Record<string, unknown>;
  if (typeof wort !== 'string' || wort.length < 1 || wort.length > WORT_MAX) return null;
  if (typeof zeile !== 'string' || zeile.length > ZEILE_MAX) return null;
  if (!Array.isArray(striche) || striche.length === 0 || !striche.every((id) => typeof id === 'string')) return null;
  return { wort, zeile, striche: striche as string[] };
}

/**
 * Die bestätigten Wörter aus dem ersten `<metadata data-lesungen="1">` unter `<svg>`. Kaputtes JSON und ungültige Einträge
 * fallen still weg: Eine Seite darf an so einem Block nie unlesbar werden.
 */
function readBestaetigt(root: Element): Bestaetigung[] {
  const block = Array.from(root.children).find((el) => el.localName === 'metadata' && el.getAttribute('data-lesungen') === '1');
  if (!block) return [];
  let json: unknown;
  try {
    json = JSON.parse(block.textContent ?? '');
  } catch {
    return [];
  }
  if (!Array.isArray(json)) return [];
  return json.flatMap((value) => {
    const b = readBestaetigung(value);
    return b ? [b] : [];
  });
}

function readDoc(svg: string): Doc {
  // Ein Byte-Order-Mark am Anfang (Windows-Editoren speichern „UTF-8 mit BOM“) ist für den Browser ein XML-Fehler.
  const text = svg.charCodeAt(0) === 0xfeff ? svg.slice(1) : svg;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  } catch (cause) {
    throw new Error('Die Datei ist kein gültiges SVG.', { cause });
  }
  // Browser melden einen Fehler nicht als Ausnahme, sondern legen ein <parsererror> in das Dokument.
  if (doc.getElementsByTagName('parsererror').length > 0) throw new Error('Die Datei ist kein gültiges SVG.');
  const root = doc.documentElement;
  const versionText = root?.localName === 'svg' ? (root.getAttribute('data-notizbuch') ?? '') : '';
  if (!/^[1-9]\d*$/.test(versionText)) throw new Error('Die Datei ist keine Seite des Notizbuchs.');
  if (Number(versionText) > FORMAT_VERSION) throw new PageTooNewError(Number(versionText));
  const kind = root.getAttribute('data-seite') ?? '';
  if (!PAGE_KINDS.includes(kind)) throw new Error(`Unbekannter Seitentyp „${kind}“.`);

  const meta: Record<string, string> = {};
  for (const a of Array.from(root.attributes)) {
    const key = a.name.slice(5);
    if (a.name.startsWith('data-') && !HEADER_KEYS.has(key)) meta[key] = a.value;
  }

  let background: Element | null = null;
  const groups: Group[] = [];
  for (const g of Array.from(root.children)) {
    if (g.localName !== 'g') continue;
    if (g.hasAttribute('data-hintergrund')) {
      background ??= g;
      continue;
    }
    const items: Item[] = [];
    for (const el of Array.from(g.children)) {
      const stroke = el.localName === 'path' ? readStroke(el) : null;
      if (stroke) items.push({ stroke, el });
    }
    groups.push({ feld: g.getAttribute('data-feld') ?? FREI, datum: g.getAttribute('data-datum') ?? '', items });
  }
  const pageKey = root.getAttribute('data-schluessel') ?? '';
  const ids = new Set(groups.flatMap((g) => g.items.map((item) => item.stroke.id)));
  return { head: { kind: kind as PageKind, key: pageKey, meta }, background, groups, bestaetigt: mitStrichen(readBestaetigt(root), ids) };
}

/**
 * Liest eine Seite. Der Hintergrund wird ignoriert. Ein Strich mit fehlenden oder falschen Angaben wird übersprungen,
 * eine unbekannte Farbe wird schwarz. Jeder Punkt eines Kugelschreiber- oder Fineliner-Strichs hat als Breite die Breite des
 * Strichs. Alte, gezoomt geschriebene Striche von Füllfeder und Bleistift kommen repariert zurück (`repairOldLine`), die nächste
 * Speicherung legt sie so ab. Wirft einen Fehler, wenn die Datei kein SVG ist, keine Seite des Notizbuchs oder von einem unbekannten
 * Seitentyp. Fehlt der Schlüssel, ist er leer.
 * Bestätigte Wörter kommen als `bestaetigt` zurück, nur gültige mit allen Strichen auf der Seite. Ohne solche fehlt das Feld.
 */
export function parsePage(svg: string): Page {
  const { head, groups, bestaetigt } = readDoc(svg);
  const page: Page = { ...head, strokes: groups.flatMap((g) => g.items.map((item) => item.stroke)) };
  if (bestaetigt.length) page.bestaetigt = bestaetigt;
  return page;
}

// ---------- Zusammenführen ----------

/** Der Text zu einem Knoten, so wie ihn das Schreiben auch macht: Anführungszeichen, leere Elemente als `<x/>`. */
function markup(node: Node): string {
  switch (node.nodeType) {
    case 1: {
      const el = node as Element;
      const open = el.tagName + attrs(Array.from(el.attributes, (a): Attr => [a.name, a.value]));
      const inner = Array.from(el.childNodes, (child) => markup(child)).join('');
      return inner ? `<${open}>${inner}</${el.tagName}>` : `<${open}/>`;
    }
    case 3: // Text
    case 4: // CDATA
      return escText(node.nodeValue ?? '');
    case 8: // Kommentar
      return `<!--${node.nodeValue ?? ''}-->`;
    default:
      return '';
  }
}

/** Der <path> eines Strichs mit genau seinen Attributen, so bleibt er beim Zusammenführen unverändert. */
function pathMarkup(el: Element): string {
  return `<path${attrs(Array.from(el.attributes, (a): Attr => [a.name, a.value]))}/>`;
}

/** Die `id`s aller Striche einer Seite. */
function strokeIds(doc: Doc): Set<string> {
  return new Set(doc.groups.flatMap((g) => g.items.map((item) => item.stroke.id)));
}

/**
 * Die bestätigten Wörter aus drei Fassungen, Schlüssel ist `strichSchluessel(striche)`. Mit `base`: Eine Bestätigung, die in
 * `base` stand und in `ours` oder `theirs` fehlt, wurde dort herausgenommen und bleibt weg. Jede, die `base` nicht hatte, bleibt.
 * Bei gleichem Schlüssel gilt `ours`. Ohne `base` (`null`) werden beide vereinigt. Die Striche prüft der Aufrufer am Ergebnis.
 */
function mergeBestaetigt(ours: readonly Bestaetigung[], theirs: readonly Bestaetigung[], base: readonly Bestaetigung[] | null): Bestaetigung[] {
  const key = (b: Bestaetigung) => strichSchluessel(b.striche);
  const inOurs = new Set(ours.map(key));
  const inTheirs = new Set(theirs.map(key));
  const inBase = new Set((base ?? []).map(key));
  const merged = new Map<string, Bestaetigung>();
  for (const b of ours) if (!inBase.has(key(b)) || inTheirs.has(key(b))) merged.set(key(b), b);
  for (const b of theirs) if (!merged.has(key(b)) && (!inBase.has(key(b)) || inOurs.has(key(b)))) merged.set(key(b), b);
  return [...merged.values()];
}

/** Die Ausgangsfassung. `null`, wenn sie sich nicht lesen lässt: Dann gibt es keine Grundlage, und es gilt die Vereinigung. */
function readBase(svg: string): Doc | null {
  try {
    return readDoc(svg);
  } catch {
    return null;
  }
}

/**
 * Die Kopfdaten aus drei Fassungen, Schlüssel für Schlüssel: Hat `ours` die Angabe gegenüber `base` geändert, gilt sie,
 * sonst die von `theirs`. Haben beide dieselbe Angabe verschieden geändert, gewinnt `ours`. Eine Angabe, die `base` nicht
 * hat, zählt dort als leer: Eine Seite aus der Zeit vor den Kopfdaten bekommt sie beim Lesen leer ergänzt, und das ist
 * keine Änderung. Die Reihenfolge ist die von `ours`, Angaben, die nur `theirs` hat, folgen.
 */
function mergeMeta(ours: Record<string, string>, theirs: Record<string, string>, base: Record<string, string>): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const key of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    const mine: string | undefined = ours[key];
    const changedHere = (mine ?? '') !== (base[key] ?? '');
    const value = changedHere ? mine : (theirs[key] ?? mine);
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

/**
 * Die Kopfdaten ohne gemeinsamen Ausgangspunkt, Schlüssel für Schlüssel: Was `theirs` angibt (nicht leer), gilt, `ours`
 * füllt nur, was `theirs` nicht hat oder leer lässt. Ohne Ausgangspunkt hat dieses Gerät die Datei nie gesehen, ihre
 * Geschichte steht in `theirs`: Am PC wurde zum Beispiel das Projekt gewählt, während das iPad ohne Netz dieselbe Seite
 * neu und mit leerem Projekt anlegte. Die Reihenfolge ist die von `ours`, Angaben, die nur `theirs` hat, folgen.
 */
function preferTheirs(ours: Record<string, string>, theirs: Record<string, string>): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const key of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    const value = theirs[key] ? theirs[key] : (ours[key] ?? theirs[key]);
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

/**
 * Führt zwei Fassungen derselben Seite zusammen: alle Striche beider, ein Strich mit gleicher `id` nur einmal, und
 * zwar der von `oursSvg`. Seitentyp, Schlüssel und Hintergrund kommen von `oursSvg`, die Kopfdaten Schlüssel für Schlüssel
 * aus beiden (siehe unten). Ein Strich bleibt in der Feldgruppe (`data-feld` und `data-datum`), in der er in seiner Datei
 * stand. Zuerst stehen die Gruppen von `oursSvg` mit ihren Strichen, dahinter die Striche von `theirsSvg`, die `oursSvg`
 * nicht hat, jeweils am Ende ihrer Gruppe in ihrer Reihenfolge. Gruppen, die nur `theirsSvg` hat, kommen hinter die von
 * `oursSvg`, die Gruppen „frei“ zuletzt. Das Ergebnis ist eine gültige Seite, und noch einmal mit derselben Fassung
 * zusammengeführt bleibt es gleich.
 *
 * Mit `baseSvg`, der Fassung, aus der beide entstanden sind, wird dreiseitig zusammengeführt, damit keine Änderung der
 * einen Seite von der anderen zurückgenommen wird, die davon nichts weiß:
 * - Kopfdaten Schlüssel für Schlüssel: Was `oursSvg` gegenüber `baseSvg` geändert hat, gilt, alles andere kommt von
 *   `theirsSvg`. Haben beide denselben Schlüssel verschieden geändert, gewinnt `oursSvg`. Angaben, die nur eine Seite hat,
 *   bleiben.
 * - Striche sind unveränderlich, ein Strich ist da oder nicht. Steht einer in `baseSvg` und fehlt in einer der beiden
 *   Fassungen, wurde er dort radiert und bleibt auch im Ergebnis weg. Jeder Strich, der in `baseSvg` nicht stand, bleibt.
 * - Bestätigte Wörter (Schlüssel: die Striche): Steht eine in `baseSvg` und fehlt in einer der beiden Fassungen, wurde sie dort
 *   herausgenommen und bleibt weg, jede, die `baseSvg` nicht hatte, bleibt, bei gleichem Schlüssel gilt `oursSvg`. Danach fällt
 *   jede weg, von deren Strichen einer im Ergebnis fehlt.
 * Ohne `baseSvg`, oder wenn sie sich nicht lesen lässt, werden die Striche vereinigt (was nur eine Seite radiert hat, kommt
 * zurück: Ob radiert wurde, ließe sich nur raten). Bei den Kopfdaten gilt dann, was `theirsSvg` angibt, und `oursSvg` füllt
 * nur, was dort fehlt oder leer ist: Ohne Ausgangspunkt kannte dieses Gerät die Datei nicht, ihre Geschichte steht in
 * `theirsSvg`.
 * Wirft wie `parsePage`, wenn eine der beiden Dateien keine lesbare Seite ist.
 */
export function mergePages(oursSvg: string, theirsSvg: string, baseSvg?: string): string {
  const ours = readDoc(oursSvg);
  const theirs = readDoc(theirsSvg);
  const base = baseSvg === undefined ? null : readBase(baseSvg);
  const seen = strokeIds(ours);
  const erased = new Set<string>();
  if (base) {
    const theirIds = strokeIds(theirs);
    for (const id of strokeIds(base)) if (!seen.has(id) || !theirIds.has(id)) erased.add(id);
  }
  const kept = new Set<string>();
  const groups: OutGroup[] = ours.groups.map((g) => ({
    feld: g.feld,
    datum: g.datum,
    paths: [],
    tools: [],
  }));
  ours.groups.forEach((g, i) => {
    for (const item of g.items) {
      if (erased.has(item.stroke.id)) continue;
      kept.add(item.stroke.id);
      groups[i].paths.push(pathMarkup(item.el));
      groups[i].tools!.push(item.stroke.tool);
    }
  });
  for (const g of theirs.groups) {
    for (const item of g.items) {
      if (seen.has(item.stroke.id) || erased.has(item.stroke.id)) continue;
      seen.add(item.stroke.id);
      kept.add(item.stroke.id);
      let target = groups.find((x) => x.feld === g.feld && x.datum === g.datum);
      if (!target) {
        target = { feld: g.feld, datum: g.datum, paths: [], tools: [] };
        groups.push(target);
      }
      target.paths.push(pathMarkup(item.el));
      target.tools!.push(item.stroke.tool);
    }
  }
  // In jeder Gruppe stehen die Markierungen vor der Schrift, auch die, die nur `theirs` hat. Ohne Textmarker bleibt alles, wie es war.
  for (const g of groups) {
    const tools = g.tools!;
    if (!tools.includes('textmarker')) continue;
    const order = markerZuerst(tools.map((tool, i) => ({ tool, i }))).map((e) => e.i);
    g.paths = order.map((i) => g.paths[i]);
    g.tools = order.map((i) => tools[i]);
  }
  const ordered = [...groups.filter((g) => g.feld !== FREI), ...groups.filter((g) => g.feld === FREI)];
  const background = ours.background ? Array.from(ours.background.childNodes, (child) => markup(child)).join('') : '';
  const meta = base ? mergeMeta(ours.head.meta, theirs.head.meta, base.head.meta) : preferTheirs(ours.head.meta, theirs.head.meta);
  const tools = new Set<PenKind>(ordered.flatMap((g) => g.tools ?? []));
  const bestaetigt = mitStrichen(mergeBestaetigt(ours.bestaetigt, theirs.bestaetigt, base ? base.bestaetigt : null), kept);
  return writeSvg({ ...ours.head, meta }, background, ordered, tools, bestaetigt);
}
