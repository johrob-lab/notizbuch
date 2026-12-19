import type { Ref } from 'preact';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { View } from '../ink/gestures';
import type { Umzug } from '../ink/lasso';
import type { InkSurface } from '../ink/surface';
import { MM, PAGE_H, PAGE_W, type Bestaetigung, type Page, type PageKind, type Stroke } from '../ink/types';
import { pageLabel } from '../ki/pageInfo';
import { sichtbar, veraltet, wortSchluessel, type Marke } from '../lesen/marken';
import { stiftRuht, type Mitleser } from '../lesen/mitleser';
import type { GeleseneZeile, SeitenKontext } from '../lesen/speicher';
import { leseFelder, strichBox, ZEILEN, zeilenVon, type LeseFeld } from '../lesen/zeilen';
import { istTabelle } from '../lib/meetings';
import type { Layout, Rect } from '../pages/layouts';
import { placeLayer } from './cardStyle';

// Die Markierungen des Mitlesens auf der offenen Seite: unter einem unsicher gelesenen Wort eine gepunktete Linie, unter einem
// Schreibfehler eine Wellenlinie. Sie liegen in einer eigenen Ebene über der Schreibfläche, wandern und zoomen mit ihr und nehmen
// keine Berührung an. Ein Finger oder die Maus auf einer Marke öffnet eine kleine Karte unter dem Wort, für Sprachausgabe und
// Tastatur stehen die Marken auch als Liste da. `useMitlesen` verbindet die Seite mit dem Mitleser: Sie meldet sich an, gibt ihm
// jeden neuen Strich und zeigt, was er gelesen hat. Die Marken gibt es nur hier, nie in der Datei.

/** Feste Werte der Markierungen: ihre Farben und die kleinste Höhe der Tippfläche in Punkten auf dem Bildschirm. */
export const MARKEN = { unsicher: '#b45309', fehler: '#d32f2f', tippHoehe: 44 };

/**
 * Was die App einer Seite gibt, wo es „Frag Claude“ gibt: den gestarteten Mitleser (`null`, solange er startet oder wenn sein Speicher
 * nicht aufgeht: Dann liest die Seite nicht mit), ob „Prüfen“ an ist (`pruefenAn` der Einstellungen), warum es pausiert (der Text für
 * den Knopf, der ihn nur zeigt, solange „Prüfen“ an ist, sonst `null`) und den Knopf selbst: `umschalten` schaltet „Prüfen“ um, beim
 * Mitleser, auf allen Seiten und in den Einstellungen. Werkzeugleiste, Rad und Lasche nehmen dasselbe. `umziehen` reicht einen Schritt
 * des Lassos an den Mitleser weiter, von jeder Seite und auch, während er startet (`lassoSchritte`).
 */
export type PruefenHooks = { mitleser: Mitleser | null; an: boolean; pause: string | null; umschalten(): void; umziehen(path: string, u: Umzug): void };

/**
 * Bringt die Schritte des Lassos zum Mitleser des Geräts (`PruefenHooks.umziehen`). Während er startet (`starte`), sammelt sie die
 * Schritte und gibt sie ihm nach `start()` in ihrer Reihenfolge: Erst dann kennt er seine Zeiträume, und kein Schritt geht verloren,
 * auch keiner, der alte Schrift sperrt. Danach gibt sie jeden Schritt gleich weiter. Ohne Mitleser (keiner gestartet, `ende`, oder sein
 * Start scheitert) gehen die Schritte ins Leere, auch gesammelte. Die App startet ihren Mitleser damit.
 */
export function lassoSchritte() {
  /** Der gestartete Mitleser, `null` ohne. */
  let ziel: Pick<Mitleser, 'umziehen'> | null = null;
  /** Die Schritte, solange ein Mitleser startet, sonst `null`. */
  let gesammelt: [string, Umzug][] | null = null;
  return {
    umziehen(path: string, u: Umzug): void {
      if (gesammelt) gesammelt.push([path, u]);
      else ziel?.umziehen(path, u);
    },
    /** Startet `m` und gibt ihm danach, was bis dahin kam. Kam inzwischen `ende` oder der Start eines anderen, bekommt er nichts. */
    async starte(m: Pick<Mitleser, 'start' | 'umziehen'>): Promise<void> {
      const liste: [string, Umzug][] = [];
      ziel = null;
      gesammelt = liste;
      try {
        await m.start();
      } catch (fehler) {
        if (gesammelt === liste) gesammelt = null;
        throw fehler;
      }
      if (gesammelt !== liste) return;
      gesammelt = null;
      ziel = m;
      for (const [path, u] of liste) m.umziehen(path, u);
    },
    /** Der Mitleser ist weg (die App räumt ihn ab): Was gesammelt ist und was danach kommt, geht ins Leere. */
    ende(): void {
      ziel = null;
      gesammelt = null;
    },
  };
}

