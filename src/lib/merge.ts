import { diff3Merge, diffIndices } from 'node-diff3';
import { parseItem, splitMarkers } from './dailyNote';

/** Der zusammengeführte Text, oder `ok: false`, wenn sich die beiden Fassungen nicht sicher vereinen lassen. */
export type MergeResult = { ok: true; text: string } | { ok: false };

/**
 * Längste Fassung (Zeilen im Sinne von `text.split('\n')`), die noch verglichen wird. Der Vergleich in
 * node-diff3 wird bei vielen gleichen Zeilen (Leerzeilen) überlinear langsam und hält dann die Seite an.
 * Größere Notizen gelten als Konflikt, der Abgleich legt dann eine Konfliktkopie an.
 */
const MAX_LINES = 3000;

/** Die Teile einer Zeile, auf die es bei Haken und Markern ankommt. */
type LineParts = {
  /** Die Zeile ohne Marker und ohne Leerraum am Ende (auch `\r`), das Kästchen eines Listenpunkts immer als `[ ]`. */
  shown: string;
  /** Inhalt des Kästchens (` `, `x` oder `X`), ohne Kästchen `undefined`. */
  box: string | undefined;
  /** Die Marker `%%…%%` in ihrer Reihenfolge. */
  markers: string[];
};

function partsOf(line: string): LineParts {
  const item = parseItem(line);
  if (!item) {
    const { visible, markers } = splitMarkers(line.replace(/\r$/, ''));
    return { shown: visible.trimEnd(), box: undefined, markers };
  }
  const { visible, markers } = splitMarkers(item.body);
  const prefix = item.box === undefined ? item.prefix : item.prefix.replace(/\[[ xX]\]/, '[ ]');
  return { shown: (prefix + visible).trimEnd(), box: item.box, markers };
}

/** Die Wörter aller Marker einer Zeile (getrennt an Leerraum, ohne `%%`). */
function markerWords(markers: string[]): Set<string> {
  return new Set(markers.join(' ').split(/%%|\s+/).filter(Boolean));
}

/**
 * Ist `side` noch dieselbe Zeile wie `base`, nur abgehakt oder mit mehr Wörtern in den Markern? Der sichtbare Text muss
 * gleich sein: Das Kästchen eines Listenpunkts zählt gleich (`[ ]`, `[x]`, `[X]`), Marker `%%…%%` und Leerraum am Ende
 * (auch `\r`) fallen weg. Ein Listenpunkt ohne Kästchen und einer mit sind nie dieselbe Zeile. Dazu muss jedes Wort aus den
 * Markern von `base` noch in denen von `side` stehen, die Reihenfolge ist egal. Wörter dürfen nur dazukommen: Ändert sich
 * ein Wert wie `ob:` oder `todo:`, ist es eine andere Zeile, denn daran erkennen die Routinen einen Punkt.
 */
export function isSameLine(base: string, side: string): boolean {
  const before = partsOf(base);
  const after = partsOf(side);
  if (before.shown !== after.shown || (before.box === undefined) !== (after.box === undefined)) return false;
  const words = markerWords(after.markers);
  return [...markerWords(before.markers)].every((word) => words.has(word));
}

/**
 * `side` weicht von `base` nur durch Ersetzen ab: Jede Abweichung tauscht k Zeilen gegen k andere. Das muss auch gelten,
 * wenn man Haken und Marker nicht beachtet (`LineParts.shown`): Hat die Seite eine Zeile abgehakt und davor etwas
 * eingefügt und dahinter etwas gelöscht, ist die Zeile verrutscht, sieht Zeile für Zeile aber wie eine Ersetzung aus.
 * Stelle für Stelle zusammengeführt käme dann eine Zeile zurück, die die andere Seite gelöscht hat, oder eine Antwort
 * landete unter einem anderen Punkt.
 */
function onlyReplaces(base: string[], side: string[]): boolean {
  const replaces = (from: string[], to: string[]) => diffIndices(from, to).every((hunk) => hunk.buffer1[1] === hunk.buffer2[1]);
  const shown = (lines: string[]) => lines.map((line) => partsOf(line).shown);
  return replaces(base, side) && replaces(shown(base), shown(side));
}

