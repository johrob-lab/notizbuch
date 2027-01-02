import { h, type ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { answerState, BETRA_FALSCH, betraNummer, betraOf, canAnswer, sperreOf } from '../lib/briefingEdit';
import { isValidDay } from '../lib/dates';
import { isAnswerOrHint, isItemLine, parseItem, visibleText } from '../lib/dailyNote';
import { ROT_CLOSE, ROT_OPEN } from '../lib/markdown';
import { schluckeDoppeltipp } from './pointerBits';
import { leseAdresse } from './router';
import { Icon } from './Toolbar';

// Die Tagesnotiz als Bauteile der Karte „Morgenbriefing“. Der Renderer (`renderNote`) liefert HTML mit Zeilennummern. Hier
// wird daraus kein Markup übernommen, sondern ein Baum aus Bauteilen: Nur bekannte Elemente kommen durch, ohne ihre Attribute,
// und Kästchen, Stift und Sprechblase sind echte Elemente mit eigenen Handlern. Die Notiz enthält Text aus Mails und Kalendern,
// daraus darf nie etwas mit Wirkung werden (Skripte, Bilder, Formulare, Handler, Stile).

/**
 * Was die Bauteile von der Karte brauchen. Die Karte baut die Bauteile nur neu, wenn sich Text, Abschnitte, `editing` oder
 * `answering` ändern, nicht bei jedem Zeichen im Eingabefeld: Was dort getippt wird, steht im Feld selbst (`FieldForm`), nicht hier.
 */
export type NoteContext = {
  /** Die Zeilen der Notiz, wie sie in der Datei stehen (mit Markern): Das `data-line` des HTML zählt in ihnen. */
  lines: string[];
  /** Die Zeile, die gerade bearbeitet wird. `saving`: Das Speichern läuft, ein zweites „Speichern“ tut nichts. */
  editing: { line: number; saving: boolean } | null;
  /** Der Punkt, an dem gerade geantwortet wird. `saving`: Das Senden läuft, ein zweites „Senden“ tut nichts. */
  answering: { line: number; saving: boolean } | null;
  /**
   * Der Text im Eingabefeld (Bearbeiten oder Antworten, nie beides zugleich). Das Feld beginnt damit, wenn es erscheint, und
   * meldet jede Änderung (`onDraft`) hierher zurück.
   */
  draft: { current: string };
  /** Die Notiz wird nur gezeigt (das zweite Fenster eines Geräts): Die Kästchen sind gesperrt, und es gibt keine Stifte und Sprechblasen. */
  readOnly?: boolean;
  /** Ein Kästchen wurde angetippt: die Zeile und die Quellzeile, wie sie gezeigt wurde. */
  onToggle(line: number, source: string): void;
  /** Ein Stift wurde angetippt. */
  onEdit(line: number, source: string): void;
  /** Im Eingabefeld wurde getippt. */
  onDraft(text: string): void;
  /** Enter oder „Speichern“, mit dem Text im Feld. */
  onSave(text: string): void;
  /** Escape (im Feld oder auf seinen Knöpfen) oder „Abbrechen“. */
  onCancel(): void;
  /** „Eintragen“ an einer Erinnerung „Betra anmelden“: die Zeile, die Quellzeile, wie sie gezeigt wurde, und die geprüfte Betra-Nr. */
  onBetra(line: number, source: string, nummer: string): void;
  /** Eine Sprechblase wurde angetippt: die Zeile und die Quellzeile des Punkts, wie sie gezeigt wurde. */
  onAnswerStart(line: number, source: string): void;
  /** Enter oder „Senden“ im Antwortfeld, mit dem Text im Feld. `true`, wenn die Antwort in der Notiz steht. */
  onAnswer(text: string): Promise<boolean>;
  /** Escape (im Antwortfeld oder auf seinen Knöpfen) oder „Abbrechen“ im Antwortfeld. */
  onAnswerCancel(): void;
};

/** Diese Elemente kommen so durch, ohne Attribute. */
const PLAIN = new Set(['p', 'ul', 'ol', 'blockquote', 'pre', 'code', 'em', 'strong', 'b', 'i', 's', 'del', 'mark', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'br', 'hr']);
/** Diese Elemente fallen samt Inhalt weg. Alles andere Unbekannte fällt weg, sein Text bleibt. */
const DROPPED = new Set([
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'img',
  'picture',
  'source',
  'video',
  'audio',
  'track',
  'canvas',
  'svg',
  'math',
  'link',
  'meta',
  'base',
  'head',
  'title',
  'template',
  'noscript',
  'textarea',
  'select',
  'option',
  'optgroup',
  'datalist',
  'button',
  'input',
  'dialog',
  'map',
  'area',
]);
/** Zwischen diesen Elementen ist Leerraum nur Zeilenumbruch im Text. */
const STRUCTURE = new Set(['ul', 'ol', 'table', 'thead', 'tbody', 'tr']);
/** Diese Elemente beenden den Text eines Listenpunkts: Was danach kommt, ist Untergliederung. */
const BLOCKS = new Set(['ul', 'ol', 'p', 'blockquote', 'pre', 'table', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

/** Ob eine Adresse in die Liste der offenen Punkte führt, mit oder ohne Thema. */
const isTodos = (href: string | null): boolean => href !== null && leseAdresse(href)?.view === 'todos';

/** Wohin ein Link führen darf: auf einen Tag der App, in die Liste der offenen Punkte oder ins Netz. Alles andere ist nur Text. */
function linkOf(href: string | null): { href: string; external: boolean } | null {
  if (href === null) return null;
  const day = /^#\/tag\/(\d{4}-\d{2}-\d{2})$/.exec(href)?.[1];
  if (day !== undefined) return isValidDay(day) ? { href, external: false } : null;
  if (isTodos(href)) return { href, external: false };
  return /^https?:\/\/[^\s]+$/i.test(href) ? { href, external: true } : null;
}

/**
 * Setzt den Cursor ans Ende, wenn das Feld erscheint, und holt das ganze Formular ins Bild (auch „Speichern“ und „Abbrechen“
 * unter dem Feld). Eine feste Funktion: Sie läuft nur beim Einsetzen, nicht bei jedem Zeichnen.
 */
function focusAtEnd(el: HTMLInputElement | null): void {
  if (!el) return;
  el.focus({ preventScroll: true });
  const end = el.value.length;
  el.setSelectionRange(end, end);
  el.closest('form')?.scrollIntoView?.({ block: 'nearest' });
}

/** Was die beiden Arten des Felds unterscheidet: Klasse, Name, Platzhalter (nur beim Antworten), Knopf und die Taste der Bildschirmtastatur. */
const FIELD = {
  bearbeiten: { klasse: 'bearbeiten', name: 'Text bearbeiten', platzhalter: undefined, knopf: 'Speichern', taste: 'done' },
  antworten: { klasse: 'antwort-feld', name: 'Antwort', platzhalter: 'Antwort', knopf: 'Senden', taste: 'send' },
} as const;

/**
 * Das Eingabefeld zum Bearbeiten einer Zeile (an der Stelle ihres Texts) und zum Antworten unter einem Punkt (in einer eigenen
 * Zeile unter ihm), ein Bauteil für beides. Es hält den Text selbst, damit bei jedem Zeichen nur dieses Feld neu gezeichnet wird und
 * nicht die ganze Notiz, und meldet jedes Zeichen an die Karte (`onDraft`): Verschwindet die Zeile, bleibt der Text so zum Kopieren
 * stehen. Es beginnt mit dem Text, den die Karte kennt (`ctx.draft`: beim Bearbeiten der Text der Zeile, beim Antworten leer), auch
 * wenn es neu erscheint, weil die Zeile an eine andere Stelle gerückt ist. Escape gehört dem Feld, auch auf seinen Knöpfen: Es
 * bricht nur das Feld ab (die Karte lässt ein verbrauchtes Escape und eines aus einem Feld zum Tippen liegen, die Großansicht
 * bleibt offen).
 */
function FieldForm({ ctx, art, saving }: { ctx: NoteContext; art: 'bearbeiten' | 'antworten'; saving: boolean }) {
  const [text, setText] = useState(() => ctx.draft.current);
  // Gespeichert oder gesendet wird, was zuletzt getippt wurde, auch wenn das Feld es noch nicht gezeichnet hat.
  const typed = useRef(text);
  const field = FIELD[art];
  const cancel = () => (art === 'bearbeiten' ? ctx.onCancel() : ctx.onAnswerCancel());
  return (
    <form
      class={field.klasse}
      onSubmit={(e) => {
        e.preventDefault();
        if (art === 'bearbeiten') ctx.onSave(typed.current);
        else void ctx.onAnswer(typed.current);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        cancel();
      }}
    >
      <input
        type="text"
        aria-label={field.name}
        placeholder={field.platzhalter}
        value={text}
        autoComplete="off"
        enterKeyHint={field.taste}
        ref={focusAtEnd}
        onInput={(e) => {
          typed.current = e.currentTarget.value;
          setText(e.currentTarget.value);
          ctx.onDraft(e.currentTarget.value);
        }}
      />
      <button type="submit" class="knopf" disabled={saving}>
        {field.knopf}
      </button>
      <button type="button" class="knopf" onClick={() => cancel()}>
        Abbrechen
      </button>
    </form>
  );
}

/** Der Text einer Zeile ohne das Markup für Fett, Gelb und Rot, zum Beispiel für den Namen eines Felds. */
function withoutMarkup(text: string): string {
  return text.replaceAll('**', '').replaceAll('==', '').replaceAll(ROT_OPEN, '').replaceAll(ROT_CLOSE, '');
}

/**
 * Das Feld für die Betra-Nr. an einer Erinnerung „Betra anmelden“. Es hält den Text selbst (wie `FieldForm`), damit beim Tippen
 * nur dieses Feld neu gezeichnet wird. „Eintragen“ prüft, was im Feld steht (`betraNummer`): Ist es keine Betra-Nr., sagt es
 * das Formular, und es wird nichts geschrieben. Der Hinweis bleibt im Baum, auch leer: Eine Meldung, die erst später erscheint,
 * liest die Sprachausgabe nur dann vor.
 */
function BetraForm({ ctx, line, source, name }: { ctx: NoteContext; line: number; source: string; name: string }) {
  const [text, setText] = useState('');
  // Eingetragen wird, was zuletzt getippt wurde, auch wenn das Feld es noch nicht gezeichnet hat.
  const typed = useRef('');
  const [falsch, setFalsch] = useState(false);
  return (
    <form
      class="betra"
      onSubmit={(e) => {
        e.preventDefault();
        const nummer = betraNummer(typed.current);
        setFalsch(nummer === null);
        if (nummer !== null) ctx.onBetra(line, source, nummer);
      }}
    >
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label={`Betra-Nr. für ${name}`}
        aria-invalid={falsch}
        placeholder="Betra-Nr."
        value={text}
        onInput={(e) => {
          typed.current = e.currentTarget.value;
          setText(e.currentTarget.value);
        }}
      />
      <button type="submit" class="knopf">
        Eintragen
      </button>
      <span class="betra-hinweis" role="alert">
        {falsch ? BETRA_FALSCH : ''}
      </span>
    </form>
  );
}

function isElement(node: Node): node is Element {
  return node.nodeType === 1;
}

/** Die Knoten als Bauteile. In Listen und Tabellen ist Leerraum zwischen den Elementen nur Zeilenumbruch im Text. */
function convertNodes(nodes: Node[], ctx: NoteContext, structural: boolean): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  for (const node of nodes) {
    if (node.nodeType === 3) {
      const text = node.nodeValue ?? '';
      if (!(structural && text.trim() === '')) out.push(text);
    } else if (isElement(node)) {
      out.push(convert(node, ctx));
    }
  }
  return out;
}

function children(parent: ParentNode, ctx: NoteContext): ComponentChildren[] {
  return convertNodes(Array.from(parent.childNodes), ctx, parent instanceof Element && STRUCTURE.has(parent.localName));
}

/**
 * Die Themenzeile des Morgenbriefings: ein Absatz nur aus Links in die Liste der offenen Punkte, getrennt durch ` · `, davor höchstens
 * eine fette Überschrift. Die Links stehen als Knöpfe nebeneinander, ohne die Punkte dazwischen, die Überschrift in einem eigenen
 * Absatz darüber wie bei den anderen Blöcken. Steht in dem Absatz noch etwas anderes, ist er keine (`null`): Die Links bleiben im Satz.
 */
function topicRow(p: Element, ctx: NoteContext): ComponentChildren {
  const isTopic = (node: Node): node is Element => isElement(node) && node.localName === 'a' && isTodos(node.getAttribute('href'));
  const parts = Array.from(p.childNodes).filter((node) => isElement(node) || !/^[\s·]*$/.test(node.nodeValue ?? ''));
  const title = parts[0] && isElement(parts[0]) && parts[0].localName === 'strong' ? parts[0] : null;
  const topics = title ? parts.slice(1) : parts;
  if (topics.length === 0 || !topics.every(isTopic)) return null;
  const buttons = topics.map((topic) => h('a', { class: 'knopf', href: topic.getAttribute('href') ?? undefined, onClick: schluckeDoppeltipp }, ...children(topic, ctx)));
  return [title && h('p', null, convert(title, ctx)), h('p', { class: 'themen' }, ...buttons)];
}

function convert(el: Element, ctx: NoteContext): ComponentChildren {
  const tag = el.localName;
  if (tag === 'p') return topicRow(el, ctx) ?? h('p', null, ...children(el, ctx));
  if (PLAIN.has(tag)) return h(tag, null, ...children(el, ctx));
  if (/^h[1-6]$/.test(tag)) return h('h4', null, ...children(el, ctx));
  if (tag === 'li') return item(el, ctx);
  if (tag === 'a') {
    const link = linkOf(el.getAttribute('href'));
    if (!link) return children(el, ctx);
    return link.external
      ? h('a', { href: link.href, target: '_blank', rel: 'noopener noreferrer' }, ...children(el, ctx))
      : h('a', { href: link.href, onClick: schluckeDoppeltipp }, ...children(el, ctx));
  }
  // Ein Anhang, den der Renderer durch einen Hinweis ersetzt hat. Der Text ist fest, er kommt nicht aus der Notiz.
  if (tag === 'span' && el.classList.contains('anhang')) return h('span', { class: 'anhang' }, 'Anhang');
  // Rot, wie der Renderer es aus dem Morgenbriefing macht: nur die feste Klasse, der Inhalt wie jeder andere.
  if (tag === 'span' && el.classList.contains('rot')) return h('span', { class: 'rot' }, ...children(el, ctx));
  if (DROPPED.has(tag)) return null;
  return children(el, ctx);
}

/** Das Kästchen, das der Renderer vor den Text gesetzt hat. Die Karte zeichnet ihr eigenes (oder keins, siehe `item`). */
function isCheckbox(node: Node): boolean {
  return isElement(node) && node.localName === 'input' && node.getAttribute('type') === 'checkbox';
}

/**
 * Ein Listenpunkt. Er besteht aus Kästchen (bei einer Aufgabe), Text, Stift und Sprechblase (bei einem Punkt, an dem man
 * antworten kann), darunter das Feld für die Antwort, solange man an ihm antwortet. Danach kommt, was darunter gehört (eine
 * Untergliederung). Bei einer losen Liste steht der Text in einem Absatz: Auch dann ist es derselbe Aufbau.
 */
function item(li: Element, ctx: NoteContext): ComponentChildren {
  const raw = li.getAttribute('data-line');
  const line = raw !== null && /^\d+$/.test(raw) ? Number(raw) : -1;
  const found = line >= 0 ? ctx.lines[line] : undefined;
  // Nur ein Listenpunkt im Zeilenmodell bekommt Kästchen, Stift und Sprechblase. Ein Listenelement in einem Zitat oder in einer
  // nummerierten Liste ist nur Text.
  const own = found !== undefined && isItemLine(found) ? found : null;
  const box = own === null ? undefined : parseItem(own)?.box;
  const editing = own !== null && ctx.editing !== null && ctx.editing.line === line;
  const answering = own !== null && ctx.answering !== null && ctx.answering.line === line;
  // Eine Antwort oder ein Hinweis unter einem Punkt steht grau da. Ändern lässt sich nur eine Antwort, die die Abendroutine noch
  // nicht verarbeitet hat (`%%antwort%%`): Eine verarbeitete, ein Hinweis und eine Antwort, die die Routinen kopiert haben, nicht.
  const reply = own !== null && isAnswerOrHint(own);
  // Solange eine Zeile bearbeitet oder an einem Punkt geantwortet wird, beginnt nichts anderes davon.
  const busy = ctx.editing !== null || ctx.answering !== null;

  // Den Text vom Rest trennen: bei einer losen Liste der erste Absatz, sonst alles bis zum ersten Block.
  const nodes = Array.from(li.childNodes);
  const first = nodes.findIndex((node) => isElement(node) && BLOCKS.has(node.localName));
  const lead = first >= 0 ? nodes[first] : undefined;
  let textNodes: Node[];
  let rest: Node[];
  if (lead && isElement(lead) && lead.localName === 'p' && nodes.slice(0, first).every((node) => node.nodeType === 3 && (node.nodeValue ?? '').trim() === '')) {
    textNodes = Array.from(lead.childNodes);
    rest = nodes.slice(first + 1);
  } else if (first >= 0) {
    textNodes = nodes.slice(0, first);
    rest = nodes.slice(first);
  } else {
    textNodes = nodes;
    rest = [];
  }

  const name = own === null ? '' : withoutMarkup(visibleText(own));
  // Während ein Vorgang läuft, ist nichts gesperrt (`disabled`): Das ließe alle Kästchen bei jedem Haken kurz aufblinken und
  // nähme einem Kästchen, das gerade den Fokus hat, ihn weg. Jeder Tipp zählt: Die Karte reiht ihn hinter die laufenden ein.
  const checkbox =
    own !== null && box !== undefined ? (
      <label class="haken-flaeche">
        <input type="checkbox" checked={box !== ' '} aria-label={name} disabled={editing || ctx.readOnly === true} onChange={() => ctx.onToggle(line, own)} />
      </label>
    ) : null;

  // Eine Erinnerung „Betra anmelden“ (ein `sperre:` in den Markern): nach dem Text die eingetragene Betra-Nr. oder das Feld dafür.
  // Kein Feld im Fenster, das nur liest, und nichts davon, solange die Zeile bearbeitet wird. Das Feld gehört zu seiner Sperre:
  // Steht an der Stelle eine andere, beginnt es leer.
  const sperre = own === null || editing ? null : sperreOf(own);
  const nummer = own === null || sperre === null ? null : betraOf(own);
  const betra =
    own === null || sperre === null ? null : nummer !== null ? (
      <span class="betra-nr">{`Betra-Nr. ${nummer}`}</span>
    ) : ctx.readOnly === true ? null : (
      <BetraForm key={sperre} ctx={ctx} line={line} source={own} name={name} />
    );

  // Die Sprechblase „Antworten“ rechts vom Stift: an jedem Punkt mit Kästchen, auch abgehakt, nur nicht an den Zeilen der Sperren
  // (`canAnswer`). Nicht im Fenster, das nur liest, und nicht an der Zeile, die gerade bearbeitet oder beantwortet wird.
  const bubble =
    own !== null && canAnswer(own) && !editing && !answering && ctx.readOnly !== true ? (
      <button type="button" class="antworten" aria-label={`Antworten: ${name}`} disabled={busy} onClick={() => ctx.onAnswerStart(line, own)}>
        <Icon name="antwort" />
      </button>
    ) : null;

  // Beim Antworten behält die Zeile ihren Schlüssel, auch wenn der Punkt an eine andere Stelle rückt: Das Feld bleibt dasselbe.
  return h(
    'li',
    {
      key: editing ? 'bearbeiten' : answering ? 'antworten' : line >= 0 ? line : undefined,
      'data-line': line >= 0 ? String(line) : undefined,
      class: own === null ? undefined : reply ? 'eintrag antwort' : 'eintrag',
    },
    checkbox,
    own !== null && box === undefined ? <span class="punkt" aria-hidden="true" /> : null,
    editing && ctx.editing ? (
      <FieldForm ctx={ctx} art="bearbeiten" saving={ctx.editing.saving} />
    ) : (
      <span class="text">{convertNodes(textNodes.filter((node) => !isCheckbox(node)), ctx, false)}</span>
    ),
    betra,
    own !== null && !editing && ctx.readOnly !== true && (!reply || answerState(own) === 'neu') ? (
      <button type="button" class="stift" aria-label={`Bearbeiten: ${name}`} disabled={busy} onClick={() => ctx.onEdit(line, own)}>
        <Icon name="pen" />
      </button>
    ) : null,
    bubble,
    answering && ctx.answering ? <FieldForm ctx={ctx} art="antworten" saving={ctx.answering.saving} /> : null,
    ...convertNodes(rest, ctx, false),
  );
}

/** Die Notiz (oder ein Teil davon, wie `renderNote` ihn liefert) als Bauteile. */
export function noteToVNodes(html: string, ctx: NoteContext): ComponentChildren {
  const template = document.createElement('template');
  template.innerHTML = html;
  return children(template.content, ctx);
}
