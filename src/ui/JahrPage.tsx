import type { JSX } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { GestureFilter } from '../ink/gestures';
import { InkSurface } from '../ink/surface';
import type { Page } from '../ink/types';
import { todayVienna, type Day } from '../lib/dates';
import { excelStandPath, GEBURTSTAGE_PATH, sperrenCsvPath, TERMINE_PATH } from '../lib/filenames';
import { geburtstageAm, parseGeburtstage, type Geburtstag } from '../lib/geburtstage';
import { sperrenImJahr, type DateiStand } from '../lib/jahrSperren';
import { parseTermine, termineAm, termineBis, type Termin } from '../lib/termine';
import { agendaInfo, jahrTagInfo, type JahrTag } from '../pages/agenda';
import { parseHalbjahr, type Haelfte } from '../pages/jahr';
import { jahresuebersichtBlatt, jahresuebersichtMarken, jahrplanerBlatt, jahrplanerMarken, type JahrBlatt } from '../pages/layouts';
import type { SyncEngine } from '../sync/engine';
import { watchCards } from './cardGestures';
import { cardStyle, placeLayer } from './cardStyle';
import { listFrom } from './lastAnswers';
import { routeHash, type Route } from './router';
import { Icon } from './Toolbar';
import { OHNE_NETZ, UNLESBAR, useVaultText } from './useVaultText';

// Die Jahresseiten: der Jahresplaner (12 Monate) und die Jahresübersicht je Halbjahr. Sie sind nur zum Ansehen und keine
// Seitendateien: Es gibt keine `PageSession`, und es wird nie etwas geschrieben. Das Blatt (Papier, Rahmen, Tage) und seine Marken
// (heute, Termine, Geburtstage, Sperren und die Zeile zum Stand) liegen als Hintergrund auf einer Schreibfläche, die nur ansehen
// lässt: schieben und zoomen. Darüber liegen durchsichtige Links in Seiteneinheiten, die mit der Seite wandern. Ein Tipp mit Finger,
// Stift oder Maus öffnet sie. Was ein Finger auf ihnen zieht oder zoomt, und das Rad, gehen an die Seite (`watchCards`, wie bei den
// Karten der Tagesseite), und ein Handballen öffnet nichts.

/**
 * Testzugang wie in `PageView`, nur lesen und ohne Geheimnisse, solange die Seite steht: die Seite der Fläche (ohne Striche),
 * Seiteneinheiten in Bildschirmkoordinaten und der Hintergrund, den die Fläche gerade zeigt, mit allem, was nur auf dem Bildschirm steht.
 */
type TestAccess = { currentPage(): Page; toClient(x: number, y: number): { x: number; y: number }; screenBackground(): string };
const testAccessHolder = (): { __notizbuch?: TestAccess } => window as unknown as { __notizbuch?: TestAccess };

/** Was `useVaultText` von einer Datei weiß, so wie `sperrenImJahr` es braucht. */
function dateiStand(text: ReturnType<typeof useVaultText>): DateiStand {
  if (text === undefined) return 'laedt';
  if (text === null) return 'fehlt';
  if (text === OHNE_NETZ) return 'ohneNetz';
  if (text === UNLESBAR) return 'unlesbar';
  return { text };
}

/** Der Teil der Zeile zum Stand, wenn `Termine.md` weder auf dem Gerät liegt noch sich ohne Netz holen lässt. */
const TERMINE_OHNE_NETZ = 'Termine ohne Netz nicht geladen';

/**
 * Die Termine aus `Termine.md` für eine Jahresseite und ihr Teil der Zeile zum Stand. Anders als bei `useTermine` (Woche, Monat) heißt
 * „ohne Netz nicht zu holen“ hier nicht „keine Termine“: Die Zeile sagt es, gezeichnet wird keiner, und kommt das Netz zurück, liest die
 * Seite die Datei von selbst, wie die Sperren. Gelesen wird wie dort, mit `parseTermine`.
 */