/**
 * Löst einen Bereich auf, den node-diff3 als Konflikt meldet. Das tut es schon, wenn die beiden Seiten nur
 * Nachbarzeilen ändern (Haken in der App, Markierung der Routine in der nächsten Zeile). Stelle für Stelle
 * lässt sich das nur entscheiden, wenn beide Seiten im Bereich reine Ersetzungen sind. Gleich viele Zeilen
 * reichen nicht: Fügt eine Seite eine Zeile ein und löscht dafür eine andere, rutschen ihre Zeilen auf andere
 * Stellen, und der Vergleich Stelle für Stelle würde eine Löschung der anderen Seite zurücknehmen. Bei reinen
 * Ersetzungen gewinnt die Seite, die eine Zeile geändert hat, haben beide sie gleich geändert, gilt sie
 * einmal. Ändern beide dieselbe Zeile verschieden, oder ist eine Seite keine reine Ersetzung, gibt es
 * `null`: Das muss ein Mensch entscheiden.
 */
function resolveLines(ours: string[], base: string[], theirs: string[]): string[] | null {
  // Ungleich viele Zeilen sind nie nur Ersetzungen. Die Prüfung erspart die beiden Vergleiche darunter.
  if (ours.length !== base.length || theirs.length !== base.length) return null;
  if (!onlyReplaces(base, ours) || !onlyReplaces(base, theirs)) return null;
  const lines: string[] = [];
  for (let i = 0; i < base.length; i++) {
    if (ours[i] === base[i]) lines.push(theirs[i]);
    else if (theirs[i] === base[i] || ours[i] === theirs[i]) lines.push(ours[i]);
    else return null;
  }
  return lines;
}

/**
 * `side` weicht von `base` nur durch Haken und Marker ab: Jede Abweichung tauscht k Zeilen gegen k, und jede getauschte
 * Zeile ist dieselbe Zeile geblieben (`isSameLine`). Zeile i von `side` gehört dann zu Zeile i von `base`.
 */
function onlyMarks(base: string[], side: string[]): boolean {
  return diffIndices(base, side).every(
    (hunk) => hunk.buffer1[1] === hunk.buffer2[1] && hunk.buffer1Content.every((line, i) => isSameLine(line, hunk.buffer2Content[i])),
  );
}

/** Die Zeile mit dem Kästchen `box`. Ohne Kästchen bleibt sie, wie sie ist. */
function withBox(line: string, box: string | undefined): string {
  const item = parseItem(line);
  if (!item || item.box === undefined || box === undefined) return line;
  return item.prefix.replace(/\[[ xX]\]/, `[${box}]`) + item.body + item.eol;
}

/**
 * Vereint zwei Fassungen `a` und `b` derselben Zeile (`isSameLine`), die beide aus `base` entstanden sind. Kästchen und
 * Marker (als Ganzes) zählen je für sich: Hat die eine Seite das Kästchen geändert und die andere die Marker, gelten beide,
 * also die Zeile mit den Markern und dem Kästchen der anderen Seite. Gleiche Fassungen gelten einmal. `null`, wenn beide
 * Seiten das Kästchen oder die Marker verschieden geändert haben oder eine Fassung nicht mehr dieselbe Zeile ist. Leerraum
 * am Ende und ein `\r` am Zeilenende kommen mit der Fassung, deren Zeile gilt: Was die andere daran geändert hat (etwa `\r\n`
 * zu `\n`), geht verloren.
 */
function combineLine(base: string, a: string, b: string): string | null {
  if (a === b) return a;
  if (!isSameLine(base, a) || !isSameLine(base, b)) return null;
  const [inBase, inA, inB] = [base, a, b].map(partsOf);
  const boxA = inA.box !== inBase.box;
  const boxB = inB.box !== inBase.box;
  if (boxA && boxB && inA.box !== inB.box) return null;
  const markersOf = (parts: LineParts) => JSON.stringify(parts.markers);
  const marksA = markersOf(inA) !== markersOf(inBase);
  const marksB = markersOf(inB) !== markersOf(inBase);
  if (marksA && marksB && markersOf(inA) !== markersOf(inB)) return null;
  return withBox(marksB && !marksA ? b : a, boxB && !boxA ? inB.box : inA.box);
}

