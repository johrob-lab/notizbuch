import { expect, test } from 'vitest';
import { PUNKTE_PATH } from '../../src/lib/filenames';
import { gefiltert, mergePunkte, parsePunkte, punktOf, setzePunkt } from '../../src/lib/punkte';
import { mergeByKind } from '../../src/sync/conflicts';
import { LISTE, NEU_GESCHRIEBEN } from './punkteHelpers';

// Alles hier ist erfunden.

/** Eine Liste mit nur diesen Zeilen in einem Thema. */
const thema = (...zeilen: string[]) => `# Offene Punkte\n\n## Musterplanung\n${zeilen.join('\n')}\n`;
const erster = (md: string) => parsePunkte(md).abschnitte[0].punkte[0];

test('the list lives next to the pages', () => {
  expect(PUNKTE_PATH).toBe('07 Anhänge/Notizbuch/_Offene Punkte.md');
});

// ---------- Lesen ----------

test('reads sections, source, topic, due date, age and the lines below', () => {
  const l = parsePunkte(LISTE);
  expect(l.stand).toBe('2027-01-04T07:15');
  expect(l.briefing).toBe('2027-01-04');
  expect(l.abschnitte.map((a) => [a.name, a.art, a.punkte.length])).toEqual([['Vermutlich erledigt', 'vermutet', 1], ['Musterplanung', 'thema', 2], ['Zuletzt abgehakt', 'abgehakt', 1]]);
  expect(l.abschnitte[0].punkte[0]).toEqual({
    id: '1a2b3c4d', text: 'Muster am Mo 14.12. zusagen', tag: '2026-11-25', notiz: '2026-11-25', thema: 'Mails', frist: '2026-12-14', seit: '2026-11-25',
    erledigt: false, bleibt: false, unter: ['Grund: Der Termin am 14.12. ist vorbei.'],
  });
  expect(l.abschnitte[1].punkte[0]).toMatchObject({ id: '5e6f7a8b', text: 'Liste A einspielen', thema: null, frist: null, unter: ['Antwort (23.12.): mache ich im Jänner'] });
  expect(l.abschnitte[2].punkte[0]).toMatchObject({ id: '9c0d1e2f', text: 'Dach messen', thema: 'Beispielhaus', erledigt: true, seit: null });
});

test('a text with its own brackets keeps them, only the last one is from the script', () => {
  const p = erster(thema('- [ ] Liste (Entwurf) prüfen (bis Freitag) (22.12.) %%punkt:aaaaaaaa quelle:[[2026-12-22]]%%'));
  expect(p.text).toBe('Liste (Entwurf) prüfen (bis Freitag)');
});

test('markup is gone and links show their text', () => {
  const p = erster(thema('- [ ] **fett** und ==gelb== mit [[Notiz|Name]], [[Notiz#Teil]] und <span style="color:#c62828">rot</span>, a == b, 50% (22.12.) %%punkt:aaaaaaaa quelle:[[2026-12-22]]%%'));
  expect(p.text).toBe('fett und gelb mit Name, Notiz#Teil und rot, a == b, 50%');
});

test('a note as source may have spaces and commas in its name, the topic follows it', () => {
  const md = '## Vermutlich erledigt\n- [ ] Muster zeigen (Planung, Muster bleibt 2028, Häuser & Höfe/Nord (alt)) %%punkt:aaaaaaaa quelle:[[Planung, Muster bleibt 2028]] seit:2026-12-01%%\n';
  expect(erster(md)).toMatchObject({ text: 'Muster zeigen', tag: null, notiz: 'Planung, Muster bleibt 2028', thema: 'Häuser & Höfe/Nord (alt)', seit: '2026-12-01', bleibt: false });
});