/** Was die Karte sagt, wenn „Ins Wörterbuch“ oder „Ignorieren“ nicht geklappt hat (der Speicher ging nicht). */
export const KARTE_FEHLER = 'Hat nicht geklappt, bitte noch einmal.';

/** So weit unter dem Rahmen des Worts liegt seine Marke (Seiteneinheiten). */
const UNTER = 3;
/** Länge einer halben Welle und wie weit sie ausschlägt (Seiteneinheiten). */
const WELLE = 4;
const WELLE_HOCH = 2;
/** Abstand der Karte zum Wort und zum Rand der Bühne (Punkte). */
const KARTE_ABSTAND = 8;
/**
 * So weit links oder rechts neben dem Rahmen eines bestätigten Worts gehört ein neuer Strich in derselben Zeile noch zu ihm
 * (Seiteneinheiten): die Lücke, ab der die App bei 7 mm Zeilenabstand ein neues Wort beginnt. Oben und unten entscheidet die Zeile.
 */
const NEBEN_WORT = ZEILEN.wortLuecke * 7 * MM;

type Punkt = { x: number; y: number };
/** Eine Marke, die zu sehen ist, mit dem Text ihrer Zeile, wie Claude ihn las: Er kommt mit „Passt“ in die Bestätigung. */
type Gezeigt = Marke & { zeile: string };

const KEINE_ZEILEN: GeleseneZeile[] = [];
const KEINE_SCHLUESSEL: ReadonlySet<string> = new Set();
const KEINE_WOERTER: string[] = [];

/** Zahlen im Pfad mit höchstens zwei Nachkommastellen. */
const zahl = (v: number): string => String(Math.round(v * 100) / 100);
/** Gleiches Wort ohne Unterschied bei Groß- und Kleinschreibung, wie beim Wörterbuch. */
const gleich = (wort: string): string => wort.trim().toLowerCase();

/**
 * Die Angaben zur Seite für Claude (Art, Datum der Seite oder der Besprechung, Thema und Seitennummer aus den Kopfdaten), oder
 * `null`, wo nicht mitgelesen wird: auf den Sperrenseiten und in der Tabelle der Arbeitsvorbereitung. Woche und Monat haben kein
 * Datum, dort steht ihr Name (`KW 44 2026`, `Oktober 2026`).
 */
export function seitenKontext(kind: PageKind, key: string, meta: Record<string, string>): SeitenKontext | null {
  if (kind === 'tag') return { seite: 'tag', datum: key };
  if (kind === 'woche' || kind === 'monat') return { seite: kind, datum: pageLabel(kind, key, meta) };
  if (kind !== 'besprechung' || istTabelle(meta)) return null;
  const k: SeitenKontext = { seite: 'besprechung', datum: meta.datum ?? '' };
  if (meta.thema) k.thema = meta.thema;
  if (meta.seitennr) k.seitennr = meta.seitennr;
  return k;
}

/**
 * Die Marke, die ein Tipp bei `at` trifft (Seiteneinheiten): Ihr Rahmen gilt so breit wie das Wort und mindestens `hoehe` Einheiten
 * hoch, mittig um das Wort. Treffen mehrere (Zeilen dicht untereinander), gilt die, deren Mitte dem Tipp am nächsten liegt.
 */
export function markeBei<T extends { box: Rect }>(marken: readonly T[], at: Punkt, hoehe: number): T | null {
  let treffer: T | null = null;
  let naechste = Infinity;
  for (const m of marken) {
    const [x, y, w, h] = m.box;
    const abstand = Math.abs(at.y - (y + h / 2));
    if (at.x < x || at.x > x + w || abstand > Math.max(h, hoehe) / 2 || abstand >= naechste) continue;
    treffer = m;
    naechste = abstand;
  }
  return treffer;
}

