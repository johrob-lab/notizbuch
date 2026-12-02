import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { csvZeilen } from '../gehirn/daten';
import { readOnlyNodes } from './askRound';

/** Der Text einer CSV als Liste, eine Zeile je Punkt. */
const csvListe = (text: string) => (
  <ul>
    {csvZeilen(text).map((zeile, i) => (
      <li key={i}>{zeile}</li>
    ))}
  </ul>
);

/**
 * Eine Notiz aus der Kopie, nur zum Lesen: CSV als Liste, sonst als Markdown. `abschnitt` kommt in Sicht (Überschrift gleichen
 * Namens). Fehlt die Notiz (`text` ist `null`), steht ein Satz. Gemeinsam für „Frag Claude“ und die Suche am iPhone.
 */
export function LeseText({ pfad, text, abschnitt }: { pfad: string; text: string | null; abschnitt?: string }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || !abschnitt) return;
    const gesucht = abschnitt.trim().toLowerCase();
    const kopf = [...el.querySelectorAll('h1, h2, h3, h4, h5, h6')].find((h) => (h.textContent ?? '').trim().toLowerCase() === gesucht);
    kopf?.scrollIntoView({ block: 'start' });
  }, [pfad, abschnitt, text]);
  const csv = /\.csv$/i.test(pfad);
  return (
    <div ref={box} class="frag-antwort frag-lesetext">
      {text === null ? <p>Diese Notiz ist nicht mehr in der Kopie.</p> : csv ? csvListe(text) : readOnlyNodes(text)}
    </div>
  );
}
