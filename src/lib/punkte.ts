import { changeMarker } from './briefingEdit';
import { parseItem, parseSections, splitMarkers, visibleText } from './dailyNote';
import { addDays, isValidDay, type Day } from './dates';
import { ROT_CLOSE, ROT_OPEN } from './markdown';
import { ohneWikilinks } from './prioritaeten';

// Die Liste der offenen Punkte, die die Routine schreibt: lesen, Kästchen und `bleibt` ändern, zwei Fassungen zusammenführen.
// Alles andere an der Liste bleibt Byte für Byte. Ein Punkt ist eine Zeile mit Kästchen und der Kennung `punkt:` in ihrem
// Marker, und nur an ihr wird er wiedererkannt. Reine Rechnung ohne DOM und ohne Netz.

export type Punkt = {
  /** Die 8 Zeichen aus `punkt:`. */ id: string;
  /** Der Text ohne die Klammer des Skripts und ohne Auszeichnung (`**`, `==`, Rot), Links als ihr Text. */ text: string;
  /** Die Quelle aus `quelle:[[…]]`: der Tag oder der Name der Notiz. */ tag: Day | null; notiz: string;
  /** Nur in den zwei festen Abschnitten: das Thema aus der Klammer. */ thema: string | null;
  frist: Day | null; seit: Day | null;
  erledigt: boolean; bleibt: boolean;
  /** Die Zeilen darunter (Grund, Antwort, Hinweis), sichtbarer Text. */ unter: string[];
};
export type PunkteAbschnitt = { name: string; art: 'vermutet' | 'thema' | 'abgehakt'; punkte: Punkt[] };
/** `stand` zum Beispiel `2027-01-04T07:15`, `briefing` der Tag des letzten Briefings. */
export type PunkteListe = { stand: string | null; briefing: Day | null; abschnitte: PunkteAbschnitt[] };
export type PunktStand = { erledigt?: boolean; bleibt?: boolean };
export type PunkteFilter = 'alle' | 'frist' | 'alt';

/** Ab so vielen Tagen mehr gilt ein Punkt als alt. */
const ALT_TAGE = 30;

