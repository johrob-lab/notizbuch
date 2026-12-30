import { expect, test } from 'vitest';
import { sperrenImJahr } from '../../src/lib/jahrSperren';
import { EXCEL_KOPF } from '../../src/lib/sperrenExcel';

type ExcelTeil = { datum: string; abschnitt: string; von?: string; bis?: string; platz?: string; anzeigetext?: string; hinweis?: string; stand?: string };

const wert = (s: string): string => (s.includes(';') ? `"${s}"` : s);

/** Ein Excel-Stand wie vom Makro: BOM, CRLF, alle 36 Spalten. */
function excelCsv(zeilen: ExcelTeil[]): string {
  const kopf = EXCEL_KOPF.split(';');
  const records = zeilen.map((z) => {
    const werte: Record<string, string> = {
      Fachlinie: 'IB',
      Datum: z.datum,
      Abschnitt: z.abschnitt,
      von: z.von ?? '',
      bis: z.bis ?? '',
      Platz: z.platz ?? '',
      Anzeigetext: z.anzeigetext ?? '',
      'Hinweis Übernahme': z.hinweis ?? '',
      Stand: z.stand ?? '2026-11-26 09:40',
    };
    return kopf.map((k) => wert(werte[k] ?? '')).join(';');
  });
  return `\uFEFF${[EXCEL_KOPF, ...records].join('\r\n')}\r\n`;
}

type ListeTeil = { id: string; datum: string; abschnitt: string; von?: string; bis?: string; status: string };

/** Eine Liste wie von der Abendroutine, nur mit LF. */
function listeCsv(zeilen: ListeTeil[]): string {
  const kopf = 'ID;Fachlinie;Datum;Abschnitt;Abschnitt gelesen;Gleis;von;bis;Betra-Nr.;Sperre;Status;Hinweis;Stand';
  const records = zeilen.map((z) =>
    [z.id, 'IB', z.datum, z.abschnitt, '', '', z.von ?? '', z.bis ?? '', '', '', z.status, '', ''].map(wert).join(';'),
  );
  return `${[kopf, ...records].join('\n')}\n`;
}

test('Excel rows without a notebook mark show with their text', () => {
  const r = sperrenImJahr('IB', 2027, { text: excelCsv([{ datum: '2027-03-01', abschnitt: 'Muster Abschnitt 1', von: '08:00', bis: '14:00', stand: '2026-11-26 09:40' }]) }, 'fehlt');
  expect(r.tage.get('2027-03-01')).toEqual(['Muster Abschnitt 1 08:00-14:00']);
  expect(r.stand).toBe('Sperren IB: Excel-Stand vom 26.11.2026, 09:40');
});

test('for notebook Sperren the list wins: changed, struck and moved ones', () => {
  const excel = excelCsv([
    { datum: '2027-03-02', abschnitt: 'Muster Abschnitt 2', von: '08:00', hinweis: 'NB IB-2027-03-02-1 2026-11-25 19:05' },
    { datum: '2027-03-03', abschnitt: 'Muster Abschnitt 3', hinweis: 'im Notizbuch gestrichen | NB IB-2027-03-03-1 2026-11-25 19:05' },
    { datum: '2027-03-04', abschnitt: 'Muster Abschnitt 4', hinweis: 'NB IB-2027-03-04-1 2026-11-25 19:05' },
  ]);
  const liste = listeCsv([
    { id: 'IB-2027-03-02-1', datum: '2027-03-02', abschnitt: 'Muster Abschnitt 2', von: '10:00', status: 'gültig' },
    { id: 'IB-2027-03-03-1', datum: '2027-03-03', abschnitt: 'Muster Abschnitt 3', status: 'gestrichen' },
    { id: 'IB-2027-03-04-1', datum: '2027-03-04', abschnitt: 'Muster Abschnitt 4', status: 'gestrichen' },
    { id: 'IB-2027-03-05-1', datum: '2027-03-05', abschnitt: 'Muster Abschnitt 4', status: 'gültig' },
    { id: 'IB-2027-03-06-1', datum: '2027-03-06', abschnitt: 'Muster Abschnitt 6', status: 'unsicher' },
  ]);
  const r = sperrenImJahr('IB', 2027, { text: excel }, { text: liste });
  expect(r.tage.get('2027-03-02')).toEqual(['Muster Abschnitt 2 ab 10:00']);
  expect(r.tage.get('2027-03-03')).toBeUndefined();
  expect(r.tage.get('2027-03-04')).toBeUndefined();
  expect(r.tage.get('2027-03-05')).toEqual(['Muster Abschnitt 4']);
  expect(r.tage.get('2027-03-06')).toBeUndefined();
});