function useJahrTermine(engine: SyncEngine): { termine: Termin[]; stand: string } {
  const text = useVaultText(engine, TERMINE_PATH, { ohneNetz: true });
  const termine = useMemo(() => listFrom(typeof text === 'string' ? text : null, parseTermine), [text]);
  return { termine, stand: text === OHNE_NETZ ? TERMINE_OHNE_NETZ : termineBis(termine) };
}

/** Der Teil der Zeile zum Stand, wenn `Geburtstage.md` weder auf dem Gerät liegt noch sich ohne Netz holen lässt. */
const GEBURTSTAGE_OHNE_NETZ = 'Geburtstage ohne Netz nicht geladen';

/**
 * Die Geburtstage und Jahrestage aus `Geburtstage.md` für eine Jahresseite, wie die Termine (`useJahrTermine`): Ohne Netz und ohne
 * Kopie sagt es die Zeile zum Stand, gezeichnet wird keiner, und kommt das Netz zurück, liest die Seite die Datei von selbst. Sonst hat
 * die Zeile keinen Teil für sie. Gelesen wird wie in Woche und Monat (`useGeburtstage`), mit `parseGeburtstage`.
 */
function useJahrGeburtstage(engine: SyncEngine): { geburtstage: Geburtstag[]; stand: string } {
  const text = useVaultText(engine, GEBURTSTAGE_PATH, { ohneNetz: true });
  const geburtstage = useMemo(() => listFrom(typeof text === 'string' ? text : null, parseGeburtstage), [text]);
  return { geburtstage, stand: text === OHNE_NETZ ? GEBURTSTAGE_OHNE_NETZ : '' };
}

/** Die Zeile zum Stand aus ihren Teilen: Leere Teile fehlen, die übrigen trennt ein Punkt. */
const standAus = (teile: string[]): string => teile.filter((t) => t !== '').join(' · ');

type BlattProps = {
  /** Die offene Seite: Ihr Schalter ist hervorgehoben. */
  route: Route;
  blatt: JahrBlatt;
  /** Was nur auf dem Bildschirm über dem Blatt steht (SVG): heute, die Daten und die Zeile zum Stand. */
  marken: string;
  /** Die Angaben eines Tages für seinen Link, zum Beispiel `1 Termin`. Leer heißt: keine. */
  angaben(day: Day): string;
};