/**
 * Wo die Karte zum Wort `box` steht, in Punkten von der oberen linken Ecke der Bühne: unter seiner Marke, über dem Wort, wenn unten
 * kein Platz ist, und wenn auch oben keiner ist, so tief wie möglich. Waagrecht beginnt sie am linken Rand des Worts. Sie bleibt
 * immer ganz in der Bühne.
 */
export function kartenOrt(box: Rect, view: View, karte: { w: number; h: number }, buehne: { w: number; h: number }): Punkt {
  const [x, y, , h] = box;
  const unten = view.y + (y + h + UNTER + WELLE_HOCH) * view.s + KARTE_ABSTAND;
  const oben = view.y + y * view.s - KARTE_ABSTAND - karte.h;
  const tiefste = buehne.h - KARTE_ABSTAND - karte.h;
  const top = unten <= tiefste ? unten : oben >= KARTE_ABSTAND ? oben : Math.max(KARTE_ABSTAND, Math.min(unten, tiefste));
  return { x: Math.max(KARTE_ABSTAND, Math.min(view.x + x * view.s, buehne.w - KARTE_ABSTAND - karte.w)), y: top };
}

/**
 * Die bestätigten Wörter, die der neue Strich `s` ändert. `strokes` sind die Striche der Seite samt `s`, `felder` ihre Felder zum
 * Lesen. Geändert ist ein Wort, wenn `s` nach `zeilenVon` (dieselbe Regel wie beim Lesen, mit und ohne Linien) in derselben Zeile
 * liegt wie seine Striche und waagrecht an seinen Rahmen reicht: darin oder nicht weiter als `NEBEN_WORT` links oder rechts davon.
 * Oben und unten gilt kein Rand, dort zählt nur die Zeile: So gehören i-Punkte und Umlaute dazu, die Zeile darüber und darunter nicht.
 * Ein Strich außerhalb der Felder oder eine Zeichnung liegt in keiner Zeile und ändert nichts.
 */
export function geaenderteWoerter(
  bestaetigt: readonly Bestaetigung[],
  strokes: readonly Stroke[],
  s: Stroke,
  felder: readonly LeseFeld[],
): Bestaetigung[] {
  if (!bestaetigt.length || !s.pts.length) return [];
  const zeile = zeilenVon(strokes, felder).find((z) => z.striche.includes(s.id));
  if (!zeile) return [];
  const inZeile = new Set(zeile.striche);
  const nachId = new Map(strokes.map((x) => [x.id, x]));
  const [sx, , sw] = strichBox(s);
  return bestaetigt.filter((b) => {
    if (!b.striche.some((id) => inZeile.has(id))) return false;
    const boxen = b.striche.flatMap((id) => {
      const x = nachId.get(id);
      return x?.pts.length ? [strichBox(x)] : [];
    });
    const x0 = Math.min(...boxen.map((r) => r[0])) - NEBEN_WORT;
    const x1 = Math.max(...boxen.map((r) => r[0] + r[2])) + NEBEN_WORT;
    return sx <= x1 && sx + sw >= x0;
  });
}

/** Die Wellenlinie von `x0` bis `x1` auf der Höhe `y` (Seiteneinheiten): mindestens eine ganze Welle, die erste Hälfte nach oben. */
export function wellenPfad(x0: number, x1: number, y: number): string {
  const n = Math.max(2, Math.round((x1 - x0) / WELLE));
  const schritt = (x1 - x0) / n;
  let d = `M${zahl(x0)} ${zahl(y)}`;
  for (let i = 0; i < n; i++) {
    const spitze = i % 2 ? y + WELLE_HOCH : y - WELLE_HOCH;
    d += `Q${zahl(x0 + (i + 0.5) * schritt)} ${zahl(spitze)} ${zahl(i === n - 1 ? x1 : x0 + (i + 1) * schritt)} ${zahl(y)}`;
  }
  return d;
}

/**
 * Die Marken in Seiteneinheiten, über der Schreibfläche: unsicher gepunktet, ein Fehler gewellt, je 3 Einheiten unter dem Rahmen des
 * Worts und so breit wie er. Sie nehmen keine Berührung an, der Stift schreibt durch sie hindurch. `data-art` und `data-wort` sagen,
 * was eine Marke ist.
 */