test('an Excel row typed by hand that the notebook also has shows once', () => {
  const excel = excelCsv([{ datum: '2027-03-01', abschnitt: 'muster  abschnitt 1', von: '08:00', bis: '14:00' }]);
  const liste = listeCsv([{ id: 'IB-2027-03-01-1', datum: '2027-03-01', abschnitt: 'Muster Abschnitt 1', von: '08:00', bis: '14:00', status: 'gültig' }]);
  expect(sperrenImJahr('IB', 2027, { text: excel }, { text: liste }).tage.get('2027-03-01')).toEqual(['Muster Abschnitt 1 08:00-14:00']);
});

test('without the list the notebook rows of Excel show, struck ones never', () => {
  const excel = excelCsv([
    { datum: '2027-03-02', abschnitt: 'Muster Abschnitt 2', hinweis: 'NB IB-2027-03-02-1 2026-11-25 19:05' },
    { datum: '2027-03-03', abschnitt: 'Muster Abschnitt 3', hinweis: 'im Notizbuch gestrichen | NB IB-2027-03-03-1 2026-11-25 19:05' },
  ]);
  const r = sperrenImJahr('IB', 2027, { text: excel }, 'ohneNetz');
  expect(r.tage.get('2027-03-02')).toEqual(['Muster Abschnitt 2']);
  expect(r.tage.get('2027-03-03')).toBeUndefined();
  expect(r.stand.endsWith(', Liste ohne Netz nicht geladen')).toBe(true);
});

test('while the list loads or is missing the notebook rows of Excel stay hidden, when it cannot be read they show', () => {
  const excel = excelCsv([
    { datum: '2027-03-02', abschnitt: 'Muster Abschnitt 2', hinweis: 'NB IB-2027-03-02-1 2026-11-25 19:05' },
    { datum: '2027-03-03', abschnitt: 'Muster Abschnitt 3', hinweis: 'im Notizbuch gestrichen | NB IB-2027-03-03-1 2026-11-25 19:05' },
    { datum: '2027-03-04', abschnitt: 'Muster Abschnitt 4' },
  ]);
  for (const liste of ['laedt', 'fehlt'] as const) {
    const r = sperrenImJahr('IB', 2027, { text: excel }, liste);
    expect(r.tage.get('2027-03-02')).toBeUndefined();
    expect(r.tage.get('2027-03-03')).toBeUndefined();
    expect(r.tage.get('2027-03-04')).toEqual(['Muster Abschnitt 4']);
  }
  const r = sperrenImJahr('IB', 2027, { text: excel }, 'unlesbar');
  expect(r.tage.get('2027-03-02')).toEqual(['Muster Abschnitt 2']);
  expect(r.tage.get('2027-03-03')).toBeUndefined();
  expect(r.tage.get('2027-03-04')).toEqual(['Muster Abschnitt 4']);
});

test('a list without a usable header counts as unreadable, a list with header and no rows is read', () => {
  const excel = excelCsv([
    { datum: '2027-03-02', abschnitt: 'Muster Abschnitt 2', hinweis: 'NB IB-2027-03-02-1 2026-11-25 19:05' },
    { datum: '2027-03-03', abschnitt: 'Muster Abschnitt 3', hinweis: 'im Notizbuch gestrichen | NB IB-2027-03-03-1 2026-11-25 19:05' },
  ]);
  // Falscher Kopf (Datum, Abschnitt und Status fehlen) und eine leere Datei: Die Zeilen mit Kennung stehen da, die gestrichenen
  // nicht, und die Zeile zum Stand sagt, dass die Liste nicht lesbar ist.
  for (const text of ['Kennung;Tag;Strecke;Stand\nIB-2027-03-02-1;2027-03-02;Muster Abschnitt 2;gültig\n', '']) {
    const r = sperrenImJahr('IB', 2027, { text: excel }, { text });
    expect(r.tage.get('2027-03-02')).toEqual(['Muster Abschnitt 2']);
    expect(r.tage.get('2027-03-03')).toBeUndefined();
    expect(r.stand).toBe('Sperren IB: Excel-Stand vom 26.11.2026, 09:40, Liste nicht lesbar');
  }
  // Richtiger Kopf ohne Zeilen: Die Liste ist gelesen und hat keine gültige Sperre, also auch keine aus dem Notizbuch.
  const leer = sperrenImJahr('IB', 2027, { text: excel }, { text: listeCsv([]) });
  expect(leer.tage.size).toBe(0);
  expect(leer.stand).toBe('Sperren IB: Excel-Stand vom 26.11.2026, 09:40');
});