test('lines without an id do not count, sections without points are missing', () => {
  const md = '## Leer\n- [ ] ohne Kennung\n- nur Text %%punkt:bbbbbbbb%%\n\n## Musterplanung\n- [ ] mit (22.12.) %%punkt:aaaaaaaa quelle:[[2026-12-22]] bleibt%%\n';
  const l = parsePunkte(md);
  expect(l.abschnitte.map((a) => a.name)).toEqual(['Musterplanung']);
  expect(l.abschnitte[0].punkte.map((p) => [p.id, p.bleibt])).toEqual([['aaaaaaaa', true]]);
});

test('an empty file and a file without the header marker give nothing to complain about', () => {
  expect(parsePunkte('')).toEqual({ stand: null, briefing: null, abschnitte: [] });
  expect(parsePunkte('# Offene Punkte\n')).toEqual({ stand: null, briefing: null, abschnitte: [] });
  expect(parsePunkte('Stand. %%stand:2027-01-04T07:15%%\n')).toEqual({ stand: '2027-01-04T07:15', briefing: null, abschnitte: [] });
});

test('CRLF and BOM read the same', () => {
  expect(parsePunkte(`\uFEFF${LISTE.replace(/\n/g, '\r\n')}`)).toEqual(parsePunkte(LISTE));
});

test('punktOf reads the id from the marker only', () => {
  expect(punktOf('- [ ] Muster zusagen %%quelle:[[2026-12-24]] punkt:1a2b3c4d ob:ab12%%\r')).toBe('1a2b3c4d');
  expect(punktOf('- [ ] Text punkt:1a2b3c4d')).toBeNull();
  expect(punktOf('- [ ] Muster %%ob:ab12%%')).toBeNull();
});

// ---------- Ändern ----------

test('a tick changes only the box, bleibt is the last word of the marker and goes away again', () => {
  const ticked = setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })!;
  expect(ticked).toBe(LISTE.replace('- [ ] Liste A', '- [x] Liste A'));
  const kept = setzePunkt(LISTE, '5e6f7a8b', { bleibt: true })!;
  expect(kept).toBe(LISTE.replace('seit:2026-12-16%%', 'seit:2026-12-16 bleibt%%'));
  expect(setzePunkt(kept, '5e6f7a8b', { bleibt: false })).toBe(LISTE);
  expect(setzePunkt(ticked, '5e6f7a8b', { erledigt: false })).toBe(LISTE);
});

test('the same change twice, and an unknown id, give null', () => {
  const ticked = setzePunkt(LISTE, '5e6f7a8b', { erledigt: true, bleibt: true })!;
  expect(setzePunkt(ticked, '5e6f7a8b', { erledigt: true, bleibt: true })).toBeNull();
  expect(setzePunkt(LISTE, '5e6f7a8b', { erledigt: false })).toBeNull();
  expect(setzePunkt(LISTE, 'ffffffff', { erledigt: true })).toBeNull();
  expect(setzePunkt(LISTE.replace('- [ ] Liste A', '- [X] Liste A'), '5e6f7a8b', { erledigt: true })).toBeNull();
});

test('the word bleibt in the name of the source is not the word bleibt', () => {
  const md = thema('- [ ] Muster (Was bleibt offen) %%punkt:aaaaaaaa quelle:[[Was bleibt offen]]%%');
  expect(erster(md).bleibt).toBe(false);
  const kept = setzePunkt(md, 'aaaaaaaa', { bleibt: true })!;
  expect(kept).toBe(md.replace('offen]]%%', 'offen]] bleibt%%'));
  expect(setzePunkt(kept, 'aaaaaaaa', { bleibt: false })).toBe(md);
});

test('it works on a daily note too, and keeps CRLF and BOM', () => {
  const note = '\uFEFF- [ ] Muster zusagen (24.12.) %%quelle:[[2026-12-24]] punkt:1a2b3c4d ob:ab12%%\r\n- [ ] anderes %%quelle:[[2026-12-24]]%%\r\n';
  expect(setzePunkt(note, '1a2b3c4d', { erledigt: true })).toBe(note.replace('- [ ] Muster', '- [x] Muster'));
  expect(setzePunkt(note, '1a2b3c4d', { bleibt: true })).toBe(note.replace('ob:ab12%%', 'ob:ab12 bleibt%%'));
});

