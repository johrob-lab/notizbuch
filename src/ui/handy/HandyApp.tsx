import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { addDays, type Day } from '../../lib/dates';
import { datenBehalten } from '../../lib/datenBehalten';
import type { SyncEngine } from '../../sync/engine';
import type { GitHubClient } from '../../sync/github';
import { BriefingCard } from '../BriefingCard';
import { PunkteListe } from '../PunkteListe';
import { leseAdresse } from '../router';
import { StatusPill } from '../StatusPill';
import { useKopie } from '../useKopie';
import { useMeldungen } from '../useMeldungen';
import { kopfDatum, kopieZeile, naechsterTag, tastaturHoehe, ueberstand } from './handyText';
import { SucheReiter } from './SucheReiter';
import { TermineReiter } from './TermineReiter';

// Die Handy-Ansicht (Gerät „iPhone“): eine schmale Spalte mit Kopf, Inhalt und vier Reitern unten (Briefing, To-Dos, Termine, Suche).
// Sie ersetzt am iPhone die Seiten mit Schreibfläche. Reiter, Tag und die offene Kopie der Notizen gehören dieser Ansicht und bleiben,
// auch wenn man in die Einstellungen geht und zurück: Die Einstellungen zeichnet sie selbst (`einstellungen`). Die vier Reiter bleiben
// eingehängt, auch wenn ein anderer dran ist oder die Einstellungen offen sind, sie sind dann nur versteckt: Halb Getipptes, das
// Suchwort und die Treffer gehen bei einem Blick woandershin nicht verloren. Nur ein Schritt auf einen anderen Tag zeichnet die Karte
// neu, wie das Blättern am iPad.

type Reiter = 'briefing' | 'todos' | 'termine' | 'suche';
/** Was der Inhalt gerade zeigt: einen der Reiter oder die Einstellungen. */
type Ansicht = Reiter | 'einstellungen';

const REITER: { id: Reiter; name: string }[] = [
  { id: 'briefing', name: 'Briefing' },
  { id: 'todos', name: 'To-Dos' },
  { id: 'termine', name: 'Termine' },
  { id: 'suche', name: 'Suche' },
];

type Props = {
  engine: SyncEngine;
  client: GitHubClient;
  repo: string;
  heute: Day;
  /** Das zweite Fenster eines Geräts: kein Stand des Abgleichs im Kopf. */
  passive: boolean;
  /** Der Hinweis zum Start (zum Beispiel, dass der Zugang bald abläuft), wie in der Leiste am iPad. */
  startNotice?: string | null;
  /** Die Seite der Einstellungen, wenn sie offen ist, sonst `null`. */
  einstellungen: ComponentChildren | null;
  onEinstellungen(): void;
  onZurueck(): void;
};

