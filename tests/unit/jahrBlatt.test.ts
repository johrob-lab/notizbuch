import { expect, test } from 'vitest';
import { sperrenImJahr } from '../../src/lib/jahrSperren';
import { jahrTagZeilen, textWidth, type JahrTag } from '../../src/pages/agenda';
import { planerMonat, planerZiele, uebersichtSpalten, uebersichtZiele } from '../../src/pages/jahr';
import { jahresuebersichtBlatt, jahresuebersichtMarken, jahrplanerBlatt, jahrplanerMarken } from '../../src/pages/layouts';

/** Eine Zahl, wie sie im SVG steht (höchstens zwei Nachkommastellen). */
const n = (v: number): string => String(Math.round(v * 100) / 100);

test('the backgrounds are stable and show head, switches and months', () => {
  const planer = jahrplanerBlatt(2027);
  expect(planer.background()).toBe(planer.background());
  expect(planer.background()).toContain('Jahresplaner 2027');
  for (const name of ['Jänner', 'Juni', 'Dezember', '12 Monate', 'Jänner bis Juni', 'Juli bis Dezember', 'Gesetzlicher Feiertag in Österreich']) expect(planer.background()).toContain(name);
  expect(planer.background()).toContain('#f8efea');
  expect(planer.ziele).toEqual(planerZiele(2027));
  const halb = jahresuebersichtBlatt(2027, 1);
  expect(halb.background()).toContain('Jahresübersicht 2027');
  expect(halb.background()).toContain('>01 Fr<');
  expect(halb.background()).toContain('>28 So<');
  // Den 29. gibt es im Jänner, März, April, Mai und Juni 2027, im Februar nicht.
  expect(halb.background().match(/>29 (Mo|Di|Mi|Do|Fr|Sa|So)</g)).toHaveLength(5);
  expect(halb.ziele).toEqual(uebersichtZiele(2027, 1));
});

test('the planner marks today only inside its year and dots days with data', () => {
  const leer = { termine: [], geburtstage: [], stand: '' };
  expect(jahrplanerMarken(2027, { heute: '2027-01-12', ...leer })).toContain('<circle');
  expect(jahrplanerMarken(2027, { heute: '2026-12-30', ...leer })).not.toContain('<circle');
  const termin = { date: '2027-01-12', allDay: false, start: '09:00', end: '10:00', title: 'Abstimmung Beispiel', place: undefined, source: undefined };
  const marken = jahrplanerMarken(2027, { heute: '2026-12-30', termine: [termin], geburtstage: [], stand: 'Termine bis 12.01.2027' });
  expect(marken).toContain('fill="#55657a"');
  expect(marken).toContain('Termine bis 12.01.2027');
  // Ein Geburtstag: ein Punkt rechts oben in der Zelle seines Tages, sonst keiner in dieser Farbe.
  const zelle = planerMonat(2027, 3).tage.find((t) => t.day === '2027-03-06')!;
  const [x, y, w] = zelle.rect;
  const geburtstag = jahrplanerMarken(2027, { heute: '2026-12-30', termine: [], geburtstage: [{ date: '2027-03-06', name: 'Max Beispiel', art: 'Geburtstag' }], stand: '' });
  expect(geburtstag).toContain(`<circle cx="${n(x + w - 7)}" cy="${n(y + 7)}" r="3" fill="#a8674f"/>`);
  expect(geburtstag.match(/fill="#a8674f"/g)).toHaveLength(1);
});

test('the half year frames today only inside its half', () => {
  const leer: JahrTag = { geburtstage: [], termine: [], sperrenIB: [], sperrenLehne: [] };
  const zeile = uebersichtSpalten(2027, 1)[2].zeilen[0];
  expect(zeile.day).toBe('2027-03-01');
  const [x, y, w, h] = zeile.rect;
  const rahmen = `<rect x="${n(x + 1)}" y="${n(y + 1)}" width="${n(w - 2)}" height="${n(h - 2)}" fill="none" stroke="#59695e" stroke-width="2.5"/>`;
  const marken = jahresuebersichtMarken(2027, 1, { heute: '2027-03-01', tag: () => leer, stand: '' });
  expect(marken).toContain(rahmen);
  expect(marken.match(/stroke="#59695e"/g)).toHaveLength(1);
  expect(jahresuebersichtMarken(2027, 1, { heute: '2027-07-01', tag: () => leer, stand: '' })).not.toContain('stroke="#59695e"');
});