// ---------- Zusammenführen ----------

test('the routine wins, and my ticks come along at their points', () => {
  const ours = setzePunkt(setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })!, '1a2b3c4d', { bleibt: true })!;
  const theirs = NEU_GESCHRIEBEN; // andere Reihenfolge, ein neuer Punkt, 1a2b3c4d mit anderem Text, ein Punkt fehlt
  const merged = mergePunkte(LISTE, ours, theirs);
  expect(merged).toBe(setzePunkt(setzePunkt(theirs, '5e6f7a8b', { erledigt: true })!, '1a2b3c4d', { bleibt: true }));
  expect(mergeByKind('md', LISTE, ours, theirs, PUNKTE_PATH)).toBe(merged);
});

test('a removed tick is removed where the routine moved the point', () => {
  const base = setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })!;
  const theirs = '## Zuletzt abgehakt\n- [x] Liste A einspielen (22.12., Musterplanung) %%punkt:5e6f7a8b quelle:[[2026-12-22]] am:2027-01-04%%\n';
  expect(mergePunkte(base, LISTE, theirs)).toBe(theirs.replace('[x]', '[ ]'));
});

test('only what I changed comes along, the other side keeps the rest of the point', () => {
  const theirs = setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })!;
  const ours = setzePunkt(LISTE, '5e6f7a8b', { bleibt: true })!;
  expect(mergePunkte(LISTE, ours, theirs)).toBe(setzePunkt(theirs, '5e6f7a8b', { bleibt: true }));
});

test('the same change on both sides, and a point that is gone, change nothing', () => {
  const ticked = setzePunkt(NEU_GESCHRIEBEN, '5e6f7a8b', { erledigt: true })!;
  expect(mergePunkte(LISTE, setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })!, ticked)).toBe(ticked);
  expect(mergePunkte(LISTE, setzePunkt(LISTE, '9c0d1e2f', { erledigt: false })!, NEU_GESCHRIEBEN)).toBe(NEU_GESCHRIEBEN);
});

test('without a base only ticks and bleibt that are set count', () => {
  const theirs = setzePunkt(NEU_GESCHRIEBEN, '5e6f7a8b', { erledigt: true })!;
  expect(mergePunkte(null, LISTE, theirs)).toBe(theirs); // der Haken an 9c0d1e2f hat dort keinen Punkt mehr
  const ours = setzePunkt(LISTE, '1a2b3c4d', { bleibt: true })!;
  expect(mergePunkte(null, ours, theirs)).toBe(setzePunkt(theirs, '1a2b3c4d', { bleibt: true }));
});

test('BOM and CRLF of the routine stay', () => {
  const theirs = `\uFEFF${NEU_GESCHRIEBEN.replace(/\n/g, '\r\n')}`;
  const ours = setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })!;
  expect(mergePunkte(LISTE, ours, theirs)).toBe(theirs.replace('- [ ] Liste A', '- [x] Liste A'));
});

// ---------- Filter ----------

test('the filter keeps only matching points and drops empty sections and the ticked ones', () => {
  const liste = parsePunkte(LISTE);
  expect(gefiltert(liste, 'alle', '2027-01-04')).toEqual(liste.abschnitte);
  expect(gefiltert(liste, 'frist', '2027-01-04').map((a) => [a.name, a.punkte.map((p) => p.id)])).toEqual([['Vermutlich erledigt', ['1a2b3c4d']]]);
  const fertig = '## Zuletzt abgehakt\n- [x] Alt (01.10.) %%punkt:aaaaaaaa quelle:[[2026-10-01]] seit:2026-10-01 frist:2026-10-02%%\n';
  expect(gefiltert(parsePunkte(fertig), 'frist', '2027-01-04')).toEqual([]);
  expect(gefiltert(parsePunkte(fertig), 'alt', '2027-01-04')).toEqual([]);
});