export function HandyApp({ engine, client, repo, heute, passive, startNotice, einstellungen, onEinstellungen, onZurueck }: Props): JSX.Element {
  const [reiter, setReiter] = useState<Reiter>('briefing');
  const [tag, setTag] = useState<Day>(heute);
  /** Das Thema, das in der Liste aufgeht. Jeder Tipp auf ein Thema zählt `nr` hoch, auch ein zweiter auf dasselbe. */
  const [ziel, setZiel] = useState<{ thema: string; nr: number } | null>(null);
  const kopie = useKopie(client, repo);
  const inhalt = useRef<HTMLDivElement>(null);
  // Konfliktkopie, Fehler beim Abgleich und der Hinweis zum Start: Am iPhone gibt es keine Leiste, sie stehen unter dem Kopf.
  const { liste: meldungen } = useMeldungen(engine, startNotice);
  const ansicht: Ansicht = einstellungen !== null ? 'einstellungen' : reiter;

  // Die Kopie der Notizen ist für die Suche und die Einstellungen da: beim Start auffrischen und jedes Mal, wenn die App wieder in den
  // Vordergrund kommt (am iPhone bleibt sie oft tagelang im Hintergrund offen), und den Speicher bitten, sie zu behalten.
  useEffect(() => {
    void kopie.auffrischen();
    datenBehalten();
    const sichtbar = () => {
      if (document.visibilityState === 'visible') void kopie.auffrischen();
    };
    document.addEventListener('visibilitychange', sichtbar);
    return () => document.removeEventListener('visibilitychange', sichtbar);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Alle Ansichten scrollen im selben Inhalt. Jede behält ihre Stelle: Was der Inhalt beim Scrollen erreicht, gilt für die Ansicht, die
  // er gerade zeigt, und kommt man zu ihr zurück, steht sie wieder dort. Gemerkt wird beim Scrollen, denn beim Wechsel ist die alte
  // Ansicht schon versteckt, und der Browser hat die Stelle dann schon an den neuen Inhalt angepasst.
  const stellen = useRef<Partial<Record<Ansicht, number>>>({});
  const gezeigt = useRef<Ansicht>(ansicht);
  useEffect(() => {
    const liste = inhalt.current;
    if (!liste) return;
    const merken = () => {
      stellen.current[gezeigt.current] = liste.scrollTop;
    };
    liste.addEventListener('scroll', merken, { passive: true });
    return () => liste.removeEventListener('scroll', merken);
  }, []);
  useLayoutEffect(() => {
    if (gezeigt.current === ansicht) return;
    gezeigt.current = ansicht;
    if (inhalt.current) inhalt.current.scrollTop = stellen.current[ansicht] ?? 0;
  }, [ansicht]);

  /** Ob ein Link den Tag im Briefing geöffnet hat: Das ist ein kurzer Blick. Wer danach blättert, bleibt auf seinem Tag. */
  const ausLink = useRef(false);
  const blaettere = (zu: (tag: Day) => Day) => {
    ausLink.current = false;
    setTag(zu);
  };
  /** Zeigt diesen Tag von oben, auch wenn das Briefing schon dran ist: Dann wechselt kein Reiter, der die Stelle setzt. */
  const zeigeTag = (neu: Day) => {
    stellen.current.briefing = 0;
    if (gezeigt.current === 'briefing' && inhalt.current) inhalt.current.scrollTop = 0;
    setTag(neu);
  };

  // Wechselt „heute“ (die App war über Nacht im Hintergrund), folgt der Tag mit, wenn man nicht geblättert hat.
  const alteHeute = useRef(heute);
  useEffect(() => {
    const neu = naechsterTag(tag, alteHeute.current, heute, ausLink.current);
    alteHeute.current = heute;
    ausLink.current = false;
    if (neu !== tag) zeigeTag(neu);
  }, [heute]);

  // Links auf einen Tag oder in die Liste der offenen Punkte führen am iPad auf eine andere Seite. Hier wechseln sie den Reiter, egal wo
  // im Inhalt sie stehen, und die Adresse bleibt, wie sie ist. Jeder andere Link bleibt dem Browser. Gehört wird am Fenster: Hinge der
  // Hörer am Inhalt, wäre der für Safari im Ganzen ein Knopf und blitzte am iPhone bei jedem Tipp auf bloßen Text grau auf.
  useEffect(() => {
    const beiTipp = (e: MouseEvent) => {
      const href = e.target instanceof Element ? e.target.closest('a')?.getAttribute('href') : null;
      const seite = leseAdresse(href ?? '');
      if (seite?.view === 'todos') {
        // Ins Bild rückt das Thema die Liste selbst, und zwar erst, wenn der Reiter da ist und oben seine gemerkte Stelle gesetzt ist.
        // Ohne Thema in der Adresse bleibt sie, wie sie ist: Eines ohne Namen hat sie nicht.
        setZiel((vorher) => ({ thema: seite.key, nr: (vorher?.nr ?? 0) + 1 }));
        setReiter('todos');
      } else if (seite?.view === 'tag') {
        zeigeTag(seite.key);
        ausLink.current = true;
        setReiter('briefing');
      } else {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener('click', beiTipp);
    return () => window.removeEventListener('click', beiTipp);
  }, []);

  // Die Tastatur verkleinert nur den sichtbaren Teil (`visualViewport`), nicht das Fenster: Der Inhalt reicht weiter bis unter die
  // Tastatur, und ein Formular an seinem Ende (Ergänzen im Briefing, der Zugang in den Einstellungen) ließe sich nicht über sie
  // schieben. Liegt der Fokus in einem Formular im Inhalt, bekommt der Inhalt darum unten so viel Platz dazu, wie die Tastatur
  // verdeckt (`--tastatur`, app.css), und scrollt so weit, dass das Formular samt seinen Knöpfen über ihr steht. Geht die Tastatur zu
  // oder der Fokus aus dem Formular, fällt der Platz wieder weg. Springt der Fokus bei offener Tastatur in ein anderes Feld oder
  // aus den Formularen heraus, meldet iOS keine neue Größe: Die Ansicht rechnet dann beim Fokuswechsel (`focusin`) neu. Bei
  // geschlossener Tastatur tut der Fokuswechsel nichts.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const nachziehen = () => {
      const liste = inhalt.current;
      if (!liste) return;
      const feld = document.activeElement;
      const form = feld instanceof HTMLElement ? feld.closest('form') : null;
      if (!form || !liste.contains(form)) {
        liste.style.removeProperty('--tastatur');
        return;
      }
      const tastatur = tastaturHoehe(window.innerHeight, vv);
      if (tastatur > 0) liste.style.setProperty('--tastatur', `${tastatur}px`);
      else liste.style.removeProperty('--tastatur');
      liste.scrollTop += ueberstand(form.getBoundingClientRect().bottom, vv);
    };
    vv.addEventListener('resize', nachziehen);
    vv.addEventListener('scroll', nachziehen);
    const beiFokus = () => {
      if (tastaturHoehe(window.innerHeight, vv) > 0) nachziehen();
    };
    document.addEventListener('focusin', beiFokus);
    return () => {
      document.removeEventListener('focusin', beiFokus);
      vv.removeEventListener('resize', nachziehen);
      vv.removeEventListener('scroll', nachziehen);
    };
  }, []);

  const { wort, datum } = kopfDatum(tag, heute);
  return (
    <div class="handy">
      {ansicht === 'einstellungen' ? (
        <header class="handy-kopf">
          <button type="button" class="handy-knopf" onClick={onZurueck}>
            ‹ Zurück
          </button>
          <h1 class="handy-titel">Einstellungen</h1>
        </header>
      ) : (
        <header class="handy-kopf">
          {ansicht === 'briefing' ? (
            <div class="handy-tag">
              <button type="button" class="handy-knopf" aria-label="Tag zurück" onClick={() => blaettere((t) => addDays(t, -1))}>
                ‹
              </button>
              <button type="button" class="handy-knopf handy-datum" aria-label="Zu heute" onClick={() => blaettere(() => heute)}>
                <span class="handy-wort">{wort}</span>
                <span>{datum}</span>
              </button>
              <button type="button" class="handy-knopf" aria-label="Tag vor" onClick={() => blaettere((t) => addDays(t, 1))}>
                ›
              </button>
            </div>
          ) : (
            <h1 class="handy-titel">{REITER.find((r) => r.id === ansicht)?.name}</h1>
          )}
          {!passive && <StatusPill engine={engine} hideWhenSaved />}
          <button type="button" class="handy-knopf handy-zahnrad" aria-label="Einstellungen" onClick={onEinstellungen}>
            ⚙
          </button>
        </header>
      )}
      {meldungen}
      {/* Der einzige Bereich, der scrollt. Was nicht dran ist, ist nur versteckt (`hidden`) und bleibt, wie es war. */}
      <div class="handy-inhalt" ref={inhalt}>
        <div class="handy-ansicht" hidden={ansicht !== 'briefing'}>
          <BriefingCard engine={engine} day={tag} key={tag} />
        </div>
        <div class="handy-ansicht" hidden={ansicht !== 'todos'}>
          <PunkteListe engine={engine} heute={heute} ziel={ziel} />
        </div>
        <div class="handy-ansicht" hidden={ansicht !== 'termine'}>
          <TermineReiter engine={engine} heute={heute} />
        </div>
        <div class="handy-ansicht" hidden={ansicht !== 'suche'}>
          <SucheReiter kopie={kopie} heute={heute} aktiv={ansicht === 'suche'} bereich={inhalt} />
        </div>
        {einstellungen !== null && (
          <div class="handy-ansicht">
            {einstellungen}
            <p class="handy-kopie">Kopie der Notizen: {kopieZeile(kopie.stand, kopie.laeuft, Date.now())}</p>
          </div>
        )}
      </div>
      {ansicht !== 'einstellungen' && (
        <nav class="handy-reiter" aria-label="Ansicht">
          {REITER.map((r) => (
            <button key={r.id} type="button" class="handy-reiter-knopf" aria-current={reiter === r.id ? 'page' : undefined} onClick={() => setReiter(r.id)}>
              {r.name}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