/** Zeilen samt den Stellen je sichtbarem Text (`LineParts.shown`), damit eine Suche nicht jede Zeile mit jeder vergleicht. */
type Indexed = { lines: string[]; places: Map<string, number[]> };

function indexed(lines: string[]): Indexed {
  const places = new Map<string, number[]>();
  lines.forEach((line, i) => {
    const key = partsOf(line).shown;
    const found = places.get(key);
    if (found) found.push(i);
    else places.set(key, [i]);
  });
  return { lines, places };
}

/** Ob `line` dieselbe Zeile ist wie genau eine Zeile von `from` (`isSameLine`). Sonst wäre geraten, aus welcher sie entstand. */
function fitsOnce(from: Indexed, line: string): boolean {
  return (from.places.get(partsOf(line).shown) ?? []).filter((i) => isSameLine(from.lines[i], line)).length === 1;
}

/**
 * Die Stelle der einen Zeile in `to`, die dieselbe Zeile ist wie `from.lines[at]` (`isSameLine`) und zu keiner anderen
 * Zeile von `from` passt. Gibt es keine oder mehrere, wäre die Zuordnung geraten: -1. So gehört jede Zeile von `to` zu
 * höchstens einer Zeile von `from`.
 */
function partnerOf(from: Indexed, at: number, to: Indexed): number {
  const line = from.lines[at];
  const partners = (to.places.get(partsOf(line).shown) ?? []).filter((j) => isSameLine(line, to.lines[j]));
  return partners.length === 1 && fitsOnce(from, to.lines[partners[0]]) ? partners[0] : -1;
}

/**
 * Löst einen Konfliktbereich auf, in dem eine Seite nur Haken und Marker geändert hat (`onlyMarks`), auch wenn die andere
 * dort eingefügt oder gelöscht hat, was `resolveLines` nicht kann. Es gilt die Fassung der anderen Seite, und jede Zeile,
 * die sie nach dem Zeilenvergleich (`diffIndices`) unverändert gelassen hat, bekommt die Haken und Marker der ersten. Gleiche
 * Zeilen sind für diesen Vergleich austauschbar, die Haken und Marker können so auf einer gleich lautenden Zeile landen.
 * Liegt eine Zeile, die die erste Seite geändert hat, in einem Stück, das die andere Seite geändert hat, wird ihre Fassung
 * dort so bestimmt: Tauscht das Stück Zeile gegen Zeile, ist es die Zeile an derselben Stelle, aber nur, wenn sie so lautet
 * wie auf der ersten Seite oder zu genau einer Zeile von `base` passt (`fitsOnce`), sonst gibt es `null`. Hat die andere
 * Seite dort eingefügt oder gelöscht, ist es die eine Zeile, die dieselbe Zeile ist (`partnerOf`). Die übrigen Zeilen des
 * Stücks bleiben, wie sie sind. Beide Fassungen vereint `combineLine`. Gelöscht, umgeschrieben, nicht eindeutig zu finden
 * oder verschieden geändert gibt `null`. Haben beide Seiten nur Haken und Marker geändert, gilt die Fassung von `theirs`
 * mit den Änderungen von `ours`.
 */