// Die Wörter eines Markers. `quelle:[[…]]` ist eines, auch mit Leerzeichen im Namen.
const WORD = /quelle:\[\[[^\]]*\]\]\S*|\S+/g;
const QUELLE = /^quelle:\[\[([^\]|]*)/;

/** Die Wörter des Markers mit `punkt:` in dieser Zeile, `null` ohne einen solchen. */
function punktWords(line: string): string[] | null {
  for (const marker of splitMarkers(line.replace(/\r$/, '')).markers) {
    const words: string[] = marker.replace(/^%%|%%$/g, '').match(WORD) ?? [];
    if (words.some((w) => /^punkt:./.test(w))) return words;
  }
  return null;
}

/** Der Wert des Worts `name:wert`, `null` ohne eines. */
function valueOf(words: string[], name: string): string | null {
  const word = words.find((w) => w.startsWith(`${name}:`));
  return word === undefined ? null : word.slice(name.length + 1) || null;
}

/** Der Wert als Tag, `null`, wenn er keiner ist. */
function dayOf(value: string | null): Day | null {
  return value !== null && isValidDay(value) ? value : null;
}

/** Die Kennung aus `punkt:` im Marker einer Zeile, sonst `null`. */
export function punktOf(line: string): string | null {
  const words = punktWords(line);
  return words && valueOf(words, 'punkt');
}

// `[Text](Ziel)`, auch mit einem Klammerpaar im Ziel.
const LINK = /\[([^[\]]*)\]\((?:[^()]|\([^()]*\))*\)/g;

/**
 * Der Text ohne Auszeichnung: Links werden ihr Text, Rot, Gelb und paariges `**` verlieren ihre Zeichen. Alles andere bleibt,
 * wie es dasteht, auch `__` und einzelne Sterne (Dateinamen wie `Plan__2027.xlsx`).
 */
function ohneAuszeichnung(text: string): string {
  const ohneRot = text.split(ROT_OPEN).join('').split(ROT_CLOSE).join('');
  // Gelb wie im Renderer: `a == b == c` ist keins. Fett ebenso.
  return ohneWikilinks(ohneRot)
    .replace(LINK, '$1')
    .replace(/==(?=[^\s=])(.*?[^\s=])==/g, '$1')
    .replace(/\*\*(?=[^\s*])(.*?[^\s*])\*\*/g, '$1')
    .trim();
}

/**
 * Trennt die letzte Klammer ` (…)` ab, sie ist vom Skript. Klammern darin (ein Thema wie `Haus (alt)`) zählen mit. Ohne
 * Klammer am Ende ist `klammer` `null`.
 */
function ohneKlammer(text: string): { rest: string; klammer: string | null } {
  let depth = 0;
  for (let i = text.length - 1; i >= 0 && text.endsWith(')'); i--) {
    if (text[i] === ')') depth++;
    else if (text[i] === '(' && --depth === 0) return { rest: text.slice(0, i).trimEnd(), klammer: text.slice(i + 1, -1) };
  }
  return { rest: text, klammer: null };
}

/** Der Punkt der Zeile `lines[at]` samt den Zeilen darunter, `null`, wenn sie keiner ist. */
function punktAt(lines: string[], at: number, fest: boolean): Punkt | null {
  const item = parseItem(lines[at]);
  const words = punktWords(lines[at]);
  const id = words && valueOf(words, 'punkt');
  if (!item || item.box === undefined || !words || !id) return null;
  const notiz = words.map((w) => QUELLE.exec(w)?.[1]).find((name) => name !== undefined) ?? '';
  const tag = dayOf(notiz);
  const { rest, klammer } = ohneKlammer(splitMarkers(item.body).visible.trim());
  // Die Klammer beginnt mit der Quelle. Kommas im Namen einer Notiz gehören noch zur Quelle, was danach kommt, ist das Thema.
  const kommas = tag === null ? notiz.split(', ').length : 1;
  const thema = (fest && klammer?.split(', ').slice(kommas).join(', ')) || null;
  const unter: string[] = [];
  for (let i = at + 1; i < lines.length && /^[ \t]+\S/.test(lines[i]) && punktOf(lines[i]) === null; i++) {
    const text = ohneAuszeichnung(visibleText(lines[i]));
    if (text !== '') unter.push(text);
  }
  return {
    id,
    text: ohneAuszeichnung(rest),
    tag,
    notiz,
    thema,
    frist: dayOf(valueOf(words, 'frist')),
    seit: dayOf(valueOf(words, 'seit')),
    erledigt: item.box !== ' ',
    bleibt: words.includes('bleibt'),
    unter,
  };
}

/** Liest die Liste. Zeilen ohne Kennung zählen nicht, Abschnitte ohne Punkte fehlen. */
export function parsePunkte(md: string): PunkteListe {
  const lines = md.split('\n');
  const sections = parseSections(md);
  const kopf = lines
    .slice(0, sections[0]?.start ?? lines.length)
    .flatMap((line) => splitMarkers(line.replace(/\r$/, '')).markers)
    .map((marker) => marker.replace(/^%%|%%$/g, '').split(/\s+/))
    .find((words) => valueOf(words, 'stand') !== null) ?? [];
  const abschnitte = sections.flatMap(({ heading, start, end }): PunkteAbschnitt[] => {
    const art = heading === 'Vermutlich erledigt' ? 'vermutet' : heading === 'Zuletzt abgehakt' ? 'abgehakt' : 'thema';
    const punkte: Punkt[] = [];
    for (let i = start + 1; i < end; i++) {
      const punkt = punktAt(lines, i, art !== 'thema');
      if (punkt) punkte.push(punkt);
    }
    return punkte.length === 0 ? [] : [{ name: heading, art, punkte }];
  });
  return { stand: valueOf(kopf, 'stand'), briefing: dayOf(valueOf(kopf, 'briefing')), abschnitte };
}

/** Die Zeile des Punkts: die erste mit Kästchen und dieser Kennung, -1 ohne eine. */
function zeileVon(lines: string[], id: string): number {
  return lines.findIndex((line) => parseItem(line)?.box !== undefined && punktOf(line) === id);
}

/** Die Zeile mit `bleibt` als letztem Wort im Marker mit `punkt:`, oder ohne das Wort. */
function mitBleibt(line: string, bleibt: boolean): string {
  const eol = line.endsWith('\r') ? '\r' : '';
  const content = line.slice(0, line.length - eol.length);
  const next = changeMarker(content, (inner) => {
    const words: string[] = inner.match(WORD) ?? [];
    if (!words.some((w) => /^punkt:./.test(w))) return null;
    if (words.includes('bleibt') === bleibt) return inner;
    if (!bleibt) return inner.replace(/\s*(quelle:\[\[[^\]]*\]\]\S*|\S+)/g, (all, word: string) => (word === 'bleibt' ? '' : all));
    const body = inner.trimEnd();
    return `${body} bleibt${inner.slice(body.length)}`;
  });
  return (next ?? content) + eol;
}