export function MarkenEbene({ marken }: { marken: readonly Marke[] }) {
  return (
    <svg viewBox={`0 0 ${PAGE_W} ${PAGE_H}`} width={PAGE_W} height={PAGE_H} aria-hidden="true">
      {marken.map((m) => {
        const [x, y, w, h] = m.box;
        const linie = y + h + UNTER;
        const fehler = m.art === 'fehler';
        return (
          <path
            key={wortSchluessel(m)}
            data-art={m.art}
            data-wort={m.text}
            d={fehler ? wellenPfad(x, x + w, linie) : `M${zahl(x)} ${zahl(linie)}H${zahl(x + w)}`}
            stroke={fehler ? MARKEN.fehler : MARKEN.unsicher}
          />
        );
      })}
    </svg>
  );
}

type KartenProps = {
  marke: Marke;
  /** Wo sie steht (Punkte in der Bühne). `null`, solange sie nicht gemessen ist: So lange ist sie unsichtbar. */
  ort: Punkt | null;
  karte: Ref<HTMLDivElement>;
  /** Was die Karte nach einem Fehler sagt, sonst leer. */
  fehler: string;
  /** Eine Aktion dieser Karte läuft: Die Knöpfe sind gesperrt, damit ein zweiter Tipp sie nicht noch einmal startet. */
  beschaeftigt: boolean;
  onPasst(): void;
  onWoerterbuch(): void;
  onIgnorieren(): void;
  onSchliessen(): void;
};

/**
 * Die Karte zu einer Marke, in Punkten auf dem Bildschirm. Unsicher gelesen: was Claude liest, mit „Passt“ und „Ins Wörterbuch“.
 * Ein Fehler: der Vorschlag und seine Art, mit „Ignorieren“ und „Ins Wörterbuch“. Scheitert eines von beiden, steht `fehler` im
 * Absatz darunter, der immer da ist, auch leer. Die Taste Escape schließt sie und gilt dann als verbraucht (die große Karte darunter bleibt offen).
 */
export function WortKarte({ marke, ort, karte, fehler, beschaeftigt, onPasst, onWoerterbuch, onIgnorieren, onSchliessen }: KartenProps) {
  const titel = useId();
  const unsicher = marke.art === 'unsicher';
  return (
    <div
      ref={karte}
      class="wortkarte"
      role="dialog"
      aria-labelledby={titel}
      data-ort={ort ? '' : undefined}
      style={ort ? { left: `${ort.x}px`, top: `${ort.y}px` } : undefined}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onSchliessen();
      }}
    >
      <p id={titel}>{unsicher ? `Claude liest: „${marke.text}“` : `Vorschlag: „${marke.vorschlag ?? ''}“`}</p>
      <p>{unsicher ? 'Sonst schreib das Wort neu.' : marke.fehlerArt}</p>
      <p class="wortkarte-fehler" role="alert">
        {fehler}
      </p>
      <div class="wortkarte-knoepfe">
        {unsicher ? (
          <button type="button" class="knopf" disabled={beschaeftigt} onClick={onPasst}>
            Passt
          </button>
        ) : (
          <button type="button" class="knopf" disabled={beschaeftigt} onClick={onIgnorieren}>
            Ignorieren
          </button>
        )}
        <button type="button" class="knopf" disabled={beschaeftigt} onClick={onWoerterbuch}>
          Ins Wörterbuch
        </button>
      </div>
    </div>
  );
}

/**
 * Merkt sich, für welche Marken gerade eine Aktion läuft. `starte` führt `tu` aus und gibt das Versprechen zurück, solange für
 * `schluessel` nichts läuft, sonst `null` und `tu` läuft nicht: So startet ein schneller Doppeltipp die Aktion nur einmal. Nach
 * Erfolg und nach einem Fehler ist der Schlüssel wieder frei.
 */
export function laufendeAktionen(): { starte(schluessel: string, tu: () => Promise<void>): Promise<void> | null } {
  const laufend = new Set<string>();
  return {
    starte(schluessel, tu) {
      if (laufend.has(schluessel)) return null;
      laufend.add(schluessel);
      return tu().finally(() => laufend.delete(schluessel));
    },
  };
}

