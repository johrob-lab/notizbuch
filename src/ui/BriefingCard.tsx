import { Fragment } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { addToNote, answerLine, answerParentLine, cleanAnswer, deleteAnswerLine, editLine, findAnswerPoint, isDeletableAnswer, relocate, setBetraLine, STALE_NOTICE, tickLine } from '../lib/briefingEdit';
import { parseItem, parseSections, visibleText } from '../lib/dailyNote';
import { todayVienna, type Day } from '../lib/dates';
import { dailyNotePath } from '../lib/filenames';
import { renderNote } from '../lib/markdown';
import { punktOf } from '../lib/punkte';
import type { Rect } from '../pages/layouts';
import { isNotUtf8 } from '../sync/base64';
import type { SyncEngine } from '../sync/engine';
import { normalizePath } from '../sync/paths';
import { AddForm } from './AddForm';
import { cardStyle } from './cardStyle';
import { confirmDialog } from './Dialog';
import { KartenHinweise, type Meldung } from './KartenHinweise';
import { noteToVNodes, type NoteContext } from './noteView';
import { retryCues } from './retryCues';
import { announceNoteWrite, noteQueue, onNoteWrite } from './noteQueue';
import { setzeInListe } from './punkteSpiegel';
import { FAILED } from './texts';

// Die Karte „Morgenbriefing“ der Tagesseite: die Tagesnotiz (`05 Daily Notes/<Tag>.md`) zum Lesen, Abhaken, Bearbeiten und
// Ergänzen, dazu die Betra-Nr. an den Erinnerungen „Betra anmelden“ und Antworten unter den Punkten (eine neue, eingerückte
// Zeile `- Antwort (TT.MM.): … %%antwort%%`, die die Abendroutine verarbeitet). Was die Karte schreibt, geht immer vom neuesten
// Text der Notiz aus, trifft nur die Zeile, die man angetippt hat, und lässt alles andere unberührt, auch die Marker `%%…%%` (die
// Betra-Nr. kommt als Wort in den Marker ihrer Zeile). Geschrieben wird erst, wenn die Notiz einmal gelesen ist.
//
// Jeder Tipp zählt: Was während eines Vorgangs angetippt wird, reiht sich hinter ihn ein (`noteQueue`, dieselbe Warteschlange wie
// beim Fenster „Frag Claude“) und geht vom Ergebnis des vorigen aus. Ein Haken zeigt sich sofort, ob er stimmt, entscheidet der
// neueste Text. Steht er in der Notiz und trägt die Zeile `punkt:`, bekommt ihn auch derselbe Punkt in der Liste der offenen Punkte
// (`punkteSpiegel.ts`). Ändert sich die Zeile, die man gerade bearbeitet, woanders, bleibt das Feld mit dem Getippten offen (die
// Zeile wird an ihrer Kennung wiedergefunden). Nur wenn es die Zeile nicht mehr gibt, bleibt der Text sichtbar zum Kopieren stehen.
//
// „Briefing durchgehen“ macht die Karte groß: Sie füllt die Bühne unter den Leisten (Klasse `gross`, siehe app.css) und wird mit
// „Fertig“ wieder zur Karte. Es bleibt dieselbe Karte an derselben Stelle im DOM, nur ihre Klasse wechselt: Aufgeklappte
// Abschnitte, ein offenes Feld und was darin getippt ist, bleiben, und die Notiz wird nicht neu gelesen. Finger und Rad auf der
// großen Karte gibt `watchCards` nie an die Seite darunter. Ein anderer Tag ist eine neue Karte, sie beginnt klein.

const NO_NOTE = 'Noch kein Briefing für diesen Tag';
const LOADING = 'Briefing wird geladen';
const OFFLINE = 'Briefing offline nicht verfügbar';
const NOT_LOADED = 'Das Briefing konnte nicht geladen werden. Neuer Versuch, sobald das Netz da ist.';
const UNREADABLE = 'Das Briefing lässt sich nicht lesen und wird nicht verändert.';
const GONE = 'Die Zeile gibt es so nicht mehr. Dein Text steht unten zum Kopieren.';
/**
 * Der Hinweis, wenn ein Senden erst fertig wird, als sein Feld schon zu ist (etwa nach „Abbrechen“), und der Punkt fehlt: Die
 * Antwort steht nirgends.
 */
export const ANSWER_GONE = 'Den Punkt gibt es so nicht mehr, die Antwort wurde nicht geschrieben.';
const ERGAENZUNGEN = 'Ergänzungen';
/** Diese Abschnitte sind offen, wenn man die Seite öffnet. Alle anderen sind zugeklappt, ein Tipp auf die Überschrift klappt sie auf. */
const OPEN_AT_START = new Set(['Morgenbriefing (automatisch)', ERGAENZUNGEN]);
/** So lange bleibt ein Hinweis stehen, wenn ihn niemand wegtippt. */
const NOTICE_MS = 8000;
/** Arten von `input`, in die man keinen Text tippt: Kästchen, Schalter, Knöpfe und dergleichen. */
const NOT_TYPED = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'range', 'color', 'file']);

/** Ein Feld zum Tippen von Text: ein `textarea` oder ein `input`, das Text annimmt. */
const takesText = (target: EventTarget | null): boolean =>
  target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && !NOT_TYPED.has(target.type));

/**
 * `laden`: noch nicht gelesen. `bereit`: gelesen, die Notiz oder ihr Fehlen steht fest. `offline`: es gibt keine Kopie, und
 * GitHub ließ sich nicht fragen: Ob es die Notiz gibt, ist offen. `nichtGeladen`: das Lesen ist gescheitert (zum Beispiel ein
 * Serverfehler). `unlesbar`: die Notiz gibt es, aber sie lässt sich nicht lesen (kein UTF-8). In allen anderen Phasen als `bereit`
 * wird nichts geschrieben: Sonst entstünde neben einer Notiz, die man noch nicht sieht, eine zweite oder eine überschriebene.
 */
