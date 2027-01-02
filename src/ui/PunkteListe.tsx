import type { JSX } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { formatDay, type Day } from '../lib/dates';
import { gefiltert, type Punkt, type PunkteAbschnitt, type PunkteFilter, type PunktStand } from '../lib/punkte';
import type { SyncEngine } from '../sync/engine';
import { KartenHinweise } from './KartenHinweise';
import { schluckeDoppeltipp, schluckeTipps } from './pointerBits';
import { routeHash } from './router';
import { usePunkte } from './usePunkte';

// Die Liste der offenen Punkte nach Thema, zum Abhaken und Ausmisten: am iPad auf ihrer eigenen Seite, am iPhone im Reiter „To-Dos“. Die
// Routine schreibt sie morgens und abends neu, hier lassen sich nur Haken setzen und „Bleibt offen“ drücken. Gelesen und geschrieben
// wird in `usePunkte`. Die Liste hat rund 400 Punkte: Gezeichnet werden nur die offenen Abschnitte, und nach einem Tipp nur die Zeile,
// an der sich etwas geändert hat. Jeder Text kommt als Text in die Seite, nie als HTML.
//
// Filter, offene Abschnitte und die Stelle beim Scrollen merkt sich die Liste je Engine, solange die App läuft: Öffnet man einen Tag und
// kommt zurück, steht sie wieder so da. Am iPhone scrollt nicht die Liste, sondern der Inhalt der Handy-Ansicht, und die merkt sich ihre
// Stelle selbst.

/** Wie die Liste dasteht. `geklappt`: welche Abschnitte jemand auf- (`true`) oder zugeklappt hat, nach Name, mit Filter eigene. */
type Ansicht = {
  filter: PunkteFilter;
  geklappt: Map<string, boolean>;
  geklapptImFilter: Map<string, boolean>;
  stelle: number;
};
const ansichten = new WeakMap<SyncEngine, Ansicht>();

function ansichtVon(engine: SyncEngine): Ansicht {
  let ansicht = ansichten.get(engine);
  if (!ansicht) {
    ansicht = { filter: 'alle', geklappt: new Map(), geklapptImFilter: new Map(), stelle: 0 };
    ansichten.set(engine, ansicht);
  }
  return ansicht;
}

const FILTER: { id: PunkteFilter; name: string }[] = [
  { id: 'alle', name: 'Alle' },
  { id: 'frist', name: 'Mit Frist' },
  { id: 'alt', name: 'Älter als 30 Tage' },
];

/** Was dasteht, solange es keine Liste gibt. */
const SATZ = {
  laedt: 'Offene Punkte werden geladen …',
  fehlt: 'Die Liste kommt mit dem nächsten Lauf der Routine.',
  ohneNetz: 'Offene Punkte: ohne Netz nicht geladen',
  unlesbar: 'Die Liste lässt sich nicht lesen.',
} as const;

/** Der Tag als `TT.MM.`. */
const kurz = (tag: Day): string => formatDay(tag).slice(0, 6);

const ohneHaken = (punkte: Punkt[]): number => punkte.filter((punkt) => !punkt.erledigt).length;

/** Die Zeile unter der Überschrift, zum Beispiel `Stand 04.01., 07:15 · 281 offen`. Ohne Zeit in der Datei steht nur die Zahl da. */
function standZeile(stand: string | null, abschnitte: PunkteAbschnitt[]): string {
  const zeit = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(stand ?? '');
  const offen = abschnitte.reduce((summe, a) => (a.art === 'abgehakt' ? summe : summe + ohneHaken(a.punkte)), 0);
  return `${zeit ? `Stand ${kurz(zeit[1])}, ${zeit[2]} · ` : ''}${offen} offen`;
}

/** Die Frist eines Punkts, immer in einer Zeile. Ist sie vorbei, steht sie rot da. */
function fristTeil(frist: Day, heute: Day): JSX.Element {
  if (frist === heute) return <span class="frist">heute fällig</span>;
  return frist < heute ? <span class="frist vorbei">war fällig {kurz(frist)}</span> : <span class="frist">fällig {kurz(frist)}</span>;
}

type ZeileProps = { punkt: Punkt; art: PunkteAbschnitt['art']; heute: Day; gesperrt: boolean; setze(id: string, neu: PunktStand): void };