/** Die Marken für Sprachausgabe und Tastatur, unsichtbar, bis jemand mit der Tastatur hineinkommt. Ein Knopf öffnet die Karte. */
export function MarkenListe({ marken, onWahl }: { marken: readonly Marke[]; onWahl(m: Marke): void }) {
  if (!marken.length) return null;
  return (
    <nav class="markenliste" aria-label="Markierte Wörter">
      {marken.map((m) => (
        <button key={wortSchluessel(m)} type="button" onClick={() => onWahl(m)}>
          {`${m.art === 'unsicher' ? 'Unsicher' : 'Fehler'}: ${m.text}`}
        </button>
      ))}
    </nav>
  );
}

/**
 * Was die Schreibfläche einer Seite an `useMitlesen` meldet. Das Objekt bleibt dasselbe, solange die Seite offen ist: Die Fläche
 * bekommt es einmal und entsteht deswegen nicht neu.
 */
export type LeseGriffe = {
  /**
   * Die Fläche ist da (auch eine neue für dieselbe Seite): Von ihr liest der Mitleser die Striche. Sie kommt mit ihrem Pfad. Nach dem
   * Blättern gehört die alte Fläche noch einen Augenblick zur Seite, bis die neue da ist; angemeldet wird nur mit der Fläche des
   * eigenen Pfads.
   */
  flaeche(view: InkSurface, path: string): void;
  /** Die Fläche zeigt eine Seite (gelesen, fremde Änderung, Übergabe beim Weiterscrollen). */
  gezeigt(page: Page): void;
  /** Auf der Fläche hat sich etwas geändert (`onChange`). */
  geaendert(page: Page): void;
  /**
   * Ein neuer Strich des Stifts (`onStrokeDone`). Die Seite merkt sich, wann er fertig wurde (so weiß der Mitleser, ob der Stift ruht),
   * schließt eine offene Karte und nimmt die Bestätigungen der Wörter heraus, die er ändert (`geaenderteWoerter`). Nur bei „Prüfen“ an
   * geht er an den Mitleser: Mehr läuft hier nicht.
   */
  strich(s: Stroke): void;
  /** Ein Finger oder die Maus hat bei `at` getippt. `true`, wenn eine Marke getroffen ist: Ihre Karte geht auf. Sonst schließt sie. */
  tippe(at: Punkt): boolean;
  /** Die Ansicht hat sich geändert: Die Ebene folgt, eine offene Karte schließt. */
  ansicht(view: View): void;
  /**
   * Das Lasso hat Striche umgebaut oder eingefügt (`onUmzug`): Die Lesungen ziehen über den Mitleser des Geräts mit
   * (`PruefenHooks.umziehen`), auch bei „Prüfen“ aus, alte Schrift bleibt dabei gesperrt, und eine offene Karte schließt. Das gilt auf
   * jeder Seite, auch auf einer, auf der nicht mitgelesen wird (Sperren- und Tabellenseiten), und auch, bevor sie gelesen ist.
   */
  umzug(u: Umzug): void;
};

/** Der Stand, den die Griffe lesen (siehe `useMitlesen`). */
type Stand = {
  path: string;
  leser: Mitleser | undefined;
  /** Gibt einen Schritt des Lassos an den Mitleser des Geräts (`PruefenHooks.umziehen`), auf jeder Seite, wo es „Frag Claude“ gibt. */
  umziehen: PruefenHooks['umziehen'] | undefined;
  marken: Gezeigt[];
  kontext: SeitenKontext;
  view: View | null;
  ebene: HTMLElement | null;
  /** Wann der letzte Strich des Stifts fertig wurde (`Date.now()`), `null` vor dem ersten: Daraus weiß der Mitleser, ob der Stift ruht. */
  zuletzt: number | null;
  /** Die Fläche der Seite, sobald es sie gibt. */
  flaeche: InkSurface | null;
  /** Die Felder der Seite zum Lesen: Nach ihnen findet ein neuer Strich seine Zeile. */
  felder: LeseFeld[];
  /** Ob die Seite `PruefenHooks` hat: Dann nimmt ein Stiftstrich die Bestätigungen der Wörter heraus, die er ändert, auch bei „Prüfen“ aus. */
  mitPruefen: boolean;
};

