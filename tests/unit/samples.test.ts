import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { buildSamples, type Sample } from '../../scripts/samples/pages';
import { parsePage } from '../../src/ink/svg';
import { besprechungPagePath, monatPagePath, sperrenPagePath, tagPagePath, wochePagePath } from '../../src/lib/filenames';
import { assertAllowedPath } from '../../src/sync/paths';

// Die Beispielseiten für den Trockenlauf und den Probebetrieb. Erfundener Inhalt, erzeugt mit den echten Funktionen
// der App (StrokeBuilder, serializePage, Layouts). Hier zählt: Die Seiten lassen sich lesen, sie sind immer gleich,
// und das Skript schreibt genau diese Dateien.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LAUNCHER = join(ROOT, 'scripts', 'make-samples.mjs');
const DAY = '2026-10-29';
const PEN_DAY = '2026-10-30';
const MARKER_DAY = '2026-10-31';
const MEETING = `${DAY} 0800 Abstimmung Beispiel 2027`;

function find(samples: Sample[], folder: string, path: string): Sample {
  const sample = samples.find((s) => s.folder === folder && s.path === path);
  if (!sample) throw new Error(`Beispielseite fehlt: ${folder}/${path}`);
  return sample;
}

const temp: string[] = [];
afterEach(() => {
  for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('sample pages', () => {
  const samples = buildSamples();

  test('the set: day, two meeting pages, week, month, the later day page, the pen page, the table page, the Sperren page and the highlighter page', () => {
    expect(samples.map((s) => `${s.folder}: ${s.path}`)).toEqual([
      `lauf1: ${tagPagePath(DAY)}`,
      `lauf1: ${besprechungPagePath(MEETING, 1)}`,
      `lauf1: ${besprechungPagePath(MEETING, 2)}`,
      `lauf1: ${wochePagePath('2026-W44')}`,
      `monat: ${monatPagePath('2026-10')}`,
      `lauf3-nachtrag: ${tagPagePath(DAY)}`,
      `stifte: ${tagPagePath(PEN_DAY)}`,
      `tabelle: ${besprechungPagePath('2026-10-30 0900 Abstimmung Muster 2027', 1)}`,
      `sperren: ${sperrenPagePath('IB-2027-01')}`,
      `textmarker: ${tagPagePath(MARKER_DAY)}`,
    ]);
  });

  test('every page is readable by the app and keeps all its strokes', () => {
    for (const sample of samples) {
      const page = parsePage(sample.svg);
      expect(page.kind, sample.path).toBe(sample.page.kind);
      expect(page.key, sample.path).toBe(sample.page.key);
      expect(page.strokes.length, sample.path).toBeGreaterThan(0);
      expect(page.strokes.length, sample.path).toBe(sample.page.strokes.length);
    }
  });

  test('the day page has strokes in two fields, in black, blue, red and green', () => {
    const day = find(samples, 'lauf1', tagPagePath(DAY));
    const fields = [...day.svg.matchAll(/<g data-feld="([^"]+)"/g)].map((m) => m[1]);
    expect(fields).toEqual(expect.arrayContaining(['notizen', 'aufgaben']));
    const page = parsePage(day.svg);
    expect(page).toMatchObject({ kind: 'tag', key: DAY });
    expect(new Set(page.strokes.map((s) => s.color))).toEqual(new Set(['schwarz', 'blau', 'rot', 'gruen']));
  });

  test('the two meeting pages belong to Beispielprojekt A', () => {
    // Das Projekt gibt es im Mini-Vault der Tests: Die Auswahl in der App kennt es.
    expect(existsSync(join(ROOT, 'tests', 'fixtures', 'vault', '02 Projekte', 'Beispielprojekt A.md'))).toBe(true);
    for (const n of [1, 2]) {
      const sample = find(samples, 'lauf1', besprechungPagePath(MEETING, n));
      expect(sample.svg).toContain('data-projekt="Beispielprojekt A"');
      const page = parsePage(sample.svg);
      expect(page).toMatchObject({ kind: 'besprechung', key: MEETING });
      expect(page.meta).toMatchObject({ projekt: 'Beispielprojekt A', seitennr: String(n), thema: 'Abstimmung Beispiel 2027', datum: DAY, zeit: '08:00' });
    }
  });

  test('week and month page', () => {
    const week = find(samples, 'lauf1', wochePagePath('2026-W44')).svg;
    expect(parsePage(week)).toMatchObject({ kind: 'woche', key: '2026-W44' });
    const groups = Object.fromEntries([...week.matchAll(/<g data-feld="([^"]+)"[^>]*>([\s\S]*?)<\/g>/g)].map((m) => [m[1], m[2]]));
    expect(Object.keys(groups)).toEqual(['tag-2026-10-27', 'tag-2026-10-30', 'ziele', 'aufgaben', 'notizen']);
    expect(groups.aufgaben).toContain('data-farbe="gruen"');
    expect(groups.aufgaben).toContain('data-farbe="schwarz"');
    expect(groups.notizen).toContain('data-farbe="blau"');
    expect(parsePage(find(samples, 'monat', monatPagePath('2026-10')).svg)).toMatchObject({ kind: 'monat', key: '2026-10' });
  });

  test('the same input gives the same files, and the later day page continues the first', () => {
    expect(buildSamples().map((s) => s.svg)).toEqual(samples.map((s) => s.svg));
    const first = find(samples, 'lauf1', tagPagePath(DAY)).page.strokes;
    const later = find(samples, 'lauf3-nachtrag', tagPagePath(DAY)).page.strokes;
    expect(later.length).toBeGreaterThan(first.length);
    expect(later.slice(0, first.length)).toEqual(first); // der Anfang bleibt Strich für Strich derselbe
    // Die neuen Striche kommen später als alles, was schon da war.
    const lastBefore = Math.max(...first.map((s) => s.t));
    expect(later.slice(first.length).every((s) => s.t > lastBefore)).toBe(true);
  });

  test('the pen sample page uses all four pens and is version 2', () => {
    const sample = find(samples, 'stifte', tagPagePath(PEN_DAY));
    const page = parsePage(sample.svg);
    expect(new Set(page.strokes.map((s) => s.tool))).toEqual(new Set(['kugel', 'fineliner', 'fueller', 'bleistift']));
    expect(sample.svg).toContain('data-notizbuch="2"');
    // Die Zeilen sind nacheinander geschrieben: Die Reihenfolge der Werkzeuge nach der Zeit ist Kugel, Fineliner, Füllfeder, Bleistift.
    const order = [...page.strokes].sort((a, b) => a.t - b.t).map((s) => s.tool);
    expect(order.filter((tool, i) => i === 0 || tool !== order[i - 1])).toEqual(['kugel', 'fineliner', 'fueller', 'bleistift']);
    expect(new Set(page.strokes.map((s) => s.t)).size).toBe(page.strokes.length);
  });

  test('the table sample is a version 3 table page with strokes in its rows only', () => {
    const sample = find(samples, 'tabelle', besprechungPagePath('2026-10-30 0900 Abstimmung Muster 2027', 1));
    expect(sample.svg).toContain('data-notizbuch="3"');
    expect(sample.svg).toContain('data-art="tabelle"');
    const groups = [...sample.svg.matchAll(/<g data-feld="([^"]+)"/g)].map((m) => m[1]);
    expect(groups).toEqual(['zeile-01', 'zeile-02', 'zeile-03', 'zeile-04', 'zeile-05', 'zeile-07', 'zeile-08', 'zeile-09']);
    const page = parsePage(sample.svg);
    expect(page).toMatchObject({ kind: 'besprechung', key: '2026-10-30 0900 Abstimmung Muster 2027' });
    expect(page.meta).toMatchObject({ art: 'tabelle', projekt: 'Beispielprojekt A', seitennr: '1' });
    expect(page.strokes.length).toBe(sample.page.strokes.length);
  });

  test('the Sperren sample has strokes in exactly the six fields of the invented entries', () => {
    const sample = find(samples, 'sperren', '07 Anhänge/Notizbuch/2027/2027-01 Sperren IB.svg');
    expect(sample.svg).toContain('data-seite="sperren"');
    expect(sample.svg).toContain('data-schluessel="IB-2027-01"');
    const groups = [...sample.svg.matchAll(/<g data-feld="([^"]+)"/g)].map((m) => m[1]);
    expect(groups.sort()).toEqual(['sperre-2027-02-15-1', 'sperre-2027-02-16-1', 'sperre-2027-02-16-2', 'sperre-2027-02-16-3', 'sperre-2027-02-17-1', 'sperre-2027-02-22-1']);
    const page = parsePage(sample.svg);
    expect(page).toMatchObject({ kind: 'sperren', key: 'IB-2027-01' });
    expect(page.strokes.length).toBe(sample.page.strokes.length);
    expect(buildSamples().find((s) => s.folder === 'sperren')?.svg).toBe(sample.svg);
  });

  test('the highlighter sample is version 4 with the highlight before the writing', () => {
    const sample = find(samples, 'textmarker', tagPagePath(MARKER_DAY));
    expect(sample.svg).toContain('data-notizbuch="4"');
    const page = parsePage(sample.svg);
    const marker = page.strokes.filter((s) => s.tool === 'textmarker');
    expect(marker).toHaveLength(1);
    expect(marker[0]).toMatchObject({ color: 'gelb', widthMm: 4.5 });
    // Die Markierung ist zuletzt geschrieben (jüngster Strich), steht in der Datei aber vor jeder Schrift.
    expect(marker[0].t).toBe(Math.max(...page.strokes.map((s) => s.t)));
    expect(page.strokes.length).toBeGreaterThan(5);
    expect(page.strokes[0].tool).toBe('textmarker');
    expect(page.strokes.slice(1).every((s) => s.tool === 'kugel')).toBe(true);
    expect(sample.svg.indexOf('data-werkzeug="textmarker"')).toBeLessThan(sample.svg.indexOf('data-werkzeug="kugel"'));
  });

  test('the older samples stay ballpoint pages of version 1', () => {
    const older = samples.filter((s) => s.folder !== 'stifte' && s.folder !== 'tabelle' && s.folder !== 'sperren' && s.folder !== 'textmarker');
    expect(older.length).toBe(6);
    for (const sample of older) {
      expect(new Set(parsePage(sample.svg).strokes.map((s) => s.tool)), sample.path).toEqual(new Set(['kugel']));
      expect(sample.svg, sample.path).toContain('data-notizbuch="1"');
    }
  });

  test('building the pages leaves Math.random alone', () => {
    const before = Math.random;
    buildSamples();
    expect(Math.random).toBe(before);
  });

  test('all pages lie where the app may write', () => {
    for (const sample of samples) expect(() => assertAllowedPath(sample.path, 'write'), sample.path).not.toThrow();
  });
});

describe('make-samples.mjs', () => {
  test('writes the same pages into the output folder, and the app can read them', () => {
    const out = mkdtempSync(join(tmpdir(), 'notizbuch-samples-'));
    temp.push(out);
    // Aus einem fremden Ordner gestartet: Das Skript findet seine Dateien selbst.
    const result = spawnSync(process.execPath, [LAUNCHER, out], { cwd: out, encoding: 'utf8', timeout: 120_000 });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Striche');
    for (const sample of buildSamples()) {
      const written = readFileSync(join(out, sample.folder, sample.path), 'utf8');
      expect(written, sample.path).toBe(sample.svg);
      expect(parsePage(written).strokes.length, sample.path).toBe(sample.page.strokes.length);
    }
  }, 150_000);

  test('asks for an output folder', () => {
    const result = spawnSync(process.execPath, [LAUNCHER], { encoding: 'utf8', timeout: 60_000 });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Aufruf');
  });
});