function resolveMarks(ours: string[], base: string[], theirs: string[]): string[] | null {
  const marked = onlyMarks(base, ours) ? ours : onlyMarks(base, theirs) ? theirs : null;
  if (!marked) return null;
  const other = marked === ours ? theirs : ours;
  const original = indexed(base);
  const lines: string[] = [];
  let next = 0; // die erste Zeile von `base`, die noch nicht übernommen ist
  for (const hunk of diffIndices(base, other)) {
    const [start, length] = hunk.buffer1;
    lines.push(...marked.slice(next, start)); // von `other` unverändert, in der Fassung von `marked`
    next = start + length;
    const otherPart = hunk.buffer2Content; // was `other` aus dem Stück gemacht hat
    const result = [...otherPart];
    // Hat `other` hier eingefügt oder gelöscht, wird die Fassung gesucht, sonst steht sie an derselben Stelle.
    const toSearch = length === otherPart.length ? null : indexed(otherPart);
    for (let i = start; i < next; i++) {
      if (marked[i] === base[i]) continue;
      const at = toSearch ? partnerOf(original, i, toSearch) : i - start;
      // An derselben Stelle gilt wie beim Suchen: Lautet die Zeile von `other` dort anders als die von `marked`, muss sie zu genau
      // einer Zeile von `base` passen. Sonst kann `other` die Zeile auch gelöscht und eine mit gleichem Text an ihre Stelle gerückt haben.
      const unclear = !toSearch && otherPart[at] !== marked[i] && !fitsOnce(original, otherPart[at]);
      const line = at < 0 || unclear ? null : combineLine(base[i], marked[i], otherPart[at]);
      if (line === null) return null;
      result[at] = line;
    }
    lines.push(...result);
  }
  lines.push(...marked.slice(next));
  return lines;
}

/** Die Kennungen (Markerwörter mit `ob:` oder `todo:`) einer Zeile. */
function idsOf(line: string): string[] {
  return [...markerWords(partsOf(line).markers)].filter((w) => w.startsWith('ob:') || w.startsWith('todo:'));
}

/** Der Schlüssel einer Zeile fürs Zählen: ihr sichtbarer Text, bei einer Zeile nur aus Markern der Text ohne Leerraum an den Enden. */
function countKey(line: string): string {
  const { shown } = partsOf(line);
  if (shown !== '') return shown;
  return line.replace(/\r$/, '').trim();
}

/** Die Paare (eingerückte Zeile, Zeile darüber mit kleinerer Einrückung) einer Fassung, als Schlüssel. */
function ownerPairs(lines: string[]): Set<string> {
  const pairs = new Set<string>();
  const stack: { indent: number; shown: string }[] = [];
  for (const line of lines) {
    const clean = line.replace(/\r$/, '');
    if (clean.trim() === '') continue;
    const indent = /^[ \t]*/.exec(clean)![0].length;
    const shown = partsOf(line).shown;
    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) stack.pop();
    if (indent > 0) pairs.add(`${shown}\u0000${stack.length > 0 ? stack[stack.length - 1].shown : ''}`);
    stack.push({ indent, shown });
  }
  return pairs;
}

/**
 * Gegenprobe auf das Ergebnis von `mergeText`: Prüft `merged` gegen die drei Fassungen, damit bei gleich lautenden
 * Zeilen kein still falsches Ergebnis durchgeht. Die Arrays sind Zeilen wie aus `text.split('\n')`. Drei Prüfungen:
 *
 * 1. Anzahl: Jede Zeile ohne eindeutige Kennung kommt im Ergebnis so oft vor, wie es die Änderungen beider Seiten
 *    ergeben (bei gleichen Änderungen einmal oder beide). Löschen beide Seiten einen mehrfach vorkommenden Text,
 *    gilt das als Konflikt.
 * 2. Eindeutige Kennungen (`ob:`, `todo:`): Eine Kennung, die in `base` an genau einer Zeile steht und die beide Seiten
 *    behalten haben, steht im Ergebnis an mindestens so vielen Zeilen wie auf der Seite mit mehr Zeilen und an höchstens
 *    so vielen, wie beide Seiten zusammen haben, abzüglich einer (setzt eine Seite die Kennung an eine weitere Zeile,
 *    steht sie dort zusätzlich; mit je einer Zeile auf beiden Seiten also genau einmal). Hat eine Seite die Kennung
 *    gelöscht (und die andere die Zeile nicht geändert), steht sie gar nicht im Ergebnis.
 * 3. Besitzer: Jede eingerückte Zeile steht unter demselben Punkt wie auf einer der beiden Seiten.
 *
 * Gibt `false` zurück, sobald eine Prüfung durchfällt.
 */