type Seite = {
  pruefen: PruefenHooks | undefined;
  path: string;
  layout: Layout;
  /** Die Kopfdaten, wie sie gerade gelten (bei der Besprechung), sonst leer. */
  meta: Record<string, string>;
  /** Die Seite ist gelesen (`bereit`) und darf geschrieben werden. */
  bereit: boolean;
};

/**
 * Das Mitlesen auf einer offenen Seite. Die Seite meldet sich beim Mitleser an, sobald sie gelesen ist und geschrieben werden darf,
 * auf einer Seite, auf der mitgelesen wird (`seitenKontext`), und ab, wenn sie geht. Mit „Prüfen“ an bekommt er jeden neuen Strich,
 * und die Seite zeigt die Marken seiner Lesungen, die zu sehen sind (`sichtbar`). Ändern sich die gelesenen Zeilen oder zeigt die
 * Fläche eine Seite, nimmt sie Bestätigungen heraus, deren Wort sich geändert hat (`veraltet`). Dasselbe tut jeder Stiftstrich, der
 * in derselben Zeile im oder neben einem bestätigten Wort liegt, auch bei „Prüfen“ aus (`geaenderteWoerter`), und jeder Stiftstrich
 * schließt eine offene Karte. Baut das Lasso Striche um, ziehen die Lesungen mit, auch bei „Prüfen“ aus (`umzug`). Das geht auf jeder
 * Seite an den Mitleser, auch wo nicht mitgelesen wird: So bleibt alte Schrift gesperrt, wohin das Lasso sie bringt.
 */