/**
 * Ein Punkt: Kästchen, Text, rechts sein Tag, darunter klein, was es sonst gibt. Die Zeile entsteht nur neu, wenn sie einen anderen
 * `punkt` bekommt: Ein Tipp betrifft so nur seine eigene Zeile, auch wenn mit Filter 200 dastehen.
 */
function Zeile({ punkt, art, heute, gesperrt, setze }: ZeileProps): JSX.Element {
  return useMemo(() => {
    const { id, text, tag, notiz, thema, frist, erledigt, bleibt, unter } = punkt;
    const angaben = [tag === null && notiz, art !== 'thema' && thema, frist !== null && fristTeil(frist, heute)].filter(Boolean);
    return (
      <li class={erledigt ? 'eintrag erledigt' : 'eintrag'}>
        <label class="haken-flaeche">
          <input type="checkbox" checked={erledigt} aria-label={text} disabled={gesperrt} onChange={(e) => setze(id, { erledigt: e.currentTarget.checked })} />
        </label>
        <div class="eintrag-inhalt">
          <p class="text">{text}</p>
          {angaben.length > 0 && <p class="klein">{angaben.map((angabe, i) => [i > 0 && ' · ', angabe])}</p>}
          {unter.map((darunter, i) => (
            <p key={i} class="klein">
              {darunter}
            </p>
          ))}
          {art === 'vermutet' && !gesperrt && (
            <button type="button" class="knopf" aria-pressed={bleibt} onClick={() => setze(id, { bleibt: !bleibt })}>
              Bleibt offen
            </button>
          )}
          {/* Mit Haken stimmt der Satz nicht: Der Haken geht beim nächsten Lauf vor. */}
          {art === 'vermutet' && bleibt && !erledigt && <p class="klein">Steht ab dem nächsten Lauf wieder unter {thema ?? 'seinem Thema'}.</p>}
          {art === 'abgehakt' && !erledigt && <p class="klein">Geht beim nächsten Lauf wieder auf.</p>}
        </div>
        {tag !== null && (
          <a class="eintrag-tag" href={routeHash({ view: 'tag', key: tag })} onClick={schluckeDoppeltipp}>
            {kurz(tag)}
          </a>
        )}
      </li>
    );
  }, [punkt, art, heute, gesperrt, setze]);
}

type Props = {
  engine: SyncEngine;
  heute: Day;
  /**
   * Dieses Thema geht auf und kommt ins Bild, bei jedem neuen `nr` wieder, und bis jemand die Liste berührt auch nach jedem neu gelesenen
   * Text. Gibt es das Thema nicht, geschieht nichts.
   */
  ziel?: { thema: string; nr: number } | null;
};