/** Eine Jahresseite auf dem Bildschirm: das Blatt mit seinen Marken auf einer Fläche zum Ansehen und darüber die Links. */
function Blatt({ route, blatt, marken, angaben }: BlattProps): JSX.Element {
  const stage = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const ebene = useRef<HTMLElement>(null);
  const surface = useRef<InkSurface | null>(null);
  // Ein Tor gegen Handballen für Fläche und Links: Was ein Handballen auf einem Link auslöst, verwirft `watchCards`.
  const [filter] = useState(() => new GestureFilter());
  const hintergrund = useMemo(() => blatt.background() + marken, [blatt, marken]);
  // Der neueste Hintergrund für den Aufbau der Fläche: Sie entsteht deswegen nicht neu.
  const hintergrundJetzt = useRef(hintergrund);
  hintergrundJetzt.current = hintergrund;

  // Die Fläche entsteht, bevor der Browser die Seite zum ersten Mal zeigt (darum `useLayoutEffect`): Sonst stünde ein Bild lang die
  // leere Bühne da. Kein `onTap` und keine Nachbarn: Geöffnet wird über die Links, geblättert über die Leiste oben.
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const view = new InkSurface(el, {
      readOnly: true,
      sigma: 1,
      prediction: false,
      filter,
      onChange: () => {},
      // Die Links liegen im Maßstab der Seite und wandern mit ihr.
      onView: (now) => placeLayer(ebene.current, now),
    });
    view.zeigeBlatt(hintergrundJetzt.current);
    surface.current = view;
    const access: TestAccess = {
      currentPage: () => view.getPage(),
      toClient: (x, y) => view.toClient(x, y),
      screenBackground: () => view.shownBackground,
    };
    testAccessHolder().__notizbuch = access;
    return () => {
      if (testAccessHolder().__notizbuch === access) delete testAccessHolder().__notizbuch;
      surface.current = null;
      view.destroy();
    };
  }, [filter]);

  // Neue Marken (Termine, Geburtstage oder Sperren sind gelesen oder haben sich geändert) zeigt dieselbe Fläche: Ansicht und Zoom
  // bleiben. Beim Aufbau zeigt sie das Blatt schon.
  useEffect(() => {
    const view = surface.current;
    if (view && view.shownBackground !== hintergrund) view.zeigeBlatt(hintergrund);
  }, [hintergrund]);

  // Die Links fangen ab, was auf ihnen beginnt. Ein Finger, der dort zieht, zwei Finger, die zoomen, und das Rad gehen an die Seite.
  useEffect(() => {
    const inStage = stage.current;
    const surfaceHost = host.current;
    const around = frame.current;
    if (!inStage || !surfaceHost || !around) return;
    return watchCards({ stage: inStage, host: surfaceHost, frame: around, surface: () => surface.current, filter });
  }, [filter]);

  const hier = routeHash(route);
  return (
    <div class="seite">
      <div class="buehne" ref={stage}>
        <div class="flaeche" data-testid="surface" ref={host} />
        {/* Wie auf Seiten ohne Werkzeugleiste: der Weg zurück zur ganzen Seite. Er steht vor den Links, damit ihn die Tabulatortaste vor
            ihnen erreicht. Zu sehen ist er trotzdem darüber (`.ganze-seite` liegt mit z-index über der Ebene der Links). */}
        <button type="button" class="tb ganze-seite" aria-label="Ganze Seite" title="Ganze Seite" onClick={() => surface.current?.zoomToFit()}>
          <Icon name="fit" />
        </button>
        <div class="karten-rahmen" ref={frame}>
          <nav class="karten jahrziele" aria-label="Ziele dieser Seite" ref={ebene}>
            {/* Dieselbe Woche steht im Jahresplaner oft zweimal (am Ende eines Monats und am Anfang des nächsten). Die Liste bleibt,
                wie sie ist, darum zählt ihre Stelle. */}
            {blatt.ziele.map((ziel, i) => {
              const href = routeHash({ view: ziel.art, key: ziel.key });
              const info = ziel.art === 'tag' ? angaben(ziel.key) : '';
              return (
                <a
                  key={i}
                  class="jahrziel"
                  href={href}
                  aria-label={info ? `${ziel.label}, ${info}` : ziel.label}
                  // Nur ein Schalter führt auf die offene Seite.
                  aria-current={href === hier ? 'page' : undefined}
                  // Der Link lässt sich nicht wegziehen (Ziehen und Ablegen): Ein Finger, der hier zieht, verschiebt die Seite.
                  draggable={false}
                  style={cardStyle(ziel.rect)}
                />
              );
            })}
          </nav>
        </div>
      </div>
    </div>
  );
}

type SeitenProps = { route: Route; engine: SyncEngine; heute: Day; jahr: number };

/** Der Jahresplaner: zwölf Monate, Punkte für Termine und Geburtstage, unten wie weit die Termine reichen und was ohne Netz fehlt. */
function Planer({ route, engine, heute, jahr }: SeitenProps): JSX.Element {
  const { termine, stand: termineStand } = useJahrTermine(engine);
  const { geburtstage, stand: geburtstageStand } = useJahrGeburtstage(engine);
  const stand = standAus([termineStand, geburtstageStand]);
  const blatt = useMemo(() => jahrplanerBlatt(jahr), [jahr]);
  const marken = useMemo(() => jahrplanerMarken(jahr, { heute, termine, geburtstage, stand }), [jahr, heute, termine, geburtstage, stand]);
  // Gezählt wie in Woche und Monat: Geburtstage, Jahrestage und Termine.
  const angaben = (day: Day) => agendaInfo({ geburtstage: geburtstageAm(geburtstage, day), termine: termineAm(termine, day), prioritaeten: [] });
  return <Blatt route={route} blatt={blatt} marken={marken} angaben={angaben} />;
}