export function useMitlesen(o: Seite) {
  const kontext = seitenKontext(o.layout.kind, o.layout.key, o.meta);
  const aktiv = o.pruefen && kontext && o.bereit ? o.pruefen : undefined;
  const mitleser = aktiv?.mitleser ?? undefined;
  const zeigt = mitleser !== undefined && aktiv?.an === true;
  const [flaecheStand, setFlaeche] = useState<{ view: InkSurface; path: string } | null>(null);
  /** Die Fläche, die zum Pfad dieser Seite gehört (nach dem Blättern erst, wenn die neue da ist). */
  const flaeche = flaecheStand !== null && flaecheStand.path === o.path ? flaecheStand.view : null;
  const [seite, setSeite] = useState<Page | null>(null);
  /** Zählt, wie oft die Fläche eine Seite gezeigt hat: Danach werden veraltete Bestätigungen gesucht. */
  const [gezeigt, setGezeigt] = useState(0);
  const [offen, setOffen] = useState<{ schluessel: string; ort: Punkt | null; fehler: string } | null>(null);
  const karte = useRef<HTMLDivElement>(null);
  const [aktionen] = useState(() => laufendeAktionen());
  /** Die Schlüssel der Wörter, für die eine Aktion läuft (Ins Wörterbuch, Ignorieren): Nur die Karte dieses Worts sperrt ihre Knöpfe. */
  const [beschaeftigt, setBeschaeftigt] = useState<ReadonlySet<string>>(() => new Set());
  const setzeBeschaeftigt = (schluessel: string, laeuft: boolean): void =>
    setBeschaeftigt((alt) => {
      if (alt.has(schluessel) === laeuft) return alt;
      const neu = new Set(alt);
      if (laeuft) neu.add(schluessel);
      else neu.delete(schluessel);
      return neu;
    });
  const felder = useMemo(() => leseFelder(o.layout), [o.layout]);

  // Gelesen im Zeichnen, abonniert die Seite die Signale. Derselbe Pfad gibt dasselbe Signal, und ließ sich der Speicher nicht
  // lesen, versucht es der nächste Aufruf noch einmal.
  const zeilen = mitleser?.zeilen(o.path).value ?? KEINE_ZEILEN;
  const ignoriert = mitleser?.ignoriert(o.path).value ?? KEINE_SCHLUESSEL;
  const woerterbuch = mitleser?.woerterbuch.value ?? KEINE_WOERTER;
  const marken = useMemo((): Gezeigt[] => {
    if (!zeigt || !seite || !zeilen.length) return [];
    const da = { striche: new Set(seite.strokes.map((s) => s.id)), bestaetigt: seite.bestaetigt ?? [], ignoriert, woerterbuch };
    return zeilen.flatMap((z) => sichtbar(z.marken, da).map((m) => ({ ...m, zeile: z.text })));
  }, [zeigt, seite, zeilen, ignoriert, woerterbuch]);

  // Was die Griffe der Fläche brauchen, immer der neueste Stand. `leser` bekommt die Striche, nur bei „Prüfen“ an. Der Kontext bleibt
  // der letzte, der galt: Die Abmeldung fragt ihn noch, auch wenn die Seite gerade zur Tabelle wird.
  const stand = useRef<Stand>({
    path: o.path,
    leser: undefined,
    umziehen: undefined,
    marken,
    kontext: kontext ?? { seite: 'tag', datum: '' },
    view: null,
    ebene: null,
    zuletzt: null,
    flaeche: null,
    felder: [],
    mitPruefen: false,
  });
  stand.current.path = o.path;
  stand.current.leser = zeigt ? mitleser : undefined;
  stand.current.umziehen = o.pruefen?.umziehen;
  stand.current.marken = marken;
  stand.current.mitPruefen = o.pruefen !== undefined;
  stand.current.felder = felder;
  if (kontext) stand.current.kontext = kontext;

  const griffe = useMemo<LeseGriffe>(
    () => ({
      flaeche: (view, path) => {
        stand.current.flaeche = view;
        setFlaeche({ view, path });
      },
      gezeigt: (page) => {
        setSeite(page);
        setGezeigt((n) => n + 1);
      },
      geaendert: (page) => setSeite(page),
      strich: (s) => {
        const st = stand.current;
        st.zuletzt = Date.now();
        st.leser?.strich(st.path, s);
        setOffen(null);
        // Ein Strich in derselben Zeile im oder neben einem bestätigten Wort hat es geändert: Die Bestätigung fällt weg, sonst nähme
        // die Abendroutine das alte Wort. Das gilt auch bei „Prüfen“ aus, denn dann liest Claude die Zeile nicht neu. Die Zeilen
        // sucht die Seite nur, wenn sie Bestätigungen hat.
        if (!st.mitPruefen || !st.flaeche) return;
        const page = st.flaeche.getPage();
        const liste = page.bestaetigt ?? [];
        if (!liste.length) return;
        const weg = geaenderteWoerter(liste, page.strokes, s, st.felder);
        if (weg.length) st.flaeche.setBestaetigt(liste.filter((b) => !weg.includes(b)));
      },
      tippe: (at) => {
        const { marken: jetzt, view } = stand.current;
        const m = markeBei(jetzt, at, MARKEN.tippHoehe / (view?.s ?? 1));
        setOffen(m ? { schluessel: wortSchluessel(m), ort: null, fehler: '' } : null);
        return m !== null;
      },
      ansicht: (view) => {
        stand.current.view = view;
        placeLayer(stand.current.ebene, view);
        setOffen(null);
      },
      umzug: (u) => {
        const st = stand.current;
        st.umziehen?.(st.path, u);
        setOffen(null);
      },
    }),
    [],
  );
  // Die Ebene kann nach der ersten Ansicht entstehen (der Mitleser startet später als die Seite): Sie bekommt gleich die letzte.
  const ebene = useCallback((el: HTMLDivElement | null) => {
    stand.current.ebene = el;
    if (el && stand.current.view) placeLayer(el, stand.current.view);
  }, []);

  // Der Stift ruht, wenn auf der Fläche kein Strich im Gang ist und der letzte lange genug her ist: Erst dann baut der Mitleser
  // Zeilen und Bilder.
  useEffect(() => {
    if (!mitleser || !flaeche) return;
    return mitleser.anmelden(o.path, {
      page: () => flaeche.getPage(),
      felder: leseFelder(o.layout),
      kontext: () => stand.current.kontext,
      ruht: () => stiftRuht(flaeche.strichImGang, stand.current.zuletzt, Date.now()),
    });
  }, [mitleser, flaeche, o.path, o.layout]);

  useEffect(() => {
    if (!mitleser || !flaeche || !zeilen.length) return;
    const liste = flaeche.getPage().bestaetigt ?? [];
    const alt = new Set(veraltet(liste, zeilen));
    if (alt.size) flaeche.setBestaetigt(liste.filter((b) => !alt.has(b)));
  }, [mitleser, flaeche, zeilen, gezeigt]);

  // Die offene Karte gehört zu ihrer Marke: Ist die weg (radiert, neu gelesen, „Prüfen“ aus), ist es auch die Karte.
  const marke = offen ? (marken.find((m) => wortSchluessel(m) === offen.schluessel) ?? null) : null;
  useEffect(() => {
    if (offen && !marke) setOffen(null);
  }, [offen, marke]);
  // Erst gemessen steht die Karte, wo sie hingehört, noch vor dem nächsten Bild. Dann kommt der erste Knopf in den Fokus.
  useLayoutEffect(() => {
    const el = karte.current;
    const view = stand.current.view;
    const buehne = el?.parentElement;
    if (!offen || offen.ort || !marke || !el || !view || !buehne) return;
    const ort = kartenOrt(marke.box, view, { w: el.offsetWidth, h: el.offsetHeight }, { w: buehne.clientWidth, h: buehne.clientHeight });
    setOffen({ ...offen, ort });
  }, [offen, marke]);
  const ort = offen?.ort ?? null;
  useEffect(() => {
    if (ort) karte.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [ort]);

  /** Bestätigt die Wörter dieser Marken, jedes mit dem Text seiner Zeile, in einem Zug. Schon bestätigte bleiben, wie sie sind. */
  const bestaetige = (liste: readonly Gezeigt[]): void => {
    if (!flaeche) return;
    const da = flaeche.getPage().bestaetigt ?? [];
    const schon = new Set(da.map(wortSchluessel));
    const neu = liste.filter((m) => !schon.has(wortSchluessel(m))).map((m): Bestaetigung => ({ wort: m.text, zeile: m.zeile, striche: [...m.striche] }));
    if (neu.length) flaeche.setBestaetigt([...da, ...neu]);
  };
  const schliesse = () => setOffen(null);
  /**
   * Führt `tu` für die Karte der Marke `schluessel` aus. Gelingt es, geht diese Karte zu (nicht eine andere, die inzwischen aufging),
   * scheitert es, bleibt sie offen und sagt es (`KARTE_FEHLER`).
   */
  const mitFehler = (schluessel: string, tu: () => Promise<void>): void => {
    const lauf = aktionen.starte(schluessel, tu);
    if (!lauf) return;
    setzeBeschaeftigt(schluessel, true);
    lauf.then(
      () => {
        setOffen((o) => (o && o.schluessel === schluessel ? null : o));
        setzeBeschaeftigt(schluessel, false);
      },
      () => {
        setOffen((o) => (o && o.schluessel === schluessel ? { ...o, fehler: KARTE_FEHLER } : o));
        setzeBeschaeftigt(schluessel, false);
      },
    );
  };

  return {
    griffe,
    /** Ob die Seite Marken zeigt: Dann braucht sie den Rahmen der Karten, in dem Ebene und Karte liegen. */
    zeigt,
    ebene: zeigt ? (
      <div class="lesemarken" ref={ebene}>
        <MarkenEbene marken={marken} />
      </div>
    ) : null,
    karte:
      zeigt && mitleser && marke ? (
        <WortKarte
          marke={marke}
          ort={ort}
          karte={karte}
          fehler={offen?.fehler ?? ''}
          beschaeftigt={beschaeftigt.has(wortSchluessel(marke))}
          onPasst={() => {
            bestaetige([marke]);
            schliesse();
          }}
          onWoerterbuch={() => {
            // Bei einem unsicheren Wort gilt es überall auf der Seite als bestätigt, wo Claude dasselbe unsicher las, aber erst, wenn
            // der Eintrag im Wörterbuch steht.
            const gleiche = marke.art === 'unsicher' ? marken.filter((m) => m.art === 'unsicher' && gleich(m.text) === gleich(marke.text)) : [];
            mitFehler(wortSchluessel(marke), async () => {
              await mitleser.insWoerterbuch(marke);
              bestaetige(gleiche);
            });
          }}
          onIgnorieren={() => mitFehler(wortSchluessel(marke), () => mitleser.ignorieren(o.path, marke))}
          onSchliessen={schliesse}
        />
      ) : null,
    liste: zeigt ? <MarkenListe marken={marken} onWahl={(m) => setOffen({ schluessel: wortSchluessel(m), ort: null, fehler: '' })} /> : null,
  };
}