export function verifyMerge(base: string[], ours: string[], theirs: string[], merged: string[]): boolean {
  // Die Kennungen je Zeile und Fassung, einmal berechnet.
  const idsBase = base.map(idsOf);
  const idsOurs = ours.map(idsOf);
  const idsTheirs = theirs.map(idsOf);
  const idsMerged = merged.map(idsOf);

  // Eindeutige Kennungen: in `base` an genau einer Zeile.
  const idLines = new Map<string, string[]>();
  base.forEach((line, i) => {
    for (const w of idsBase[i]) {
      const found = idLines.get(w);
      if (found) found.push(line);
      else idLines.set(w, [line]);
    }
  });
  const unique = new Map<string, string>();
  for (const [w, found] of idLines) if (found.length === 1) unique.set(w, found[0]);

  // Prüfung 1: Anzahl je Schlüssel.
  const count = (lines: string[], ids: string[][]) => {
    const counts = new Map<string, number>();
    lines.forEach((line, i) => {
      if (ids[i].some((w) => unique.has(w))) return;
      const key = countKey(line);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    return counts;
  };
  const [cb, co, ct, cm] = [count(base, idsBase), count(ours, idsOurs), count(theirs, idsTheirs), count(merged, idsMerged)];
  const keys = new Set([...cb.keys(), ...co.keys(), ...ct.keys(), ...cm.keys()]);
  for (const key of keys) {
    const c = cb.get(key) ?? 0;
    const da = (co.get(key) ?? 0) - c;
    const db = (ct.get(key) ?? 0) - c;
    const m = cm.get(key) ?? 0;
    if (da < 0 && db < 0 && c >= 2) return false;
    if (da !== 0 && db !== 0 && Math.sign(da) === Math.sign(db)) {
      const once = c + (Math.abs(da) >= Math.abs(db) ? da : db);
      const both = c + da + db;
      if (m < Math.min(once, both) || m > Math.max(once, both)) return false;
    } else if (m !== c + da + db) {
      return false;
    }
  }

  // Prüfung 2: eindeutige Kennungen. Die Zeilen je eindeutiger Kennung einmal je Fassung gesammelt.
  const collect = (lines: string[], ids: string[][]) => {
    const byId = new Map<string, string[]>();
    lines.forEach((line, i) => {
      for (const w of ids[i]) {
        if (!unique.has(w)) continue;
        const found = byId.get(w);
        if (found) found.push(line);
        else byId.set(w, [line]);
      }
    });
    return byId;
  };
  const [bo, bt, bm] = [collect(ours, idsOurs), collect(theirs, idsTheirs), collect(merged, idsMerged)];
  for (const [w, b] of unique) {
    const [lo, lt, lm] = [bo.get(w) ?? [], bt.get(w) ?? [], bm.get(w) ?? []];
    if (lo.length > 0 && lt.length > 0) {
      // Setzt eine Seite eine vorhandene Kennung an weitere Zeilen, stehen diese im Ergebnis zusätzlich da.
      if (lm.length < Math.max(lo.length, lt.length) || lm.length > lo.length + lt.length - 1) return false;
    } else {
      if (lm.length > 0) return false;
      if ([...lo, ...lt].some((line) => line !== b)) return false;
    }
  }

  // Prüfung 3: Besitzer eingerückter Zeilen.
  const allowed = new Set([...ownerPairs(ours), ...ownerPairs(theirs)]);
  for (const pair of ownerPairs(merged)) if (!allowed.has(pair)) return false;
  return true;
}

/**
 * Führt zwei Fassungen einer Notiz zusammen, die beide aus `base` entstanden sind: `ours` ist die Fassung der
 * App, `theirs` der neue Stand aus dem Vault. Verglichen wird zeilenweise, getrennt an `\n`. Ein `\r` bleibt am
 * Zeilenende stehen, Notizen mit Windows-Zeilenenden behalten es also.
 *
 * Änderungen an verschiedenen Stellen gelten beide, gleiche Änderungen einmal. Ersetzen beide Seiten Zeilen,
 * die direkt aneinander grenzen, gilt für jede Zeile die Änderung der Seite, die sie geändert hat. Hat eine Seite
 * dort, wo sich die Änderungen überschneiden oder berühren, Zeilen nur abgehakt oder ihren Markern Wörter angehängt
 * (dieselbe Zeile, `isSameLine`), gilt die Fassung der anderen Seite mit allem, was diese eingefügt, gelöscht oder
 * umgeschrieben hat, und jede Zeile, die die andere Seite unverändert ließ, bekommt die Haken und Marker der ersten.
 * Hat die andere Seite eine solche Zeile ebenfalls nur abgehakt oder markiert und lässt sich ihre Fassung eindeutig
 * zuordnen, gelten beide: das Kästchen der einen und die Marker der anderen, gleiche Änderungen einmal, auch wenn die
 * andere Seite daneben Zeilen eingefügt hat.
 *
 * Alles andere, was sich überschneidet oder berührt, scheitert mit `{ ok: false }`, statt eine Seite still zu
 * verwerfen: dieselbe Zeile verschieden geändert (auch Kästchen oder Marker auf beiden Seiten verschieden), eine
 * abgehakte oder markierte Zeile auf der anderen Seite gelöscht, umgeschrieben oder nicht eindeutig zuzuordnen,
 * an derselben Stelle auf beiden Seiten eingefügt, eine Einfügung oder Löschung direkt neben einer Änderung der
 * anderen Seite, die mehr als Haken und Marker ist.
 *
 * Was eine Stelle, eine gleiche Änderung oder eine unveränderte Zeile ist, entscheidet der Vergleich ganzer Zeilen
 * (node-diff3). Für ihn ist eine abgehakte oder markierte Zeile eine andere Zeile, und gleiche Zeilen sind austauschbar.
 * Kommt ein Text mehrmals vor, kann er die Zeilen anders paaren, als sie geändert wurden. Darum prüft `verifyMerge`
 * jedes Ergebnis gegen die drei Fassungen, und fällt es durch, scheitert das Zusammenführen ebenfalls mit
 * `{ ok: false }`. Durch lässt die Gegenprobe: Gleich lautende Punkte sind für sie derselbe Punkt (ein Haken kann auf
 * einem gleich lautenden Punkt landen, eine Antwort unter einem gleich lautenden Punkt stehen), und die verschobene
 * Kennung aus Paket 18. Neu scheitert es auch (a), wenn beide Seiten eine Zeile löschen, deren Text in `base` mehrmals
 * steht (zum Beispiel löschen zwei Geräte je eine von zwei gleichen Antworten „ok“), und (b), wenn eine Seite den
 * sichtbaren Text eines Punkts umschreibt und die andere darunter eine neue oder geänderte eingerückte Zeile schreibt
 * (Antwort, Hinweis, Unterpunkt).
 *
 * Ohne Vergleich geht es nur, wenn eine Seite nichts geändert hat oder beide gleich sind. Hat sonst eine der
 * drei Fassungen mehr als `MAX_LINES` Zeilen, scheitert es ebenfalls.
 */
export function mergeText(base: string, ours: string, theirs: string): MergeResult {
  if (ours === base) return { ok: true, text: theirs };
  if (theirs === base || ours === theirs) return { ok: true, text: ours };

  const oursLines = ours.split('\n');
  const baseLines = base.split('\n');
  const theirsLines = theirs.split('\n');
  if (Math.max(oursLines.length, baseLines.length, theirsLines.length) > MAX_LINES) return { ok: false };

  // Zeilen-Arrays, nicht Texte: Einen String trennt node-diff3 an Leerraum. `excludeFalseConflicts` ist die
  // Voreinstellung und steht hier, weil das Ergebnis davon abhängt: Gleiche Änderungen beider Seiten an
  // derselben Stelle übernimmt node-diff3 einmal, sie sind kein Konflikt.
  const regions = diff3Merge(oursLines, baseLines, theirsLines, { excludeFalseConflicts: true });
  const merged: string[] = [];
  for (const { ok, conflict } of regions) {
    // Einen Konfliktbereich erst Stelle für Stelle auflösen, sonst über die Haken und Marker einer Seite.
    const resolved = conflict && (resolveLines(conflict.a, conflict.o, conflict.b) ?? resolveMarks(conflict.a, conflict.o, conflict.b));
    const lines = ok ?? resolved;
    if (!lines) return { ok: false };
    merged.push(...lines);
  }
  if (!verifyMerge(baseLines, oursLines, theirsLines, merged)) return { ok: false };
  return { ok: true, text: merged.join('\n') };
}