export function PunkteListe({ engine, heute, ziel }: Props): JSX.Element {
  const { stand, gelesen, setze, fehler } = usePunkte(engine);
  const liste = typeof stand === 'string' ? null : stand;
  const da = liste !== null;
  // Das zweite Fenster eines Geräts zeigt die Liste nur.
  const gesperrt = engine.readOnly;
  const ansicht = ansichtVon(engine);
  const [, setRunde] = useState(0);
  const neuZeichnen = () => setRunde((runde) => runde + 1);
  const wurzel = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    if (da && wurzel.current) wurzel.current.scrollTop = ansicht.stelle;
  }, [ansicht, da]);

  // Hat die Routine neu geschrieben, während die Liste offen ist, stehen auf einmal andere Punkte an denselben Stellen: Ein Tipp in diesem
  // Augenblick galt noch der alten Fassung und zählt nicht. Woran man das erkennt, ist der Stand im Kopf der Datei, ein Haken ändert ihn nie.
  const davor = useRef(gelesen);
  useLayoutEffect(() => {
    const alt = davor.current;
    davor.current = gelesen;
    if (alt && gelesen && alt.stand !== gelesen.stand && wurzel.current) schluckeTipps(wurzel.current);
  }, [gelesen]);

  // Ein Ziel wartet, bis es sein Thema gibt. Dann geht das Thema auf, und der Filter steht wieder auf „Alle“: Er könnte das Thema
  // verstecken oder nur einen Teil seiner Punkte zeigen. Die Überschrift rückt mit dem nächsten Zeichnen ins Bild (`gezeigt`): Dann ist
  // das Thema offen, und am iPhone hat die Handy-Ansicht nach dem Wechsel des Reiters ihre eigene Stelle schon gesetzt.
  //
  // Bis jemand die Liste berührt, geschieht das nach jedem neu gelesenen Text noch einmal (`gelesen`, denn ein Haken ist keiner): Die Liste
  // beginnt mit dem Text vom letzten Mal, und hat die Routine sie seither neu geschrieben, gibt es das Thema vielleicht erst im nächsten,
  // oder es steht dort woanders.
  const [gezeigt, setGezeigt] = useState(0);
  const zielKopf = useRef<HTMLHeadingElement>(null);
  /** Die Nummer des Ziels, das nicht mehr gilt, weil danach jemand die Liste berührt hat. */
  const vorbei = useRef<number | undefined>(undefined);
  /**
   * Ein Tipp, das Mausrad oder eine Taste. `click` zählt eigens: Von einer Bedienungshilfe kann er ohne `pointerdown` kommen. Ebenso
   * `focusin`: Beim ersten Schritt mit der Tab-Taste in die Liste hinein gehört die Taste noch zu dem, was davor den Fokus hatte.
   */
  const beruehrt = () => {
    vorbei.current = ziel?.nr;
  };
  useLayoutEffect(() => {
    if (!ziel || ziel.nr === vorbei.current || !gelesen?.abschnitte.some((a) => a.name === ziel.thema)) return;
    ansicht.filter = 'alle';
    ansicht.geklappt.set(ziel.thema, true);
    setGezeigt((mal) => mal + 1);
  }, [ziel?.nr, gelesen]);
  useLayoutEffect(() => {
    if (gezeigt > 0) zielKopf.current?.scrollIntoView({ block: 'start' });
  }, [gezeigt]);

  const { filter } = ansicht;
  const abschnitte = useMemo(() => (liste ? gefiltert(liste, filter, heute) : []), [liste, filter, heute]);
  // Am Anfang ist bei „Alle“ nur „Vermutlich erledigt“ offen, mit Filter alles.
  const geklappt = filter === 'alle' ? ansicht.geklappt : ansicht.geklapptImFilter;
  const istOffen = (a: PunkteAbschnitt) => geklappt.get(a.name) ?? (filter !== 'alle' || a.art === 'vermutet');

  const waehle = (neu: PunkteFilter) => {
    ansicht.filter = neu;
    ansicht.geklapptImFilter = new Map();
    neuZeichnen();
  };
  const klappe = (a: PunkteAbschnitt) => {
    geklappt.set(a.name, !istOffen(a));
    neuZeichnen();
  };

  return (
    <section
      ref={wurzel}
      class="punkte-liste"
      aria-label="Offene Punkte"
      aria-busy={stand === 'laedt'}
      onScroll={(e) => {
        ansicht.stelle = e.currentTarget.scrollTop;
      }}
      onPointerDown={beruehrt}
      onWheel={beruehrt}
      onKeyDown={beruehrt}
      onFocusIn={beruehrt}
      onClick={beruehrt}
    >
      <h1>Offene Punkte</h1>
      {typeof stand === 'string' ? (
        <p class="leer">{SATZ[stand]}</p>
      ) : (
        <>
          <p class="punkte-stand">{standZeile(stand.stand, stand.abschnitte)}</p>
          {stand.abschnitte.length === 0 ? (
            <p class="leer">Keine offenen Punkte</p>
          ) : (
            <div class="punkte-filter" role="group" aria-label="Filter">
              {FILTER.map(({ id, name }) => (
                <button key={id} type="button" class="knopf" aria-pressed={id === filter} onClick={() => waehle(id)}>
                  {name}
                </button>
              ))}
            </div>
          )}
          {stand.abschnitte.length > 0 && abschnitte.length === 0 && <p class="leer">Nichts dabei</p>}
          {abschnitte.map((a) => {
            const offen = istOffen(a);
            return (
              <div key={a.name}>
                <h2 class="abschnitt" ref={a.name === ziel?.thema ? zielKopf : undefined}>
                  <button type="button" aria-expanded={offen} onClick={() => klappe(a)}>
                    <span class="abschnitt-pfeil" aria-hidden="true">
                      {offen ? '▾' : '▸'}
                    </span>
                    <span>{a.name}</span> <span class="zahl">{a.art === 'abgehakt' ? a.punkte.length : ohneHaken(a.punkte)}</span>
                  </button>
                </h2>
                {offen && (
                  <ul>
                    {a.punkte.map((punkt) => (
                      <Zeile key={punkt.id} punkt={punkt} art={a.art} heute={heute} gesperrt={gesperrt} setze={setze} />
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </>
      )}
      <KartenHinweise hinweis={null} fehler={fehler} />
    </section>
  );
}