test('old means more than 30 days', () => {
  const liste = parsePunkte(thema(
    '- [ ] dreißig (05.12.) %%punkt:aaaaaaaa quelle:[[2026-12-05]] seit:2026-12-05%%',
    '- [ ] einunddreißig (04.12.) %%punkt:bbbbbbbb quelle:[[2026-12-04]] seit:2026-12-04%%',
    '- [ ] ohne (04.12.) %%punkt:cccccccc quelle:[[2026-12-04]]%%',
  ));
  expect(gefiltert(liste, 'alt', '2027-01-04')[0].punkte.map((p) => p.id)).toEqual(['bbbbbbbb']);
});

// ---------- Nachgezogen ----------

test('underscores, single stars and other characters stay, only paired bold goes, links show their text', () => {
  expect(erster(thema('- [ ] Plan__2027__neu.xlsx und 2 ** 3, __so__ (22.12.) %%punkt:aaaaaaaa quelle:[[2026-12-22]]%%')).text).toBe('Plan__2027__neu.xlsx und 2 ** 3, __so__');
  expect(erster(thema('- [ ] **Liste** in [der Ablage](https://beispiel.invalid/a_(b)) und [[Notiz]] (22.12.) %%punkt:aaaaaaaa quelle:[[2026-12-22]]%%')).text).toBe('Liste in der Ablage und Notiz');
  expect(erster(thema('- [ ] |a| [offen] (b) (22.12.) %%punkt:aaaaaaaa quelle:[[2026-12-22]]%%')).text).toBe('|a| [offen] (b)');
});

test('the merge also takes bleibt away again', () => {
  const base = setzePunkt(LISTE, '5e6f7a8b', { bleibt: true })!;
  const theirs = setzePunkt(NEU_GESCHRIEBEN, '5e6f7a8b', { bleibt: true })!;
  expect(mergePunkte(base, LISTE, theirs)).toBe(NEU_GESCHRIEBEN);
});

test('bleibt goes into the marker with punkt:, not into the first one', () => {
  const md = '- [ ] Muster %%ob:ab12%% %%punkt:aaaaaaaa%%\n';
  expect(setzePunkt(md, 'aaaaaaaa', { bleibt: true })).toBe('- [ ] Muster %%ob:ab12%% %%punkt:aaaaaaaa bleibt%%\n');
});

test('a capital X counts as ticked, when reading and when merging', () => {
  const gross = LISTE.replace('- [ ] Liste A', '- [X] Liste A');
  expect(parsePunkte(gross).abschnitte[1].punkte[0].erledigt).toBe(true);
  expect(mergePunkte(LISTE, gross, NEU_GESCHRIEBEN)).toBe(setzePunkt(NEU_GESCHRIEBEN, '5e6f7a8b', { erledigt: true }));
  // Von [X] zu [x] ist keine Änderung.
  expect(mergePunkte(gross, gross.replace('[X]', '[x]'), NEU_GESCHRIEBEN)).toBe(NEU_GESCHRIEBEN);
});

test('the first line with the id that has a box is changed', () => {
  const md = '- ohne %%punkt:aaaaaaaa%%\n- [ ] eins %%punkt:aaaaaaaa%%\n- [ ] zwei %%punkt:aaaaaaaa%%\n';
  expect(setzePunkt(md, 'aaaaaaaa', { erledigt: true })).toBe(md.replace('[ ] eins', '[x] eins'));
});

test('a topic with a comma stays whole', () => {
  const md = '## Vermutlich erledigt\n- [ ] Muster (25.11., Musterfoto, Nachtrag) %%punkt:aaaaaaaa quelle:[[2026-11-25]]%%\n';
  expect(erster(md).thema).toBe('Musterfoto, Nachtrag');
});