/** Die Jahresübersicht eines Halbjahres: je Tag Feiertag, Geburtstage, Sperren beider Fachlinien und Termine, unten woher sie kommen. */
function Uebersicht({ route, engine, heute, jahr, haelfte }: SeitenProps & { haelfte: Haelfte }): JSX.Element {
  const { termine, stand: termineStand } = useJahrTermine(engine);
  const { geburtstage, stand: geburtstageStand } = useJahrGeburtstage(engine);
  // Die vier Dateien der Sperren dieses Jahres liest nur die Übersicht. Liegt eine weder auf dem Gerät noch lässt sie sich ohne Netz
  // holen, sagt es die Zeile zum Stand, und kommt das Netz zurück, liest die Seite sie von selbst.
  const excelIB = useVaultText(engine, excelStandPath('IB', jahr), { ohneNetz: true });
  const listeIB = useVaultText(engine, sperrenCsvPath('IB', jahr), { ohneNetz: true });
  const excelLehne = useVaultText(engine, excelStandPath('Lehne', jahr), { ohneNetz: true });
  const listeLehne = useVaultText(engine, sperrenCsvPath('Lehne', jahr), { ohneNetz: true });
  const ib = useMemo(() => sperrenImJahr('IB', jahr, dateiStand(excelIB), dateiStand(listeIB)), [jahr, excelIB, listeIB]);
  const lehne = useMemo(() => sperrenImJahr('Lehne', jahr, dateiStand(excelLehne), dateiStand(listeLehne)), [jahr, excelLehne, listeLehne]);
  const blatt = useMemo(() => jahresuebersichtBlatt(jahr, haelfte), [jahr, haelfte]);
  const tag = useCallback(
    (day: Day): JahrTag => ({
      geburtstage: geburtstageAm(geburtstage, day),
      termine: termineAm(termine, day),
      sperrenIB: ib.tage.get(day) ?? [],
      sperrenLehne: lehne.tage.get(day) ?? [],
    }),
    [termine, geburtstage, ib, lehne],
  );
  const stand = standAus([ib.stand, lehne.stand, termineStand, geburtstageStand]);
  const marken = useMemo(() => jahresuebersichtMarken(jahr, haelfte, { heute, tag, stand }), [jahr, haelfte, heute, tag, stand]);
  return <Blatt route={route} blatt={blatt} marken={marken} angaben={(day) => jahrTagInfo(tag(day))} />;
}

/**
 * Eine Jahresseite, für die Ansichten `jahr` (Jahresplaner) und `halbjahr` (Jahresübersicht). Ihre Daten liest sie nur, solange
 * sie offen ist. Die App baut sie für jede Adresse neu (`key`).
 */
export function JahrPage(p: { route: Route; engine: SyncEngine }): JSX.Element {
  // Heute, solange die Seite offen ist (wie in `PageView`): Die Markierung soll nicht mitten im Ansehen springen.
  const [heute] = useState(() => todayVienna());
  const halbjahr = p.route.view === 'halbjahr' ? parseHalbjahr(p.route.key) : null;
  return halbjahr ? (
    <Uebersicht route={p.route} engine={p.engine} heute={heute} jahr={halbjahr.jahr} haelfte={halbjahr.haelfte} />
  ) : (
    <Planer route={p.route} engine={p.engine} heute={heute} jahr={Number(p.route.key.slice(0, 4))} />
  );
}
