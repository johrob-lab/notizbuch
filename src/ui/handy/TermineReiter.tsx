import type { JSX } from 'preact';
import type { Day } from '../../lib/dates';
import { GEBURTSTAGE_PATH, TERMINE_PATH } from '../../lib/filenames';
import { parseGeburtstage } from '../../lib/geburtstage';
import { parseTermine, type Termin } from '../../lib/termine';
import { termineTage } from '../../lib/termineTage';
import { geburtstagItem } from '../../pages/agenda';
import type { SyncEngine } from '../../sync/engine';
import { OHNE_NETZ, UNLESBAR, useVaultText } from '../useVaultText';
import { tagUeberschrift } from './handyText';

/** `ganztägig`, `HH:MM bis HH:MM` oder nur `HH:MM`. */
function zeit(t: Termin): string {
  if (t.allDay || t.start === undefined) return 'ganztägig';
  return t.end === undefined ? t.start : `${t.start} bis ${t.end}`;
}

/** Der Reiter „Termine“ am iPhone: Termine und Geburtstage ab heute, nur zum Lesen. */
export function TermineReiter(props: { engine: SyncEngine; heute: Day }): JSX.Element {
  const termineText = useVaultText(props.engine, TERMINE_PATH, { ohneNetz: true });
  const geburtstageText = useVaultText(props.engine, GEBURTSTAGE_PATH, { ohneNetz: true });
  if (termineText === OHNE_NETZ) return <p>Termine: ohne Netz nicht geladen</p>;
  if (termineText === undefined) return <p>Termine werden geladen …</p>;
  const lesbar = (text: typeof termineText | typeof geburtstageText): string => (typeof text === 'string' ? text : '');
  const tage = termineTage(
    parseTermine(lesbar(termineText)),
    parseGeburtstage(lesbar(geburtstageText === UNLESBAR ? null : geburtstageText)),
    props.heute,
  );
  if (tage.length === 0) return <p>Keine Termine</p>;
  return (
    <div class="handy-termine">
      {tage.map((t) => {
        const geburtstag = geburtstagItem(t.geburtstage);
        return (
          <section key={t.tag}>
            <h2>{tagUeberschrift(t.tag, props.heute)}</h2>
            {geburtstag && <p>{geburtstag.text}</p>}
            {t.termine.length > 0 && (
              <ul>
                {t.termine.map((x, i) => (
                  <li key={i}>
                    <span>{zeit(x)}</span> <strong>{x.title}</strong>
                    {x.place && (
                      <>
                        {' '}
                        <span class="ort">{x.place}</span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