test('the stand line is never cut: a long one gets smaller print, a short one stays', () => {
  const leer: JahrTag = { geburtstage: [], termine: [], sperrenIB: [], sperrenLehne: [] };
  // Alles ohne Netz: die vier Dateien der Sperren, Termine und Geburtstage, zusammengesetzt wie auf der Seite.
  const stand = [
    sperrenImJahr('IB', 2027, 'ohneNetz', 'ohneNetz').stand,
    sperrenImJahr('Lehne', 2027, 'ohneNetz', 'ohneNetz').stand,
    'Termine ohne Netz nicht geladen',
    'Geburtstage ohne Netz nicht geladen',
  ].join(' · ');
  expect(textWidth(stand, 12)).toBeGreaterThan(1040);
  const zeile = (marken: string) => /<g clip-path="url\(#jahr-stand\)"><text [^>]*font-size="([\d.]+)"[^>]*>([^<]*)<\/text><\/g>/.exec(marken);
  const lang = zeile(jahresuebersichtMarken(2027, 1, { heute: '2026-12-30', tag: () => leer, stand }))!;
  expect(lang[2]).toBe(stand);
  const size = Number(lang[1]);
  expect(size).toBeLessThan(12);
  expect(size).toBeGreaterThanOrEqual(8);
  expect(textWidth(stand, size)).toBeLessThanOrEqual(1040);
  const kurz = zeile(jahrplanerMarken(2027, { heute: '2026-12-30', termine: [], geburtstage: [], stand: 'Termine bis 01.03.2027' }))!;
  expect(kurz[1]).toBe('12');
  expect(kurz[2]).toBe('Termine bis 01.03.2027');
});

test('a half-year row shows the holiday first, then birthdays, Sperren and appointments', () => {
  const leer: JahrTag = { geburtstage: [], termine: [], sperrenIB: [], sperrenLehne: [] };
  const homeoffice = { date: '2027-03-02', allDay: true, title: 'Homeoffice' };
  const tag = (day: string): JahrTag =>
    day === '2027-01-06'
      ? { ...leer, geburtstage: [{ date: day, name: 'Max Beispiel', art: 'Geburtstag' }], sperrenIB: ['Muster 1 08:00-14:00'], sperrenLehne: ['Beispielstrecke Nord'] }
      : day === '2027-03-01'
        ? { ...leer, sperrenIB: ['Muster 2 08:00-14:00'], sperrenLehne: ['Beispielstrecke Nord'] }
        : day === '2027-03-02'
          ? { ...leer, sperrenLehne: ['Beispielstrecke Nord'], termine: [homeoffice] }
          : leer;
  const marken = jahresuebersichtMarken(2027, 1, { heute: '2026-12-30', tag, stand: '' });
  // Der Text einer Zeile: von ihrem clipPath bis zum Ende ihrer Gruppe.
  const zeile = (day: string) => {
    const start = marken.indexOf(`<clipPath id="jahr-${day}">`);
    return marken.slice(start, marken.indexOf('</g>', start));
  };
  expect(zeile('2027-01-06').indexOf('Heilige Drei Könige')).toBeLessThan(zeile('2027-01-06').indexOf('🎂'));
  expect(zeile('2027-01-06')).toContain(' +2'); // Feiertag und Geburtstag füllen die zwei Zeilen
  expect(zeile('2027-03-01')).toContain('<tspan fill="#a12d24">Muster 2 08:00-14:00</tspan>');
  expect(zeile('2027-03-01')).toContain('<tspan fill="#2f6b4a">Beispielstrecke Nord</tspan>');
  // Der Termin kommt nach den Sperren, als letzter Eintrag des Tages.
  const spans = [...zeile('2027-03-02').matchAll(/<tspan fill="([^"]+)">([^<]*)<\/tspan>/g)].map((m) => [m[1], m[2]]);
  expect(spans).toEqual([
    ['#2f6b4a', 'Beispielstrecke Nord'],
    ['#55657a', 'Homeoffice'],
  ]);
  expect(marken).toContain('<clipPath id="jahr-2027-01-01">'); // Neujahr ist ein Eintrag
  expect(marken).not.toContain('jahr-2027-01-05'); // ohne Feiertag und ohne Daten nichts
});

test('too many Sperren end in +N and a long text is cut', () => {
  const viele = { geburtstage: [], termine: [], sperrenIB: Array.from({ length: 6 }, (_, i) => `Muster Abschnitt ${i + 1} 08:00-14:00`), sperrenLehne: [] };
  const lang = { geburtstage: [], termine: [], sperrenIB: ['Muster Abschnitt mit einem sehr langen Anzeigetext; der nie in die Zeile passt 08:00-14:00'], sperrenLehne: [] };
  expect(jahrTagZeilen(undefined, viele, 120, 9.5).at(-1)?.more).toBeGreaterThan(0);
  expect(jahrTagZeilen(undefined, lang, 120, 9.5).flatMap((l) => l.items)[0].text.endsWith('…')).toBe(true);
  expect(jahrTagZeilen(undefined, { ...viele, sperrenIB: ['Muster 1 23:20-06:05'] }, 120, 9.5)[0].items[0].text).toBe('Muster 1 23:20-06:05');
});