type Phase = 'laden' | 'bereit' | 'offline' | 'nichtGeladen' | 'unlesbar';
/**
 * Die Zeile in Bearbeitung: `source` ist die Zeile, wie die Bearbeitung sie kennt (damit nur genau diese Zeile geändert wird),
 * `saving` das laufende Speichern, `nr` die Nummer des Felds (wie bei `Answering`).
 */
type Editing = { line: number; source: string; saving: boolean; nr: number };
/**
 * Der Punkt, an dem geantwortet wird: `source` ist seine Zeile, wie die Karte sie kennt, `saving` das laufende Senden. `nr` zählt
 * die geöffneten Felder, Bearbeiten und Antworten zusammen: Daran erkennt ein Speichern oder Senden, ob sein Feld noch offen ist
 * (nach Abbrechen kann schon ein neues offen sein).
 */
type Answering = { line: number; source: string; saving: boolean; nr: number };

type State = {
  phase: Phase;
  /** Der Text der Notiz, wie die Karte ihn zeigt. `null`: Für den Tag gibt es keine Notiz (oder noch keine gelesen). */
  text: string | null;
  /** Hinweis und Fehler stehen unabhängig voneinander da, jedes mit eigener Uhr. */
  hinweis: Meldung | null;
  fehler: Meldung | null;
  editing: Editing | null;
  /** Das offene Antwortfeld. Bearbeiten und Antworten laufen nie gleichzeitig (sie teilen sich das Getippte, `draft`). */
  answering: Answering | null;
  /** Der Text einer Bearbeitung oder Antwort, deren Zeile es nicht mehr gibt. Er bleibt zum Kopieren stehen, bis jemand ihn schließt. */
  rescued: string | null;
  /**
   * Wohin der Fokus geht, sobald kein Feld mehr offen ist (wer mit der Tastatur arbeitet, bleibt bei der Zeile): auf den Stift der
   * Zeile `line` nach dem Bearbeiten (`stift`), auf die Sprechblase ihres Punkts nach dem Antworten (`antworten`), nach einer
   * Betra-Nr. ins nächste Feld für eine unter der Zeile, sonst auf die Karte (`betra`), gleich auf die Karte (`karte`). Nach
   * „Senden“ und „Löschen“ kommt die Zeile des Punkts mit (`source`): `line` zählt dann im geschriebenen Text, und der Fokus-Effekt
   * prüft im gezeigten Text, ob dort dieser Punkt steht.
   */
  focus: { line: number; ziel: 'stift' | 'antworten' | 'betra' | 'karte'; source?: string } | null;
  /** Wie viele Vorgänge laufen oder warten. */
  pending: number;
  /** Abschnitte, die jemand auf- oder zugeklappt hat, nach Überschrift. Was fehlt, gilt nach `OPEN_AT_START`. */
  open: Record<string, boolean>;
};

const START: State = { phase: 'laden', text: null, hinweis: null, fehler: null, editing: null, answering: null, rescued: null, focus: null, pending: 0, open: {} };

/**
 * Der Text ist neu (gelesen oder geschrieben): Eine offene Bearbeitung bleibt an ihrer Zeile, auch wenn die verrutscht ist.
 * Hat sich die Zeile geändert, gilt sie ab jetzt in ihrer neuen Fassung, und das Getippte bleibt im Feld (ein Hinweis sagt es).
 * Gibt es die Zeile nicht mehr, ist die Bearbeitung zu Ende, und was getippt war, bleibt zum Kopieren stehen. Ein offenes
 * Antwortfeld bleibt ebenso bei seinem Punkt (siehe `answerShown`).
 */
function shown(state: State, latest: string | null, draft: string): Partial<State> {
  const editing = state.editing;
  if (!editing) return state.answering ? answerShown(state.answering, latest, draft) : { text: latest };
  const found = relocate(latest, editing.source, editing.line);
  if (found === null) {
    const typed = draft.trim() !== '' && draft.trim() !== visibleText(editing.source);
    return typed
      ? { text: latest, editing: null, focus: null, rescued: draft, hinweis: { text: GONE } }
      : { text: latest, editing: null, focus: null, hinweis: { text: STALE_NOTICE } };
  }
  if (found.source !== editing.source) {
    return { text: latest, editing: { ...editing, line: found.line, source: found.source }, hinweis: { text: STALE_NOTICE } };
  }
  return { text: latest, editing: { ...editing, line: found.line } };
}

/**
 * `shown` für ein offenes Antwortfeld: Der Punkt wird gesucht wie beim Schreiben der Antwort (`findAnswerPoint`: dieselbe Zeile,
 * auch inzwischen abgehakt, sonst über `punkt:`, `ob:` oder `todo:`), und das Feld zieht mit ihm um, ohne Hinweis: Die Antwort
 * gehört weiter unter diesen Punkt. Gibt es ihn nicht mehr, geht das Feld zu, und was getippt war, bleibt zum Kopieren stehen.
 */
function answerShown(answering: Answering, latest: string | null, draft: string): Partial<State> {
  const found = findAnswerPoint(latest, answering.source, answering.line);
  if (found === null) {
    // Ohne Getipptes gibt es nichts zu retten, und der Hinweis verspricht keinen Text zum Kopieren (wie bei der Bearbeitung).
    return cleanAnswer(draft) !== null
      ? { text: latest, answering: null, rescued: draft, hinweis: { text: GONE } }
      : { text: latest, answering: null, hinweis: { text: STALE_NOTICE } };
  }
  return { text: latest, answering: { ...answering, line: found.line, source: found.source } };
}