test('places order a day, odd rows are skipped, nothing throws', () => {
  const excel = excelCsv([
    { datum: '2027-04-01', abschnitt: 'Muster Abschnitt 9', platz: '3' },
    { datum: '2027-04-01', abschnitt: 'Muster Abschnitt 8', anzeigetext: 'Beispiel; mit Strichpunkt', platz: '1' },
  ]);
  const liste = listeCsv([
    { id: 'IB-2027-04-01-2', datum: '2027-04-01', abschnitt: 'Muster Abschnitt 7', status: 'gültig' },
    { id: 'IB-2027-04-31-1', datum: '2027-04-31', abschnitt: 'Muster Abschnitt 6', status: 'gültig' },
    { id: 'IB-2028-01-01-1', datum: '2028-01-01', abschnitt: 'Muster Abschnitt 5', status: 'gültig' },
  ]);
  const r = sperrenImJahr('IB', 2027, { text: excel }, { text: liste });
  expect(r.tage.get('2027-04-01')).toEqual(['Beispiel; mit Strichpunkt', 'Muster Abschnitt 7', 'Muster Abschnitt 9']);
  expect([...r.tage.keys()]).toEqual(['2027-04-01']);
});

test('at the same place the list comes first, rows without a place last, each in file order', () => {
  const excel = excelCsv([
    { datum: '2027-04-02', abschnitt: 'Muster Abschnitt 1' },
    { datum: '2027-04-02', abschnitt: 'Muster Abschnitt 2', platz: '4' },
    { datum: '2027-04-02', abschnitt: 'Muster Abschnitt 3', platz: '2' },
  ]);
  const liste = listeCsv([
    { id: 'von Hand', datum: '2027-04-02', abschnitt: 'Muster Abschnitt 4', status: 'gültig' },
    { id: 'IB-2027-04-02-2', datum: '2027-04-02', abschnitt: 'Muster Abschnitt 5', bis: '06:00', status: 'gültig' },
  ]);
  expect(sperrenImJahr('IB', 2027, { text: excel }, { text: liste }).tage.get('2027-04-02')).toEqual([
    'Muster Abschnitt 5 bis 06:00',
    'Muster Abschnitt 3',
    'Muster Abschnitt 4',
    'Muster Abschnitt 1',
    'Muster Abschnitt 2',
  ]);
});

test('empty or broken files give no days and never throw', () => {
  for (const text of ['', '\uFEFF', '"offen', 'ID;Datum\n1']) {
    expect(sperrenImJahr('IB', 2027, { text }, { text }).tage.size).toBe(0);
  }
  const liste = listeCsv([{ id: 'IB-2027-04-03-1', datum: '2027-04-03', abschnitt: '', status: 'gültig' }]);
  expect(sperrenImJahr('IB', 2027, 'fehlt', { text: liste }).tage.size).toBe(0);
});

test('the stand line for each state of the Excel file', () => {
  expect(sperrenImJahr('IB', 2027, 'laedt', 'laedt').stand).toBe('Sperren IB: wird geladen');
  expect(sperrenImJahr('Lehne', 2027, 'fehlt', 'fehlt').stand).toBe('Sperren Lehne: noch kein Excel-Stand');
  expect(sperrenImJahr('IB', 2027, 'ohneNetz', 'fehlt').stand).toBe('Sperren IB: Excel-Stand ohne Netz nicht geladen');
  expect(sperrenImJahr('IB', 2027, 'unlesbar', 'fehlt').stand).toBe('Sperren IB: Excel-Stand nicht lesbar');
  expect(sperrenImJahr('IB', 2027, { text: 'kaputt' }, 'unlesbar').stand).toBe('Sperren IB: Excel-Stand nicht lesbar, Liste nicht lesbar');
  expect(sperrenImJahr('IB', 2027, { text: excelCsv([]) }, 'fehlt').stand).toBe('Sperren IB: Excel-Stand ohne Sperren');
});
