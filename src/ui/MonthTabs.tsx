import { MONTHS } from '../lib/dates';

const SHORT = ['JÄN', 'FEB', 'MÄR', 'APR', 'MAI', 'JUN', 'JUL', 'AUG', 'SEP', 'OKT', 'NOV', 'DEZ'];

type Props = {
  /** Die Reiter gehören zu diesem Jahr: Jänner bis Dezember. */
  year: number;
  /** Der Monat der Seite, die gerade offen ist, als `YYYY-MM`. Sein Reiter ist hervorgehoben. */
  current: string;
  /** Eine Jahresseite ist offen: Dann ist der Reiter „JAHR“ hervorgehoben. */
  jahrAktiv?: boolean;
};

/** Reiter am rechten Rand, wie bei einem Kalender mit Griffregister: Ein Tipp öffnet den Monat, „JAHR“ unter DEZ den Jahresplaner. */
export function MonthTabs({ year, current, jahrAktiv }: Props) {
  return (
    <nav class="monatsreiter" aria-label="Monate">
      {SHORT.map((short, i) => {
        const key = `${String(year).padStart(4, '0')}-${String(i + 1).padStart(2, '0')}`;
        return (
          <a key={key} class="reiter" href={`#/monat/${key}`} aria-label={`${MONTHS[i]} ${year}`} aria-current={key === current ? 'true' : undefined}>
            {short}
          </a>
        );
      })}
      <a class="reiter jahr" href={`#/jahr/${year}`} aria-label={`Jahr ${year}`} aria-current={jahrAktiv ? 'true' : undefined}>
        JAHR
      </a>
    </nav>
  );
}