/** Was ein Vorgang an der Notiz tut: den neuen Text, `'stale'` (die Zeile gibt es so nicht mehr) oder `null` (nichts zu tun). */
type Change = (latest: string | null) => { text: string } | 'stale' | null;
type Outcome = 'written' | 'nothing' | 'stale' | 'failed';

type Props = {
  engine: SyncEngine;
  day: Day;
  /** Ort und Größe auf der Seite. Ohne `rect` (Handy-Ansicht) hat die Karte keine feste Lage und keine Großansicht. */
  rect?: Rect;
};

export function BriefingCard({ engine, day, rect }: Props) {
  const path = dailyNotePath(day);
  // Das zweite Fenster eines Geräts liest die Notiz nur: Kästchen gesperrt, keine Stifte, kein Feld zum Ergänzen.
  const locked = engine.readOnly;
  const [state, setState] = useState<State>(START);
  // Der Zustand auch außerhalb des Zeichnens: Ein Vorgang, der auf die Platte wartet, liest und ändert ihn danach.
  const current = useRef(state);
  const gone = useRef(false);
  /** Bricht die offene Rückfrage „Antwort löschen?“ ab, wenn die Karte verschwindet (zurück-Wischen mitten in der Frage). */
  const askAbort = useRef<AbortController | null>(null);
  /** Der Punkt über der Antwort, die gerade gelöscht wird, mit seiner Zeile (im Vorgang bestimmt, im Text, auf den er wirkt). */
  const parentOfDeleted = useRef<{ line: number; source: string } | null>(null);
  /** Der Punkt, unter den die Antwort gerade geschrieben wird, mit seiner Zeile (im Vorgang bestimmt, im Text, in den sie kommt). */
  const pointOfAnswer = useRef<{ line: number; source: string } | null>(null);
  const root = useRef<HTMLElement>(null);
  /** Was im Eingabefeld der Bearbeitung oder der Antwort steht. Das Feld hält es selbst, die Karte erfährt es hier, ohne neu zu zeichnen. */
  const draft = useRef('');
  /** Die Nummer des zuletzt geöffneten Felds zum Bearbeiten oder Antworten (`Editing.nr`, `Answering.nr`). */
  const fieldCount = useRef(0);
  /**
   * Der Hörer, mit dem die Karte von geschriebenen Notizen erfährt (`onNoteWrite`). Was sie selbst schreibt, meldet sie allen
   * anderen, ihm nicht (`announceNoteWrite` mit `ausser`): Sie zeigt den neuen Stand schon, und ein zweites Lesen ließe einen
   * Haken, der gleich danach kommt, kurz umspringen.
   */
  const ownListener = useRef<((path: string) => void) | undefined>(undefined);
  /** Die Großansicht („Briefing durchgehen“) ist offen. */
  const [gross, setGross] = useState(false);

  const update = (patch: Partial<State> | ((now: State) => Partial<State>)) => {
    const next = { ...current.current, ...(typeof patch === 'function' ? patch(current.current) : patch) };
    current.current = next;
    if (!gone.current) setState(next);
  };

  /** Liest die Notiz neu und zeigt sie. Läuft nach allem, was schon wartet, damit es nie einen neueren Stand überholt. */
  const reload = () =>
    noteQueue(engine, path)(async () => {
      try {
        const { text, unknown } = await engine.lookup(path);
        update((now) => {
          // Ob es die Notiz gibt, ist offen: Was die Karte schon zeigt, bleibt.
          if (unknown) return now.phase === 'bereit' ? {} : { phase: 'offline', text: null, editing: null, answering: null };
          return { ...shown(now, text, draft.current), phase: 'bereit' };
        });
      } catch (error) {
        update((now) => {
          // Ein Text, der sich nicht lesen lässt (kein UTF-8), bleibt kaputt: Die Karte zeigt nichts davon und schreibt nichts.
          if (isNotUtf8(error)) return { phase: 'unlesbar', text: null, editing: null, answering: null };
          // Jeder andere Fehler (zum Beispiel ein Serverfehler) kann beim nächsten Mal gelingen. Was schon da ist, bleibt.
          return now.phase === 'bereit' ? {} : { phase: 'nichtGeladen' };
        });
      }
    });

  useEffect(() => {
    gone.current = false;
    void reload();
    // Ein anderes Gerät hat die Notiz geändert: neu lesen, ohne die Bearbeitung zu verlieren.
    const stop = engine.addRemoteChangeListener((paths) => {
      if (paths.some((changed) => normalizePath(changed) === path)) void reload();
    });
    // Das Fenster „Frag Claude“ hat in dieselbe Notiz geschrieben: ebenso neu lesen.
    const listener = (written: string) => written === path && void reload();
    ownListener.current = listener;
    const stopWrites = onNoteWrite(engine, listener);
    return () => {
      gone.current = true;
      askAbort.current?.abort();
      stop();
      stopWrites();
    };
    // `reload` hängt nur von `engine` und `path` ab.
  }, [engine, path]);

  // Konnte die Notiz nicht gelesen werden, wird es wieder versucht, sobald es Sinn hat: Das Netz ist zurück, die App kommt in
  // den Vordergrund, oder es sind drei Minuten vergangen. Ebenso, solange es für den Tag keine gibt: Früh am Morgen schreibt die
  // Routine sie erst noch. Eine kaputte Notiz wird nicht neu versucht, bis ein anderes Gerät sie ändert.
  const fehlt = state.phase === 'bereit' && state.text === null;
  useEffect(() => {
    if (!fehlt && state.phase !== 'offline' && state.phase !== 'nichtGeladen') return;
    return retryCues(() => void reload());
  }, [fehlt, state.phase, engine, path]);

  // Kommt die Notiz, während jemand im Feld „Ergänzen“ tippt, schiebt sie es in der Handy-Ansicht weit nach unten: Es kommt wieder ins
  // Bild. Steht nichts darin, bleibt die Karte, wie sie ist, und das Briefing beginnt oben.
  useLayoutEffect(() => {
    if (rect || fehlt) return;
    const feld = root.current?.querySelector<HTMLInputElement>('form.ergaenzen input[type="text"]:focus');
    if (feld?.value) feld.scrollIntoView?.({ block: 'center' });
  }, [fehlt]);

  // Wer mit der Tastatur bearbeitet oder geantwortet hat (Enter, Escape, Abbrechen), bleibt bei der Zeile, statt dass der Fokus ins
  // Leere fällt: auf dem Stift nach dem Bearbeiten, auf der Sprechblase nach dem Antworten (die Knöpfe haben die Klasse ihres
  // Ziels). Nach einer Betra-Nr. geht er ins nächste Feld für eine weiter unten in der Karte, bereit für die nächste Nummer, und
  // wie beim Erscheinen eines Felds kommt dessen Formular ins Bild. Gibt es keins mehr, geht er auf die Karte selbst. Das Ziel
  // 'karte' geht gleich auf die Karte (nach dem Löschen einer Antwort, deren Punkt die App nicht sicher findet: ihre `line` zählt
  // dann nicht, der Fokus landet nie auf einem anderen Punkt). Erst, wenn kein Feld mehr offen ist.
  //
  // Nach „Senden“ und „Löschen“ zählt `line` im geschriebenen Text. Den zeigt die Karte noch nicht, solange ein Vorgang dahinter
  // wartet (siehe `act`), und an `line` kann dann ein anderer Punkt stehen. Die Sprechblase bekommt den Fokus darum nur, wenn an
  // `line` im gezeigten Text dieser Punkt steht (`findAnswerPoint`, auch mit anderem Kästchen). Sonst wartet der Wunsch, bis
  // nichts mehr wartet, und geht dann auf die Karte, ebenso, wenn der Punkt keine Sprechblase hat.
  //
  // Ein wartender Wunsch verfällt, sobald ein Feld aufgeht (`onEdit`, `onAnswerStart`): Sonst ginge der Fokus nach dessen Ende,
  // auch wenn das Senden dort veraltet ist und keinen neuen Wunsch stellt, auf den früheren Punkt. Und kein Wunsch außer dem der
  // Betra-Nr. (die hat ihre eigene Wache) nimmt den Fokus aus einem Textfeld, in das man inzwischen gewechselt ist (zum Beispiel
  // „Ergänzung“ unten in der Karte): Der Wunsch verfällt, der Fokus bleibt dort. Der Wunsch nach einer Betra-Nr. entsteht gar nicht
  // erst, wenn beim Ende des Schreibens ein Feld offen ist (`onBetra`).
  useEffect(() => {
    const focus = state.focus;
    if (state.editing !== null || state.answering !== null || focus === null) return;
    if (focus.ziel !== 'betra') {
      const active = document.activeElement;
      if (active?.isConnected && takesText(active)) {
        update({ focus: null });
        return;
      }
    }
    if (focus.source !== undefined) {
      const here = findAnswerPoint(state.text, focus.source, focus.line)?.line === focus.line;
      if (!here && state.pending > 0) return;
      update({ focus: null });
      const card = root.current;
      if (!card) return;
      const target = here ? card.querySelector<HTMLElement>(`li[data-line="${focus.line}"] > .antworten`) : null;
      (target ?? card).focus({ preventScroll: true });
      return;
    }
    update({ focus: null });
    const card = root.current;
    if (!card) return;
    if (focus.ziel === 'karte') {
      card.focus({ preventScroll: true });
      return;
    }
    if (focus.ziel === 'betra') {
      // Das Schreiben kann dauern (`lookupFresh` fragt GitHub). Hat inzwischen ein anderes Eingabefeld als das, aus dem eingetragen
      // wurde, den Fokus, bleibt er dort: Sonst gingen die nächsten Tasten ins nächste Feld für eine Betra-Nr.
      const active = document.activeElement;
      const sent = card.querySelector(`li[data-line="${focus.line}"] > form.betra`);
      if ((active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && !sent?.contains(active)) return;
      const next = [...card.querySelectorAll<HTMLInputElement>('li[data-line] > form.betra input')].find(
        (input) => Number(input.closest('li')?.getAttribute('data-line')) > focus.line,
      );
      (next ?? card).focus({ preventScroll: true });
      next?.closest('form')?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    card.querySelector<HTMLElement>(`li[data-line="${focus.line}"] > .${focus.ziel}`)?.focus({ preventScroll: true });
  }, [state.editing, state.answering, state.focus, state.text, state.pending]);

  // Hinweis und Fehler verschwinden von selbst, jedes nach seiner eigenen Uhr.
  useEffect(() => {
    if (!state.hinweis) return;
    const timer = setTimeout(() => update({ hinweis: null }), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [state.hinweis]);
  useEffect(() => {
    if (!state.fehler) return;
    const timer = setTimeout(() => update({ fehler: null }), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [state.fehler]);

  // Escape in einer Rückfrage (<dialog>) gehört der Rückfrage: Sie antwortet mit „nein“, die Großansicht bleibt offen.
  // Escape schließt die Großansicht, wo auch immer der Fokus steht, außer in einem Feld zum Tippen: Dort gehört Escape dem Feld (in
  // der Bearbeitung verwirft es das Getippte). Ein Kästchen, das man mit der Maus angeklickt hat, behält den Fokus: Dort schließt
  // Escape wie überall. Hat schon jemand anderes Escape verbraucht, bleibt sie offen. Zuletzt dran: Die Großansicht hört an `window`, nach
  // `document`, wo Füllfeder-Fenster und Ring (liegen über ihr) Escape zuerst verbrauchen.
  useEffect(() => {
    if (!gross) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || takesText(e.target)) return;
      if (e.target instanceof Element && e.target.closest('dialog')) return;
      e.preventDefault();
      setGross(false);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [gross]);

  /**
   * Ein Vorgang an der Notiz. Er läuft in der Warteschlange und liest zuerst den neuesten Text (`lookupFresh`: von GitHub, wenn
   * der letzte Blick dort länger als 30 Sekunden her ist). `change` bekommt ihn und liefert den neuen Text, `'stale'` (die Zeile
   * gibt es so nicht mehr: nichts schreiben, den neuen Stand zeigen und es sagen) oder `null` (nichts zu tun). `after` sagt, was
   * nach dem Schreiben sonst noch anders ist (es bekommt den Zustand von dann). `saves`: Der Vorgang speichert die Bearbeitung mit
   * dieser Nummer (`Editing.nr`). Danach ist ihr Speichern zu Ende, wie es auch ausgeht, ein anderes Feld bleibt, wie es ist.
   * Scheitert etwas, steht danach wieder da, was wirklich in der Notiz ist.
   */
  const act = (change: Change, o: { after?: (now: State) => Partial<State>; saves?: number } = {}): Promise<Outcome> => {
    update((now) => ({ pending: now.pending + 1, hinweis: null, fehler: null }));
    return noteQueue(engine, path)(async (): Promise<Outcome> => {
      try {
        const { text: latest, unknown } = await engine.lookupFresh(path);
        if (unknown) {
          // Ob es die Notiz gibt, ist offen (kein Netz): Nichts schreiben, sonst entstünde neben ihr eine zweite.
          update({ hinweis: { text: OFFLINE } });
          return 'failed';
        }
        const result = change(latest);
        if (result === 'stale') {
          update((now) => {
            const patch = shown(now, latest, draft.current);
            return { ...patch, hinweis: patch.hinweis ?? { text: STALE_NOTICE } };
          });
          return 'stale';
        }
        if (result === null) {
          update((now) => shown(now, latest, draft.current));
          return 'nothing';
        }
        await engine.write(path, result.text, 'md');
        update((now) => {
          const patch = o.after?.(now) ?? {};
          // Wartet noch ein Vorgang hinter diesem, zeigt die Karte schon dessen Haken: Den Stand dieses Vorgangs zu zeigen ließe
          // ihn kurz zurückspringen. Der letzte Vorgang zeigt den Stand der Notiz.
          return now.pending > 1 ? patch : { ...patch, ...shown({ ...now, ...patch }, result.text, draft.current) };
        });
        return 'written';
      } catch {
        // Unklar, was geschrieben ist: neu lesen und zeigen, was wirklich da ist.
        try {
          const { text: latest, unknown } = await engine.lookup(path);
          update((now) => ({ ...(unknown ? {} : shown(now, latest, draft.current)), fehler: { text: FAILED } }));
        } catch {
          update({ fehler: { text: FAILED } });
        }
        return 'failed';
      } finally {
        update((now) => ({
          pending: now.pending - 1,
          ...(o.saves !== undefined && now.editing?.nr === o.saves && now.editing.saving ? { editing: { ...now.editing, saving: false } } : {}),
        }));
      }
    });
  };

  const ready = state.phase === 'bereit';

  const onToggle = (line: number, source: string) => {
    const now = current.current;
    if (now.phase !== 'bereit' || locked) {
      update({}); // das Kästchen hat sich unter dem Finger gedreht: neu zeichnen, damit es wieder zeigt, was in der Notiz steht
      return;
    }
    // Das Kästchen zeigt den neuen Stand sofort. Ob er stimmt, entscheidet der neueste Text (siehe `act`).
    const optimistic = now.text === null ? null : tickLine(now.text, line, source);
    if (optimistic?.ok) update({ text: optimistic.text });
    void act((latest) => {
      const result = tickLine(latest, line, source);
      return result.ok ? { text: result.text } : 'stale';
    }).then((outcome) => {
      // Derselbe Haken in der Liste der offenen Punkte, in der Reihenfolge der Tipps. Die Karte wartet nicht darauf und sagt nicht,
      // was daraus wird: Der Routine genügt der Haken im Briefing.
      const punkt = punktOf(source);
      if (outcome === 'written' && punkt !== null) void setzeInListe(engine, punkt, { erledigt: parseItem(source)?.box === ' ' });
    });
  };

  const onEdit = (line: number, source: string) => {
    const now = current.current;
    // Während ein Antwortfeld offen ist, wird nicht bearbeitet: Beide teilen sich das Getippte (`draft`).
    if (locked || now.phase !== 'bereit' || now.editing || now.answering) return;
    draft.current = visibleText(source);
    fieldCount.current += 1;
    update({ editing: { line, source, saving: false, nr: fieldCount.current }, focus: null, hinweis: null, fehler: null });
  };

  const onDraft = (text: string) => {
    draft.current = text;
  };

  const onCancel = () => update((now) => ({ editing: null, focus: now.editing ? { line: now.editing.line, ziel: 'stift' } : null }));

  /**
   * Fragt „Antwort löschen?“ für das Feld mit der Nummer `nr`, dessen Text geleert wurde. `asked` ist die Antwortzeile, wie das Feld
   * sie beim Fragen kennt. „Abbrechen“ lässt das Feld leer offen und gibt ihm den Fokus zurück (der Dialog gibt ihn sonst an den
   * Knopf, von dem man kam). „Löschen“ nimmt die Zeile in der Warteschlange aus der Notiz (`deleteAnswerLine`, wie jede Änderung
   * vom neuesten Text aus). Während der Frage kann sich das Feld geändert haben: Ist es nicht mehr dasselbe, passiert nichts. Wurde
   * die Antwort inzwischen woanders umgeschrieben, wird nichts gelöscht, das Feld bleibt leer offen, und die Karte sagt es. Nur
   * verrutscht darf sie sein: Dann wird sie an ihrer neuen Stelle gelöscht. Der Fokus geht danach auf die Sprechblase des Punkts
   * darüber, wenn das Feld noch dasselbe ist (findet die App den Punkt nicht sicher oder hat er keine Sprechblase, auf die Karte).
   */
  const onDelete = async (nr: number, asked: string) => {
    // Es ist schon eine Frage offen: keine zweite. `askAbort` kennt nur eine, die andere bliebe beim Verlassen der Karte stehen.
    if (askAbort.current !== null) return;
    const controller = new AbortController();
    askAbort.current = controller;
    let yes = false;
    let failed = false;
    try {
      yes = await confirmDialog({ frage: 'Antwort löschen?', ja: 'Löschen', signal: controller.signal });
    } catch {
      // Die Frage ließ sich nicht öffnen: Das gilt wie „Abbrechen“, nichts wird gelöscht, und die Karte sagt es.
      failed = true;
    } finally {
      // Die Sperre wird in jedem Fall frei, sonst ginge nie wieder eine Frage auf.
      if (askAbort.current === controller) askAbort.current = null;
    }
    if (gone.current) return;
    const editing = current.current.editing;
    if (!editing || editing.nr !== nr) return;
    if (!yes) {
      if (failed) update({ fehler: { text: FAILED } });
      root.current?.querySelector<HTMLElement>('form.bearbeiten input, form.bearbeiten textarea')?.focus({ preventScroll: true });
      return;
    }
    if (editing.saving) return;
    // Gelöscht wird nur die Antwort, die beim Fragen im Feld stand: Hat sich ihr Text geändert, sagt es die Karte.
    if (editing.source !== asked) {
      update({ hinweis: { text: STALE_NOTICE } });
      return;
    }
    const { line, source } = editing;
    update({ editing: { ...editing, saving: true } });
    void act(
      (latest) => {
        const result = deleteAnswerLine(latest, line, source);
        if (!result.ok || latest === null) return 'stale';
        // Der Punkt steht über der Antwort: Er behält seine Zeile, auch im geschriebenen Text.
        const parent = answerParentLine(latest, line);
        parentOfDeleted.current = parent === null ? null : { line: parent, source: latest.split('\n')[parent] };
        return { text: result.text };
      },
      {
        after: (later) => {
          if (later.editing?.nr !== nr) return {};
          const parent = parentOfDeleted.current;
          return {
            editing: null,
            focus: parent === null ? { line, ziel: 'karte' as const } : { line: parent.line, source: parent.source, ziel: 'antworten' as const },
          };
        },
        saves: nr,
      },
    );
  };

  /**
   * Speichert die Bearbeitung, in der Warteschlange wie jede Änderung. Ist sie geschrieben, geht das Feld zu. Das alles betrifft nur
   * das Feld, aus dem gespeichert wurde: Hat jemand während des Speicherns abgebrochen und ein neues Feld geöffnet (Bearbeiten oder
   * Antworten), bleibt das neue, wie es ist (das Speichern selbst läuft zu Ende, es lässt sich nicht zurückholen).
   */
  const onSave = (text: string) => {
    const now = current.current;
    const editing = now.editing;
    if (locked || !editing || editing.saving || now.phase !== 'bereit') return;
    // Ohne sichtbaren Text bliebe von der Zeile nichts. Gelöscht wird nur eine noch nicht verarbeitete Antwort, und erst nach der
    // Rückfrage (`onDelete`). Bei allem anderen bleibt das Feld offen.
    if (text.replace(/%%/g, '').trim() === '') {
      if (isDeletableAnswer(editing.source)) void onDelete(editing.nr, editing.source);
      return;
    }
    const focus: State['focus'] = { line: editing.line, ziel: 'stift' };
    // Unverändert: Es gibt nichts zu schreiben, und die Zeile bliebe nicht einmal Byte für Byte gleich (Marker wandern ans Ende).
    if (text.trim() === visibleText(editing.source)) {
      update({ editing: null, focus });
      return;
    }
    update({ editing: { ...editing, saving: true }, focus });
    void act(
      (latest) => {
        const result = editLine(latest, editing.line, editing.source, text);
        return result.ok ? { text: result.text } : 'stale';
      },
      { after: (later) => (later.editing?.nr === editing.nr ? { editing: null } : {}), saves: editing.nr },
    );
  };

  /**
   * Trägt die Betra-Nr. an einer Erinnerung „Betra anmelden“ ein, in der Warteschlange wie jede Änderung. Hat sich die Zeile
   * inzwischen geändert, findet `setBetraLine` sie an ihrer Sperre. Gibt es sie nicht mehr, wird nichts geschrieben, und die Karte
   * sagt es. Steht die Nummer schon so da, gibt es nichts zu schreiben. Ist sie geschrieben, geht der Fokus ins nächste Feld für
   * eine Betra-Nr. (siehe den Fokus-Effekt), außer inzwischen ist ein Feld zum Antworten oder Bearbeiten offen: Dann bleibt er, wo
   * er ist, auch nachdem das Feld zugeht.
   */
  const onBetra = (line: number, source: string, nummer: string) => {
    if (locked || current.current.phase !== 'bereit') return;
    void act(
      (latest) => {
        const result = setBetraLine(latest, line, source, nummer);
        if (!result.ok) return 'stale';
        return result.text === latest ? null : { text: result.text };
      },
      { after: (later) => (later.editing !== null || later.answering !== null ? {} : { focus: { line, ziel: 'betra' } }) },
    ).then((outcome) => {
      if (outcome === 'written') announceNoteWrite(engine, path, ownListener.current);
    });
  };

  /** Öffnet das Antwortfeld unter dem Punkt, dessen Sprechblase man angetippt hat. Es beginnt leer. */
  const onAnswerStart = (line: number, source: string) => {
    const now = current.current;
    if (locked || now.phase !== 'bereit' || now.editing || now.answering) return;
    draft.current = '';
    fieldCount.current += 1;
    update({ answering: { line, source, saving: false, nr: fieldCount.current }, focus: null, hinweis: null, fehler: null });
  };

  const onAnswerCancel = () =>
    update((now) => ({ answering: null, focus: now.answering ? { line: now.answering.line, ziel: 'antworten' } : null }));

  /**
   * Schreibt die Antwort unter den Punkt, in der Warteschlange wie jede Änderung (`answerLine`: mit dem heutigen Tag, hinter die
   * Zeilen, die schon darunter stehen). `true`, wenn sie in der Notiz steht: Dann geht das Feld zu, und der Fokus kommt auf die
   * Sprechblase des Punkts, zu dem die Antwort geschrieben wurde (seine Zeile in der Notiz, in die geschrieben wird, nicht die, an
   * der das Feld aufging: darüber kann inzwischen eine Zeile dazugekommen sein), oder auf die Karte, wenn die App den Punkt nicht
   * sicher findet (siehe den Fokus-Effekt). Ohne sichtbaren Text passiert nichts, und das Feld bleibt offen. Gibt es den Punkt
   * nicht mehr, wird nichts geschrieben, das Feld geht zu, und der Text bleibt zum Kopieren stehen. Ließ sich nichts schreiben
   * (etwa ohne Netz), bleibt das Feld mit dem Text offen für einen neuen Versuch. Das alles betrifft nur das Feld, aus dem
   * gesendet wurde: Hat jemand während des Sendens abgebrochen und ein neues Feld geöffnet, bleibt das neue, wie es ist (das
   * Senden selbst läuft zu Ende, es lässt sich nicht zurückholen). Fehlt dann der Punkt, sagt die Karte, dass die Antwort nicht
   * geschrieben wurde.
   */
  const onAnswer = async (text: string): Promise<boolean> => {
    const now = current.current;
    const a = now.answering;
    if (locked || !a || a.saving || now.phase !== 'bereit' || cleanAnswer(text) === null) return false;
    update({ answering: { ...a, saving: true } });
    /** Das Feld, aus dem gesendet wurde, ist noch offen. */
    const sending = (later: State) => later.answering?.nr === a.nr;
    const outcome = await act(
      (latest) => {
        const result = answerLine(latest, a.line, a.source, text, todayVienna());
        if (!result.ok) return 'stale';
        // `answerLine` fügt unter dem Punkt ein: Er behält seine Zeile.
        pointOfAnswer.current = findAnswerPoint(latest, a.source, a.line);
        return { text: result.text };
      },
      {
        after: (later) => {
          if (!later.answering || !sending(later)) return {};
          const point = pointOfAnswer.current;
          return {
            answering: null,
            focus: point === null ? { line: a.line, ziel: 'karte' as const } : { line: point.line, source: point.source, ziel: 'antworten' as const },
          };
        },
      },
    );
    if (outcome === 'written') {
      announceNoteWrite(engine, path, ownListener.current);
      return true;
    }
    if (outcome === 'stale') {
      update((later) => {
        if (sending(later)) return { answering: null, rescued: text, hinweis: { text: GONE } };
        // Das Feld ist schon zu (abgebrochen, oder der neueste Stand hat es geschlossen). Der Hinweis „Die Zeile hat sich geändert“
        // träfe nicht zu: Die Antwort steht nirgends, auch nicht zum Kopieren. Steht schon Text zum Kopieren da, bleibt sein Hinweis.
        return later.hinweis?.text === STALE_NOTICE ? { hinweis: { text: ANSWER_GONE } } : {};
      });
      return false;
    }
    update((later) => (later.answering && sending(later) ? { answering: { ...later.answering, saving: false } } : {}));
    return false;
  };

  /** Ergänzt die Notiz. `true`, wenn der Eintrag in der Notiz steht. */
  const onAdd = async (wanted: string, asTask: boolean): Promise<boolean> => {
    const now = current.current;
    if (locked || now.phase !== 'bereit' || now.pending > 0) return false;
    // Ohne sichtbaren Text gibt es nichts zu ergänzen, und es entsteht auch keine Notiz.
    if (wanted.replace(/%%/g, '').trim() === '') return false;
    const outcome = await act(
      (latest) => {
        const next = addToNote(latest, day, wanted, asTask);
        return next === null ? null : { text: next };
      },
      // Der Eintrag soll zu sehen sein, auch in einem zugeklappten Abschnitt.
      { after: () => ({ open: { ...current.current.open, [ERGAENZUNGEN]: true } }) },
    );
    return outcome === 'written';
  };

  const toggleSection = (heading: string) =>
    update((now) => ({ open: { ...now.open, [heading]: !(now.open[heading] ?? OPEN_AT_START.has(heading)) } }));

  // Die Handler, die die Notiz kennt, bleiben dieselben Funktionen: So ändert sich ihr Kontext nur, wenn sich wirklich etwas ändert.
  const api = useRef({ onToggle, onEdit, onSave, onCancel, onBetra, onAnswerStart, onAnswer, onAnswerCancel });
  api.current = { onToggle, onEdit, onSave, onCancel, onBetra, onAnswerStart, onAnswer, onAnswerCancel };
  const handlers = useMemo(
    () => ({
      onToggle: (line: number, source: string) => api.current.onToggle(line, source),
      onEdit: (line: number, source: string) => api.current.onEdit(line, source),
      onDraft,
      onSave: (text: string) => api.current.onSave(text),
      onCancel: () => api.current.onCancel(),
      onBetra: (line: number, source: string, nummer: string) => api.current.onBetra(line, source, nummer),
      onAnswerStart: (line: number, source: string) => api.current.onAnswerStart(line, source),
      onAnswer: (text: string) => api.current.onAnswer(text),
      onAnswerCancel: () => api.current.onAnswerCancel(),
    }),
    [],
  );

  const lines = useMemo(() => state.text?.split('\n') ?? [], [state.text]);
  // Jeder Abschnitt der Notiz als Überschrift, die man antippt, und sein Inhalt, solange er offen ist.
  const sections = useMemo(() => (state.text === null ? [] : parseSections(state.text)), [state.text]);
  const html = useMemo(() => {
    if (state.text === null) return { intro: '', parts: [] as string[] };
    const text = state.text;
    const first = sections[0]?.start ?? lines.length;
    // Vor dem ersten Abschnitt steht der Titel mit dem Tag: Den zeigt die Seite schon. Nur anderer Inhalt dort erscheint.
    const intro = renderNote(text, { start: 0, end: first }).replace(/<h1>.*?<\/h1>/g, '');
    const parts = sections.map((section) => {
      const isOpen = state.open[section.heading] ?? OPEN_AT_START.has(section.heading);
      return isOpen ? renderNote(text, { start: section.start + 1, end: section.end }) : '';
    });
    return { intro: intro.trim() === '' ? '' : intro, parts };
  }, [state.text, state.open, sections, lines.length]);

  // Die Bauteile der Notiz entstehen nur neu, wenn sich Text, Abschnitte, die Bearbeitung oder das Antwortfeld ändern. Das
  // Getippte gehört nicht dazu (es steht im Feld selbst): Sonst würde bei jedem Zeichen die ganze Notiz neu zerlegt.
  const editing = state.editing;
  const noteEditing = useMemo(() => (editing ? { line: editing.line, saving: editing.saving } : null), [editing?.line, editing?.saving]);
  const answering = state.answering;
  const noteAnswering = useMemo(() => (answering ? { line: answering.line, saving: answering.saving } : null), [answering?.line, answering?.saving]);
  const context = useMemo<NoteContext>(
    () => ({ lines, editing: noteEditing, answering: noteAnswering, draft, readOnly: locked, ...handlers }),
    [lines, noteEditing, noteAnswering, locked, handlers],
  );
  const intro = useMemo(() => (html.intro === '' ? null : noteToVNodes(html.intro, context)), [html.intro, context]);
  const bodies = useMemo(() => html.parts.map((part) => (part === '' ? null : noteToVNodes(part, context))), [html.parts, context]);

  const busy = state.phase === 'laden' || state.pending > 0;
  const empty = ready && state.text === null;
  const nothing = state.text !== null && html.intro === '' && sections.length === 0;

  return (
    // Groß hat die Karte keinen Ort auf der Seite: Sie füllt den Rahmen der Karten (app.css). Nach der letzten Betra-Nr. nimmt sie
    // selbst den Fokus (`tabIndex` -1: Die Tabulatortaste hält nicht an ihr).
    <section
      ref={root}
      tabIndex={-1}
      class={gross ? 'karte briefing gross' : rect ? 'karte briefing' : 'karte briefing handy'}
      aria-label="Morgenbriefing"
      aria-busy={busy}
      style={gross || !rect ? undefined : cardStyle(rect)}
    >
      {/* Oben rechts, im Fluss der Karte vor dem Inhalt: So liegt nichts unter ihm. */}
      {rect && (
        <button type="button" class="knopf durchgehen" onClick={() => setGross((on) => !on)}>
          {gross ? 'Fertig' : 'Briefing durchgehen'}
        </button>
      )}
      <div class="karten-inhalt">
        {state.phase === 'laden' && <p class="leer">{LOADING}</p>}
        {state.phase === 'offline' && <p class="leer">{OFFLINE}</p>}
        {state.phase === 'nichtGeladen' && <p class="leer">{NOT_LOADED}</p>}
        {state.phase === 'unlesbar' && <p class="leer">{UNREADABLE}</p>}
        {empty && <p class="leer">{NO_NOTE}</p>}
        {nothing && <p class="leer">Noch keine Einträge</p>}
        {intro !== null && <div class="vorspann">{intro}</div>}
        {sections.map((section, index) => {
          const isOpen = state.open[section.heading] ?? OPEN_AT_START.has(section.heading);
          return (
            <Fragment key={`${section.heading}#${sections.slice(0, index).filter((other) => other.heading === section.heading).length}`}>
              <h4 class="abschnitt">
                <button type="button" aria-expanded={isOpen} onClick={() => toggleSection(section.heading)}>
                  <span class="abschnitt-pfeil" aria-hidden="true">
                    {isOpen ? '▾' : '▸'}
                  </span>
                  <span>{section.heading}</span>
                </button>
              </h4>
              {isOpen && <div class="abschnitt-inhalt">{bodies[index]}</div>}
            </Fragment>
          );
        })}
      </div>
      <KartenHinweise hinweis={state.hinweis} fehler={state.fehler} />
      {state.rescued !== null && (
        <div class="gerettet">
          <label>
            <span>Dein Text</span>
            <textarea readOnly rows={2} value={state.rescued} />
          </label>
          <button type="button" class="knopf" onClick={() => update({ rescued: null })}>
            Schließen
          </button>
        </div>
      )}
      {!locked && <AddForm ready={ready} busy={state.pending > 0} onAdd={onAdd} />}
    </section>
  );
}