/** Der Text mit dem neuen Stand dieses Punkts, `null`, wenn es ihn nicht gibt oder sich nichts ändert. Geht für die Liste und für eine Tagesnotiz. */
export function setzePunkt(md: string, id: string, stand: PunktStand): string | null {
  const lines = md.split('\n');
  const at = zeileVon(lines, id);
  if (at < 0) return null;
  let line = lines[at];
  const item = parseItem(line);
  if (item && stand.erledigt !== undefined && (item.box !== ' ') !== stand.erledigt) {
    line = item.prefix.replace(/\[[ xX]\]/, stand.erledigt ? '[x]' : '[ ]') + item.body + item.eol;
  }
  if (stand.bleibt !== undefined) line = mitBleibt(line, stand.bleibt);
  if (line === lines[at]) return null;
  lines[at] = line;
  return lines.join('\n');
}

/** Kästchen und `bleibt` jedes Punkts, je Kennung die erste Zeile. */
function staende(md: string): Map<string, Required<PunktStand>> {
  const found = new Map<string, Required<PunktStand>>();
  for (const line of md.split('\n')) {
    const box = parseItem(line)?.box;
    const words = punktWords(line);
    const id = words && valueOf(words, 'punkt');
    if (box !== undefined && words && id && !found.has(id)) found.set(id, { erledigt: box !== ' ', bleibt: words.includes('bleibt') });
  }
  return found;
}

/**
 * Führt zwei Fassungen der Liste zusammen: Es gilt `theirs` (die Fassung der Routine), und was hier seit `base` an Kästchen
 * oder `bleibt` geändert wurde, kommt an derselben Kennung dazu. Gibt es den Punkt dort nicht mehr, entfällt die Änderung.
 * Ohne `base` zählen nur gesetzte Haken und gesetztes `bleibt`.
 */
export function mergePunkte(base: string | null, ours: string, theirs: string): string {
  const before = staende(base ?? '');
  let merged = theirs;
  for (const [id, now] of staende(ours)) {
    const then = before.get(id) ?? { erledigt: false, bleibt: false };
    const stand: PunktStand = {};
    if (now.erledigt !== then.erledigt) stand.erledigt = now.erledigt;
    if (now.bleibt !== then.bleibt) stand.bleibt = now.bleibt;
    // Nichts geändert: `setzePunkt` zerlegt den ganzen Text, bei vielen Punkten dauert das spürbar.
    if (stand.erledigt === undefined && stand.bleibt === undefined) continue;
    merged = setzePunkt(merged, id, stand) ?? merged;
  }
  return merged;
}

/** Die Abschnitte zum Filter: `alle` unverändert, sonst nur passende Punkte, ohne leere Abschnitte und ohne „Zuletzt abgehakt“. */
export function gefiltert(liste: PunkteListe, filter: PunkteFilter, heute: Day): PunkteAbschnitt[] {
  if (filter === 'alle') return liste.abschnitte;
  const grenze = addDays(heute, -ALT_TAGE);
  const passt = (p: Punkt) => (filter === 'frist' ? p.frist !== null : p.seit !== null && p.seit < grenze);
  return liste.abschnitte.flatMap((a) => {
    const punkte = a.art === 'abgehakt' ? [] : a.punkte.filter(passt);
    return punkte.length === 0 ? [] : [{ ...a, punkte }];
  });
}
