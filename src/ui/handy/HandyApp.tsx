import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { addDays, type Day } from '../../lib/dates';
import type { SyncEngine } from '../../sync/engine';
import type { GitHubClient } from '../../sync/github';
import { BriefingCard } from '../BriefingCard';
import { StatusPill } from '../StatusPill';
import { useKopie } from '../useKopie';
import { useMeldungen } from '../useMeldungen';
import { kopfDatum, kopieZeile, naechsterTag, ueberstand } from './handyText';
import { SucheReiter } from './SucheReiter';
import { TermineReiter } from './TermineReiter';

// Die Handy-Ansicht (Gerät „iPhone“): eine schmale Spalte mit Kopf, Inhalt und drei Reitern unten (Briefing, Termine, Suche). Sie
// ersetzt am iPhone die Seiten mit Schreibfläche. Reiter, Tag und die offene Kopie der Notizen gehören dieser Ansicht und bleiben,
// auch wenn man in die Einstellungen geht und zurück: Die Einstellungen zeichnet sie selbst (`einstellungen`).

type Reiter = 'briefing' | 'termine' | 'suche';

const REITER: { id: Reiter; name: string }[] = [
  { id: 'briefing', name: 'Briefing' },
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
  const kopie = useKopie(client, repo);
  const inhalt = useRef<HTMLDivElement>(null);
  // Konfliktkopie, Fehler beim Abgleich und der Hinweis zum Start: Am iPhone gibt es keine Leiste, sie stehen unter dem Kopf.
  const { liste: meldungen } = useMeldungen(engine, startNotice);

  // Wechselt „heute“ (die App war über Nacht im Hintergrund), folgt der Tag mit, wenn man nicht geblättert hat.
  const alteHeute = useRef(heute);
  useEffect(() => {
    const vorher = alteHeute.current;
    alteHeute.current = heute;
    if (vorher !== heute) setTag((jetzt) => naechsterTag(jetzt, vorher, heute));
  }, [heute]);

  // Die Kopie der Notizen ist für die Suche und die Einstellungen da: einmal auffrischen, und den Speicher bitten, sie zu behalten.
  useEffect(() => {
    void kopie.auffrischen();
    Promise.resolve(navigator.storage?.persist?.()).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Die Tastatur verkleinert nur den sichtbaren Teil (`visualViewport`), nicht das Fenster: Liegt der Fokus in einem Formular
  // (Ergänzen im Briefing, Suchen), scrollt der Inhalt so weit, dass das Formular über der Tastatur steht.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const nachziehen = () => {
      const feld = document.activeElement;
      const liste = inhalt.current;
      const form = feld instanceof HTMLElement ? feld.closest('form') : null;
      if (!liste || !form || !liste.contains(form)) return;
      liste.scrollTop += ueberstand(form.getBoundingClientRect().bottom, vv);
    };
    vv.addEventListener('resize', nachziehen);
    vv.addEventListener('scroll', nachziehen);
    return () => {
      vv.removeEventListener('resize', nachziehen);
      vv.removeEventListener('scroll', nachziehen);
    };
  }, []);

  if (einstellungen !== null) {
    return (
      <div class="handy">
        <header class="handy-kopf">
          <button type="button" class="handy-knopf" onClick={onZurueck}>
            ‹ Zurück
          </button>
          <h1 class="handy-titel">Einstellungen</h1>
        </header>
        {meldungen}
        <div class="handy-inhalt">
          {einstellungen}
          <p class="handy-kopie">Kopie der Notizen: {kopieZeile(kopie.stand, kopie.laeuft, Date.now())}</p>
        </div>
      </div>
    );
  }

  return (
    <div class="handy">
      <header class="handy-kopf">
        {reiter === 'briefing' ? (
          <div class="handy-tag">
            <button type="button" class="handy-knopf" aria-label="Tag zurück" onClick={() => setTag((t) => addDays(t, -1))}>
              ‹
            </button>
            <button type="button" class="handy-knopf handy-datum" aria-label="Zu heute" onClick={() => setTag(heute)}>
              {kopfDatum(tag, heute)}
            </button>
            <button type="button" class="handy-knopf" aria-label="Tag vor" onClick={() => setTag((t) => addDays(t, 1))}>
              ›
            </button>
          </div>
        ) : (
          <h1 class="handy-titel">{reiter === 'termine' ? 'Termine' : 'Suche'}</h1>
        )}
        {!passive && <StatusPill engine={engine} hideWhenSaved />}
        <button type="button" class="handy-knopf handy-zahnrad" aria-label="Einstellungen" onClick={onEinstellungen}>
          ⚙
        </button>
      </header>
      {meldungen}
      <div class="handy-inhalt" ref={inhalt}>
        {reiter === 'briefing' && <BriefingCard engine={engine} day={tag} key={tag} />}
        {reiter === 'termine' && <TermineReiter engine={engine} heute={heute} />}
        {reiter === 'suche' && <SucheReiter kopie={kopie} heute={heute} />}
      </div>
      <nav class="handy-reiter" aria-label="Ansicht">
        {REITER.map((r) => (
          <button key={r.id} type="button" class="handy-reiter-knopf" aria-current={reiter === r.id ? 'page' : undefined} onClick={() => setReiter(r.id)}>
            {r.name}
          </button>
        ))}
      </nav>
    </div>
  );
}
