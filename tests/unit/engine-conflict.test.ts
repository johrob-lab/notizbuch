import { afterEach, beforeEach, expect, test } from 'vitest';
import { toggleTask } from '../../src/lib/dailyNote';
import { parsePage } from '../../src/ink/svg';
import { ConflictError, OfflineError } from '../../src/sync/github';
import type { SyncEngine } from '../../src/sync/engine';
import { fixture, lineOf } from './helpers';
import { PUNKTE_PATH } from '../../src/lib/filenames';
import { setzePunkt } from '../../src/lib/punkte';
import { LISTE, NEU_GESCHRIEBEN } from './punkteHelpers';
import { A, B, M, S, httpError, meetingPage, svgPage, type FakeClient, type Harness, setupHarness } from './syncHelpers';

const base = fixture('05 Daily Notes/2026-10-29.md');
const COPY1 = '05 Daily Notes/2026-10-29 (Konflikt).md';
const COPY2 = '05 Daily Notes/2026-10-29 (Konflikt 2).md';
const COPY3 = '05 Daily Notes/2026-10-29 (Konflikt 3).md';
const SVG_COPY = '07 Anhänge/Notizbuch/2026/2026-10-29 Tag (Konflikt).svg';

let h: Harness;
let fake: FakeClient;
let e: SyncEngine;

beforeEach(async () => {
  h = await setupHarness();
  ({ fake, e } = h);
});
afterEach(() => h.dispose());

/** Text, den die App kennt (Stand sha s1), und der Stand auf GitHub (sha s2), beide ändern dieselbe Zeile. */
async function sameLineClash() {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  const ours = base.replace('Urlaube im Plan nachziehen', 'Urlaube heute nachziehen');
  const theirs = base.replace('Urlaube im Plan nachziehen', 'Urlaube morgen nachziehen');
  fake.files[A] = { text: theirs, sha: 's2' };
  return { ours, theirs };
}

// ---------- Markdown ----------

test('the app tells the page about the merge, and the local copy is the merged text', async () => {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  const ours = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  fake.files[A] = { text: base.replace('todo:AAMkTEST2%%', 'todo:AAMkTEST2 gemeldet%%'), sha: 's2' };
  await e.write(A, ours, 'md');
  await e.flush();
  expect(h.remoteChanges).toEqual([[A]]);
  expect(await e.read(A)).toBe(fake.files[A].text);
  expect(await h.store.get('files', A)).toMatchObject({ sha: fake.files[A].sha, base: fake.files[A].text });
  expect(await h.store.getAll('outbox')).toEqual([]);
  expect(h.conflicts).toEqual([]);
});

test('same line conflict keeps the remote text locally and queues no second upload of the original', async () => {
  const { ours, theirs } = await sameLineClash();
  await e.write(A, ours, 'md');
  await e.flush();
  expect(await e.read(A)).toBe(theirs);
  expect(await h.store.get('files', A)).toMatchObject({ text: theirs, sha: 's2', base: theirs });
  expect(fake.log.filter((line) => line.startsWith(`put ${A} `))).toEqual([`put ${A} s1`]);
  expect(h.remoteChanges).toEqual([[A]]);
  expect(h.conflicts).toEqual([{ path: A, copyPath: COPY1 }]);
  expect(e.status.value).toEqual({ state: 'gesichert', pending: 0 });
});

test('further conflict copies are numbered and never overwrite an older one', async () => {
  fake.files[COPY1] = { text: 'ältere Kopie', sha: 'c1' };
  const first = await sameLineClash();
  await e.write(A, first.ours, 'md');
  await e.flush();
  expect(fake.files[COPY1].text).toBe('ältere Kopie');
  expect(fake.files[COPY2].text).toBe(first.ours);

  const ours2 = first.theirs.replace('Urlaube morgen', 'Urlaube gestern');
  fake.files[A] = { text: first.theirs.replace('Urlaube morgen', 'Urlaube übermorgen'), sha: 's3' };
  await e.write(A, ours2, 'md');
  await e.flush();
  expect(fake.files[COPY2].text).toBe(first.ours);
  expect(fake.files[COPY3].text).toBe(ours2);
  expect(h.conflicts.map((c) => c.copyPath)).toEqual([COPY2, COPY3]);
});

test('a copy that is still queued here counts as taken', async () => {
  const first = await sameLineClash();
  fake.putErrors.set(COPY1, new Error('kaputt')); // die erste Kopie bleibt in der Warteschlange
  await e.write(A, first.ours, 'md');
  await e.flush();
  expect((await h.store.getAll('outbox')).map((entry) => entry.path)).toEqual([COPY1]);

  const ours2 = first.theirs.replace('Urlaube morgen', 'Urlaube gestern');
  fake.files[A] = { text: first.theirs.replace('Urlaube morgen', 'Urlaube übermorgen'), sha: 's3' };
  await e.write(A, ours2, 'md');
  await e.flush();
  expect(h.conflicts.map((c) => c.copyPath)).toEqual([COPY1, COPY2]);
  expect(fake.files[COPY2].text).toBe(ours2);
  expect(fake.files[COPY1]).toBeUndefined();
});

test('the copy is stored locally before it is uploaded, so going offline right then loses nothing', async () => {
  const { ours, theirs } = await sameLineClash();
  fake.putErrors.set(COPY1, new OfflineError());
  await e.write(A, ours, 'md');
  await e.flush();
  expect(e.status.value).toEqual({ state: 'wartet', pending: 1 });
  expect(await h.store.get('outbox', COPY1)).toMatchObject({ text: ours, baseSha: null, baseText: null, kind: 'md' });
  expect(await e.read(COPY1)).toBe(ours);
  expect(await e.read(A)).toBe(theirs);
  expect(h.conflicts).toEqual([{ path: A, copyPath: COPY1 }]);

  fake.putErrors.clear();
  await e.flush();
  expect(fake.files[COPY1].text).toBe(ours);
  expect(e.status.value).toEqual({ state: 'gesichert', pending: 0 });
});

test('a merge that equals the remote text uploads nothing', async () => {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  const ours = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  fake.files[A] = { text: ours, sha: 's2' }; // dieselbe Änderung steht schon auf GitHub
  await e.write(A, ours, 'md');
  await e.flush();
  expect(fake.log.filter((line) => line.startsWith(`put ${A} `))).toEqual([`put ${A} s1`]);
  expect(await h.store.get('files', A)).toMatchObject({ text: ours, sha: 's2', base: ours });
  expect(await h.store.getAll('outbox')).toEqual([]);
  expect(h.conflicts).toEqual([]);
  expect(e.status.value).toEqual({ state: 'gesichert', pending: 0 });
});

test('when GitHub already has our change and more, nothing is uploaded and the page is told', async () => {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  const ours = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  const theirs = ours.replace('todo:AAMkTEST2%%', 'todo:AAMkTEST2 gemeldet%%'); // unsere Änderung plus eine fremde
  fake.files[A] = { text: theirs, sha: 's2' };
  await e.write(A, ours, 'md');
  await e.flush();
  expect(fake.log.filter((line) => line.startsWith(`put ${A} `))).toEqual([`put ${A} s1`]);
  expect(await e.read(A)).toBe(theirs);
  expect(await h.store.get('files', A)).toMatchObject({ text: theirs, sha: 's2', base: theirs });
  expect(h.remoteChanges).toEqual([[A]]);
  expect(h.conflicts).toEqual([]);
  expect(await h.store.getAll('outbox')).toEqual([]);
});

test('a spurious 409 while the file did not change is retried', async () => {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  const ours = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  fake.putErrorOnce.set(A, new ConflictError());
  await e.write(A, ours, 'md');
  await e.flush();
  expect(fake.files[A].text).toBe(ours);
  expect(h.conflicts).toEqual([]);
  expect(fake.log.filter((line) => line.startsWith(`put ${A} `))).toEqual([`put ${A} s1`, `put ${A} s1`]);
  expect(e.status.value).toEqual({ state: 'gesichert', pending: 0 });
});

test('a file that changes again while the merged text goes up is merged once more', async () => {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  const ours = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  fake.files[A] = { text: base.replace('todo:AAMkTEST2%%', 'todo:AAMkTEST2 gemeldet%%'), sha: 's2' };
  fake.before = (line) => {
    if (line !== `put ${A} s2`) return;
    fake.before = undefined;
    // Ein drittes Gerät war schneller: Das Zusammengeführte trifft auf einen Stand, den es noch nicht kennt.
    fake.files[A] = { text: fake.files[A].text.replace('bittet um Rückmeldung', 'hat sich gemeldet'), sha: 's3' };
  };
  await e.write(A, ours, 'md');
  await e.flush();
  expect(fake.log.filter((line) => line.startsWith(`put ${A} `))).toEqual([`put ${A} s1`, `put ${A} s2`, `put ${A} s3`]);
  const text = fake.files[A].text;
  expect(text).toContain('- [x] Liste Planobjekte');
  expect(text).toContain('todo:AAMkTEST2 gemeldet');
  expect(text).toContain('hat sich gemeldet');
  expect(h.conflicts).toEqual([]);
  expect(h.errors).toEqual([]);
  expect(await h.store.getAll('outbox')).toEqual([]);
});

test('a file that disappears while the merged text goes up is uploaded as a new file in the same run', async () => {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  const ours = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  fake.files[A] = { text: base.replace('todo:AAMkTEST2%%', 'todo:AAMkTEST2 gemeldet%%'), sha: 's2' };
  fake.before = (line) => {
    if (line !== `put ${A} s2`) return;
    delete fake.files[A]; // gelöscht, bevor das Zusammengeführte ankommt (404 auf die sha)
  };
  await e.write(A, ours, 'md');
  await e.flush();
  expect(fake.log.filter((line) => line.startsWith(`put ${A} `))).toEqual([`put ${A} s1`, `put ${A} s2`, `put ${A} null`]);
  expect(fake.files[A].text).toBe(ours);
  expect(h.errors).toEqual([]);
  expect(await h.store.getAll('outbox')).toEqual([]);
});

test('removing the page while the clash is being looked at keeps the remote text and makes no copy', async () => {
  const theirs = 'von Obsidian angelegt';
  fake.files[A] = { text: theirs, sha: 's9' };
  const pause = fake.pause('get');
  await e.write(A, 'meine Fassung', 'md'); // blind, der Upload trifft auf die Datei des anderen Geräts
  const flushing = e.flush();
  await pause.reached; // der Abgleich holt gerade den fremden Stand
  await e.remove(A);
  pause.release();
  await flushing;
  expect(Object.keys(fake.files)).toEqual([A]); // keine Kopie
  expect(fake.files[A]).toEqual({ text: theirs, sha: 's9' });
  expect(fake.count('delete')).toBe(0);
  expect(h.conflicts).toEqual([]);
  expect(await h.store.get('files', A)).toMatchObject({ text: theirs, sha: 's9', base: theirs });
  expect(await h.store.getAll('outbox')).toEqual([]);
  expect(h.remoteChanges).toEqual([[A]]);
});

test('a new file that appeared on GitHub meanwhile is not overwritten', async () => {
  fake.files[B] = { text: 'von Obsidian', sha: 's9' };
  await e.write(B, 'von der App', 'md');
  await e.flush();
  expect(fake.files[B].text).toBe('von Obsidian');
  expect(fake.files['05 Daily Notes/2026-10-30 (Konflikt).md'].text).toBe('von der App');
  expect(h.conflicts).toHaveLength(1);
});

test('a file that is gone from GitHub is uploaded again as a new file', async () => {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  delete fake.files[A];
  const ours = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  await e.write(A, ours, 'md');
  await e.flush();
  expect(fake.files[A].text).toBe(ours);
  expect(fake.log).toContain(`put ${A} null`);
  expect(h.conflicts).toEqual([]);
});

test('a file that is gone is also recognised when GitHub answers the upload with a conflict', async () => {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  delete fake.files[A];
  const ours = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  fake.putErrorOnce.set(A, new ConflictError());
  await e.write(A, ours, 'md');
  await e.flush();
  expect(fake.files[A].text).toBe(ours);
  expect(fake.log.filter((line) => line.startsWith(`put ${A} `))).toEqual([`put ${A} s1`, `put ${A} null`]);
  expect(h.conflicts).toEqual([]);
  expect(await h.store.get('files', A)).toMatchObject({ text: ours, sha: fake.files[A].sha, base: ours });
});

test('an upload answered with 404 creates the file again and goes on with the other changes', async () => {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  delete fake.files[A]; // wurde auf GitHub gelöscht, bevor die Änderung hochging
  await e.write(A, 'zurück', 'md');
  await e.write(B, 'daneben', 'md');
  await e.flush();
  expect(fake.log.filter((line) => line.startsWith('put '))).toEqual([`put ${A} s1`, `put ${A} null`, `put ${B} null`]);
  expect(fake.files[A].text).toBe('zurück');
  expect(fake.files[B].text).toBe('daneben');
  expect(h.errors).toEqual([]);
  expect(await h.store.getAll('outbox')).toEqual([]);
  expect(e.status.value).toEqual({ state: 'gesichert', pending: 0 });
});

test('an upload answered with another error status stays queued and is not handled like a conflict', async () => {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  fake.putErrors.set(A, httpError(500));
  await e.write(A, 'x', 'md');
  await e.flush();
  expect(fake.count('get')).toBe(1); // nur das erste Lesen: Es gab keinen Umweg über die Konfliktbehandlung
  expect(await h.store.get('outbox', A)).toMatchObject({ text: 'x', baseSha: 's1' });
  expect(h.errors.map((i) => i.path)).toEqual([A]);
  expect(h.conflicts).toEqual([]);
});

test('a 404 on an upload without a sha is an ordinary error, not a vanished file', async () => {
  fake.putErrors.set(B, httpError(404)); // zum Beispiel ein falscher Repo-Name: Es gibt nichts, was verschwunden wäre
  await e.write(B, 'neu', 'md');
  await e.flush();
  expect(fake.log).toEqual([`put ${B} null`]); // kein Umweg über die Konfliktbehandlung
  expect(await h.store.get('outbox', B)).toMatchObject({ text: 'neu', baseSha: null });
  expect(h.errors.map((i) => i.path)).toEqual([B]);
});

test('going offline in the middle of a conflict loses nothing', async () => {
  const { ours } = await sameLineClash();
  await e.write(A, ours, 'md');
  fake.before = (line) => {
    if (line.startsWith('get ')) fake.offline = true; // das Netz fällt aus, sobald der fremde Stand geholt wird
  };
  await e.flush();
  expect(e.status.value).toEqual({ state: 'wartet', pending: 1 });
  expect(await h.store.get('outbox', A)).toMatchObject({ text: ours, baseSha: 's1', baseText: base });
  expect(h.conflicts).toEqual([]);

  fake.before = undefined;
  fake.offline = false;
  await e.flush();
  expect(fake.files[COPY1].text).toBe(ours);
  expect(h.conflicts).toEqual([{ path: A, copyPath: COPY1 }]);
});

test('a write during the conflict is merged on the next upload and nothing is lost', async () => {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  const first = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  fake.files[A] = { text: base.replace('todo:AAMkTEST2%%', 'todo:AAMkTEST2 gemeldet%%'), sha: 's2' };
  await e.write(A, first, 'md');

  const hold = fake.hold('get'); // der fremde Stand ist geholt, die Zusammenführung läuft noch
  const flushing = e.flush();
  await hold.reached;
  const second = toggleTask(first, lineOf(first, 'Reorga abstimmen'));
  await e.write(A, second, 'md');
  hold.release();
  await flushing;
  await e.flush();

  const text = fake.files[A].text;
  expect(text).toContain('- [x] Liste Planobjekte');
  expect(text).toContain('todo:AAMkTEST2 gemeldet');
  expect(text).toContain('- [ ] Reorga abstimmen');
  expect(h.conflicts).toEqual([]);
  expect(await h.store.getAll('outbox')).toEqual([]);
  expect(await e.read(A)).toBe(text);
});

test('a write during a conflict copy is saved in the copy', async () => {
  const { ours, theirs } = await sameLineClash();
  await e.write(A, ours, 'md');
  const hold = fake.hold('get');
  const flushing = e.flush();
  await hold.reached;
  const newer = ours + '\nnoch ein Gedanke\n';
  await e.write(A, newer, 'md');
  hold.release();
  await flushing;
  expect(fake.files[COPY1].text).toBe(newer);
  expect(await e.read(A)).toBe(theirs);
  expect(await h.store.getAll('outbox')).toEqual([]);
});

// ---------- Handschrift (SVG) ----------

test('svg: strokes of both sides are merged', async () => {
  fake.files[S] = { text: svgPage('a'), sha: 's1' };
  await e.read(S);
  fake.files[S] = { text: svgPage('a', 'r'), sha: 's2' }; // ein anderes Gerät hat Strich r ergänzt
  await e.write(S, svgPage('a', 'o'), 'svg');
  await e.flush();
  const ids = parsePage(fake.files[S].text).strokes.map((s) => s.id);
  expect(ids.sort()).toEqual(['a', 'o', 'r']);
  expect(await e.read(S)).toBe(fake.files[S].text);
  expect(h.remoteChanges).toEqual([[S]]);
  expect(h.conflicts).toEqual([]);
});

test('svg: a page that is already identical on GitHub is not rewritten', async () => {
  fake.files[S] = { text: svgPage('a'), sha: 's1' };
  await e.read(S);
  // Ein anderes Werkzeug hat dieselbe Seite mit einem Kommentar gespeichert. Neu geschrieben ginge der Kommentar verloren.
  const same = svgPage('a', 'b') + '<!-- von einem anderen Werkzeug -->\n';
  fake.files[S] = { text: same, sha: 's2' };
  await e.write(S, same, 'svg');
  await e.flush();
  expect(fake.log.filter((line) => line.startsWith(`put ${S} `))).toEqual([`put ${S} s1`]);
  expect(fake.files[S]).toEqual({ text: same, sha: 's2' });
  expect(await h.store.getAll('outbox')).toEqual([]);
});

test('svg: an unreadable remote page keeps the remote text and saves ours as a copy', async () => {
  fake.files[S] = { text: svgPage('a'), sha: 's1' };
  await e.read(S);
  fake.files[S] = { text: 'kein SVG', sha: 's2' };
  const ours = svgPage('a', 'o');
  await e.write(S, ours, 'svg');
  await e.flush();
  expect(fake.files[S].text).toBe('kein SVG');
  expect(fake.files[SVG_COPY].text).toBe(ours);
  expect(h.conflicts).toEqual([{ path: S, copyPath: SVG_COPY }]);
});

test('svg: ink written while a merge is under way comes along on the next upload', async () => {
  fake.files[S] = { text: svgPage('a'), sha: 's1' };
  await e.read(S);
  fake.files[S] = { text: svgPage('a', 'r'), sha: 's2' };
  await e.write(S, svgPage('a', 'o'), 'svg');
  const hold = fake.hold('get');
  const flushing = e.flush();
  await hold.reached;
  await e.write(S, svgPage('a', 'o', 'p'), 'svg');
  hold.release();
  await flushing;
  await e.flush();
  expect(parsePage(fake.files[S].text).strokes.map((s) => s.id).sort()).toEqual(['a', 'o', 'p', 'r']);
  expect(await h.store.getAll('outbox')).toEqual([]);
});

// ---------- Handschrift (SVG): Kopfdaten und Radieren ----------

const idsOf = (text: string) =>
  parsePage(text)
    .strokes.map((stroke) => stroke.id)
    .sort();

test('svg: strokes written here and a project set elsewhere are both kept', async () => {
  fake.files[M] = { text: meetingPage({}, 'a'), sha: 's1' };
  await e.read(M);
  // An einem anderen Gerät wurde das Projekt gewählt und ist schon hochgeladen. Hier warten Striche auf den Upload.
  fake.files[M] = { text: meetingPage({ projekt: 'Beispielprojekt A' }, 'a'), sha: 's2' };
  await e.write(M, meetingPage({}, 'a', 'o'), 'svg');
  await e.flush();
  const merged = fake.files[M].text;
  expect(parsePage(merged).meta.projekt).toBe('Beispielprojekt A');
  expect(idsOf(merged)).toEqual(['a', 'o']);
  expect(await e.read(M)).toBe(merged);
  expect(h.conflicts).toEqual([]); // keine Konfliktkopie, nichts geht verloren
  expect(await h.store.getAll('outbox')).toEqual([]);
});

test('svg: a project chosen here and strokes drawn elsewhere are both kept', async () => {
  fake.files[M] = { text: meetingPage({}, 'a'), sha: 's1' };
  await e.read(M);
  fake.files[M] = { text: meetingPage({}, 'a', 'r'), sha: 's2' };
  await e.write(M, meetingPage({ projekt: 'Beispielprojekt B' }, 'a'), 'svg');
  await e.flush();
  const merged = fake.files[M].text;
  expect(parsePage(merged).meta.projekt).toBe('Beispielprojekt B');
  expect(idsOf(merged)).toEqual(['a', 'r']);
  expect(h.conflicts).toEqual([]);
});

test('svg: the version before the first of several writes is the base of the merge', async () => {
  fake.files[M] = { text: meetingPage({}, 'a'), sha: 's1' };
  await e.read(M);
  fake.files[M] = { text: meetingPage({ projekt: 'Beispielprojekt A' }, 'a'), sha: 's2' };
  await e.write(M, meetingPage({}, 'a', 'o'), 'svg');
  await e.write(M, meetingPage({}, 'a', 'o', 'p'), 'svg'); // weiter geschrieben, bevor etwas hochgeht
  await e.flush();
  expect(parsePage(fake.files[M].text).meta.projekt).toBe('Beispielprojekt A');
  expect(idsOf(fake.files[M].text)).toEqual(['a', 'o', 'p']);
});

test('svg: a stroke erased here stays erased when another device has added one', async () => {
  fake.files[M] = { text: meetingPage({}, 'a', 'b'), sha: 's1' };
  await e.read(M);
  fake.files[M] = { text: meetingPage({}, 'a', 'b', 'r'), sha: 's2' };
  await e.write(M, meetingPage({}, 'a'), 'svg'); // b wurde hier radiert
  await e.flush();
  expect(idsOf(fake.files[M].text)).toEqual(['a', 'r']);
  expect(await e.read(M)).toBe(fake.files[M].text);
});

test('svg: a stroke erased elsewhere stays erased when strokes were drawn here', async () => {
  fake.files[M] = { text: meetingPage({}, 'a', 'b'), sha: 's1' };
  await e.read(M);
  fake.files[M] = { text: meetingPage({}, 'a'), sha: 's2' }; // b wurde woanders radiert
  await e.write(M, meetingPage({}, 'a', 'b', 'o'), 'svg');
  await e.flush();
  expect(idsOf(fake.files[M].text)).toEqual(['a', 'o']);
});

test('svg: a page that was created on both devices has no common version: the strokes of both and the header set on the other device', async () => {
  fake.files[M] = { text: meetingPage({ projekt: 'Beispielprojekt A' }, 'r'), sha: 's2' };
  await e.write(M, meetingPage({ ort: 'Raum 3' }, 'o'), 'svg'); // hier nie gelesen: keine gemeinsame Fassung, Projekt leer
  await e.flush();
  expect(idsOf(fake.files[M].text)).toEqual(['o', 'r']);
  expect(parsePage(fake.files[M].text).meta).toMatchObject({ projekt: 'Beispielprojekt A', ort: 'Raum 3' });
  expect(h.conflicts).toEqual([]);
});

// ---------- Weitergeschrieben, während zusammengeführt hochgeladen wird ----------

/**
 * Die Seite hält `before` (sha s1). Hier kommt `ours` dazu, auf GitHub hat ein anderes Gerät inzwischen `theirs` hochgeladen
 * (sha s2). Der Abgleich führt zusammen und lädt hoch, und während die Antwort darauf aussteht, schreibt die Seite `newer`.
 */
async function writeWhileTheMergedTextGoesUp(path: string, kind: 'md' | 'svg', v: { before: string; ours: string; theirs: string; newer: string }) {
  fake.files[path] = { text: v.before, sha: 's1' };
  await e.read(path);
  fake.files[path] = { text: v.theirs, sha: 's2' };
  await e.write(path, v.ours, kind);
  const hold = fake.hold('put'); // der erste Upload trifft auf s2 (409), angehalten wird der zusammengeführte
  const flushing = e.flush();
  await hold.reached; // das Zusammengeführte ist bei GitHub, die Antwort steht noch aus
  await e.write(path, v.newer, kind);
  hold.release();
  await flushing;
  await e.flush();
}

test('svg: a stroke undone while the merged page goes up stays undone, and the local copy is what GitHub has', async () => {
  const before = svgPage('s1');
  // Hier kommt Strich s2 dazu, ein anderes Gerät hat s9 hochgeladen. Rückgängig nimmt s2 wieder weg, solange das
  // Zusammengeführte (s1, s2, s9) unterwegs ist.
  await writeWhileTheMergedTextGoesUp(S, 'svg', { before, ours: svgPage('s1', 's2'), theirs: svgPage('s1', 's9'), newer: before });
  expect(idsOf(fake.files[S].text)).toEqual(['s1', 's9']); // s2 kommt nicht zurück, s9 bleibt
  expect(await h.store.get('files', S)).toMatchObject({ text: fake.files[S].text, sha: fake.files[S].sha, base: fake.files[S].text });
  expect(await h.store.getAll('outbox')).toEqual([]);
  expect(h.remoteChanges).toContainEqual([S]); // die Seite liest neu und bekommt s9
  expect(h.conflicts).toEqual([]);
  expect(h.errors).toEqual([]);
});

test('md: a tick taken back while the merged note goes up stays taken back, and the change from elsewhere stays', async () => {
  const ticked = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  const unticked = toggleTask(ticked, lineOf(ticked, 'Liste Planobjekte'));
  expect(unticked).toBe(base);
  const theirs = base.replace('todo:AAMkTEST2%%', 'todo:AAMkTEST2 gemeldet%%');
  await writeWhileTheMergedTextGoesUp(A, 'md', { before: base, ours: ticked, theirs, newer: unticked });
  const text = fake.files[A].text;
  expect(text).toBe(theirs); // ohne Haken, mit der Änderung der Routine
  expect(await h.store.get('files', A)).toMatchObject({ text, sha: fake.files[A].sha, base: text });
  expect(await e.read(A)).toBe(text);
  expect(await h.store.getAll('outbox')).toEqual([]);
  expect(h.conflicts).toEqual([]);
});

test('md: a further change made while the merged note goes up is put on top of it and goes up next', async () => {
  const ticked = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  const both = toggleTask(ticked, lineOf(ticked, 'Reorga abstimmen'));
  const theirs = base.replace('todo:AAMkTEST2%%', 'todo:AAMkTEST2 gemeldet%%');
  await writeWhileTheMergedTextGoesUp(A, 'md', { before: base, ours: ticked, theirs, newer: both });
  const text = fake.files[A].text;
  expect(text).toContain('- [x] Liste Planobjekte');
  expect(text).toContain('- [ ] Reorga abstimmen');
  expect(text).toContain('todo:AAMkTEST2 gemeldet');
  // Die neuere Änderung beruhte schon auf dem Hochgeladenen: kein zweiter Umweg über einen Konflikt
  expect(fake.log.filter((line) => line.startsWith(`put ${A} `))).toEqual([`put ${A} s1`, `put ${A} s2`, `put ${A} s101`]);
  expect(await h.store.getAll('outbox')).toEqual([]);
  expect(h.conflicts).toEqual([]);
});

test('svg: a newer text that cannot be put on top of the merged upload is not settled on the old base: it goes up and becomes a copy', async () => {
  // Die Fassung auf GitHub war nicht lesbar (s1). Hier wurde eine Seite darüber geschrieben, dort eine andere hochgeladen (s2).
  // Während die beiden vereint hochgehen, steht hier wieder genau der alte Text: Er lässt sich nicht auf das Hochgeladene
  // setzen, darf aber auch nicht als „nichts hochzuladen“ gelten, denn GitHub hat längst etwas anderes.
  await writeWhileTheMergedTextGoesUp(S, 'svg', { before: 'kaputt', ours: svgPage('o'), theirs: svgPage('r'), newer: 'kaputt' });
  expect(idsOf(fake.files[S].text)).toEqual(['o', 'r']); // das Vereinte bleibt auf GitHub
  expect(fake.files[SVG_COPY].text).toBe('kaputt'); // und die neuere Fassung steht in der Kopie, nichts ist still verworfen
  expect(h.conflicts).toEqual([{ path: S, copyPath: SVG_COPY }]);
  expect(await h.store.get('files', S)).toMatchObject({ text: fake.files[S].text, sha: fake.files[S].sha });
  expect(await h.store.getAll('outbox')).toEqual([]);
});

// ---------- Die Liste der offenen Punkte ----------

test('the routine rewrites the list while a tick is waiting: one upload with both, no copy', async () => {
  fake.files[PUNKTE_PATH] = { text: LISTE, sha: 's1' };
  await e.read(PUNKTE_PATH);
  await e.write(PUNKTE_PATH, setzePunkt(LISTE, '1a2b3c4d', { erledigt: true })!, 'md');
  fake.files[PUNKTE_PATH] = { text: NEU_GESCHRIEBEN, sha: 's2' };
  await e.flush();
  expect(fake.files[PUNKTE_PATH].text).toBe(setzePunkt(NEU_GESCHRIEBEN, '1a2b3c4d', { erledigt: true }));
  expect(fake.messages).toHaveLength(1);
  expect(h.conflicts).toEqual([]);
  expect(await h.store.getAll('outbox')).toEqual([]);
});

test('ticks set while the merged list is on its way, or before the page has read it, keep their points', async () => {
  fake.files[PUNKTE_PATH] = { text: LISTE, sha: 's1' };
  await e.read(PUNKTE_PATH);
  const eins = setzePunkt(LISTE, '1a2b3c4d', { erledigt: true })!;
  await e.write(PUNKTE_PATH, eins, 'md');
  fake.files[PUNKTE_PATH] = { text: NEU_GESCHRIEBEN, sha: 's2' };
  const put = fake.hold('put');
  const flushed = e.flush();
  await put.reached;
  // Während des Hochladens: Haken am ersten Punkt wieder weg, einer am zweiten dazu.
  const zwei = setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })!;
  await e.write(PUNKTE_PATH, zwei, 'md');
  put.release();
  await flushed;
  const rebased = setzePunkt(NEU_GESCHRIEBEN, '5e6f7a8b', { erledigt: true })!;
  expect((await h.store.get('outbox', PUNKTE_PATH))?.text).toBe(rebased);

  // Die Seite hält noch ihren alten Text und hakt darauf weiter.
  await e.write(PUNKTE_PATH, setzePunkt(zwei, '1a2b3c4d', { bleibt: true })!, 'md');
  const alle = setzePunkt(rebased, '1a2b3c4d', { bleibt: true })!;
  expect((await h.store.get('outbox', PUNKTE_PATH))?.text).toBe(alle);
  await e.flush();
  expect(fake.files[PUNKTE_PATH].text).toBe(alle);
  expect(h.conflicts).toEqual([]);
});

// ---------- Zurückgenommen nach dem Zusammenführen ----------

test('a tick taken back after a merge, before the page has read it, is gone on GitHub too', async () => {
  fake.files[PUNKTE_PATH] = { text: LISTE, sha: 's1' };
  await e.read(PUNKTE_PATH);
  await e.write(PUNKTE_PATH, setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })!, 'md');
  fake.files[PUNKTE_PATH] = { text: NEU_GESCHRIEBEN, sha: 's2' };
  await e.flush();
  expect(fake.files[PUNKTE_PATH].text).toBe(setzePunkt(NEU_GESCHRIEBEN, '5e6f7a8b', { erledigt: true }));
  await e.write(PUNKTE_PATH, LISTE, 'md');
  await e.flush();
  expect(fake.files[PUNKTE_PATH].text).toBe(NEU_GESCHRIEBEN);
  expect((await h.store.get('files', PUNKTE_PATH))?.text).toBe(NEU_GESCHRIEBEN);
  expect(h.conflicts).toEqual([]);
});

test('svg: a stroke erased after a merge, before the page has read it, is gone on GitHub too', async () => {
  fake.files[S] = { text: svgPage('a'), sha: 's1' };
  await e.read(S);
  fake.files[S] = { text: svgPage('a', 'r'), sha: 's2' };
  await e.write(S, svgPage('a', 'o'), 'svg');
  await e.flush();
  await e.write(S, svgPage('a'), 'svg'); // Strich o wieder wegradiert
  await e.flush();
  expect(parsePage(fake.files[S].text).strokes.map((s) => s.id).sort()).toEqual(['a', 'r']);
  expect(h.conflicts).toEqual([]);
});

test('writing the sent text once more after a merge loses nothing', async () => {
  fake.files[PUNKTE_PATH] = { text: LISTE, sha: 's1' };
  await e.read(PUNKTE_PATH);
  const ours = setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })!;
  await e.write(PUNKTE_PATH, ours, 'md');
  fake.files[PUNKTE_PATH] = { text: NEU_GESCHRIEBEN, sha: 's2' };
  await e.flush();
  const vereint = fake.files[PUNKTE_PATH].text;
  await e.write(PUNKTE_PATH, ours, 'md');
  await e.flush();
  expect(fake.files[PUNKTE_PATH].text).toBe(vereint);
  expect((await h.store.get('files', PUNKTE_PATH))?.text).toBe(vereint);
  expect(await h.store.getAll('outbox')).toEqual([]);
  expect(h.conflicts).toEqual([]);
});

test('taken back and set again before the upload, the merged version stays', async () => {
  fake.files[PUNKTE_PATH] = { text: LISTE, sha: 's1' };
  await e.read(PUNKTE_PATH);
  const ours = setzePunkt(LISTE, '5e6f7a8b', { erledigt: true })!;
  await e.write(PUNKTE_PATH, ours, 'md');
  fake.files[PUNKTE_PATH] = { text: NEU_GESCHRIEBEN, sha: 's2' };
  await e.flush();
  const vereint = fake.files[PUNKTE_PATH].text;
  await e.write(PUNKTE_PATH, LISTE, 'md');
  await e.write(PUNKTE_PATH, ours, 'md');
  await e.flush();
  expect(fake.files[PUNKTE_PATH].text).toBe(vereint);
  expect((await h.store.get('files', PUNKTE_PATH))?.text).toBe(vereint);
  expect(await h.store.getAll('outbox')).toEqual([]);
});

// ---------- Der Ausgangspunkt der Seite ist ihr eigener Text ----------

const PA = '1a2b3c4d';
const PB = '5e6f7a8b';
/** Die Liste mit Haken an diesen Punkten. */
const mitHaken = (md: string, ...ids: string[]) => ids.reduce((text, id) => setzePunkt(text, id, { erledigt: true })!, md);
const puts = (path: string) => fake.log.filter((line) => line.startsWith(`put ${path} `)).length;

/** Gleicht ab und schreibt `text`, während das (gelungene) Hochladen unterwegs ist. */
async function writeDuringUpload(path: string, text: string) {
  const put = fake.hold('put');
  const flushed = e.flush();
  await put.reached;
  await e.write(path, text, 'md');
  put.release();
  await flushed;
}

/** Die Seite hat die Liste gelesen, auf GitHub liegt inzwischen die neue Fassung der Routine. */
async function listRewritten() {
  fake.files[PUNKTE_PATH] = { text: LISTE, sha: 's1' };
  await e.read(PUNKTE_PATH);
  fake.files[PUNKTE_PATH] = { text: NEU_GESCHRIEBEN, sha: 's2' };
}

test('a tick set during a merged upload and taken back after the next one is gone on GitHub', async () => {
  await listRewritten();
  await e.write(PUNKTE_PATH, mitHaken(LISTE, PB), 'md');
  await writeDuringUpload(PUNKTE_PATH, mitHaken(LISTE, PB, PA));
  await e.flush();
  await e.write(PUNKTE_PATH, mitHaken(LISTE, PB), 'md'); // ohne neu zu lesen
  await e.flush();
  expect(fake.files[PUNKTE_PATH].text).toBe(mitHaken(NEU_GESCHRIEBEN, PB));
  expect((await h.store.get('files', PUNKTE_PATH))?.text).toBe(fake.files[PUNKTE_PATH].text);
});

test('a tick taken back and set again around an upload with another one arrives on GitHub', async () => {
  await listRewritten();
  await e.write(PUNKTE_PATH, mitHaken(LISTE, PA), 'md');
  await e.flush();
  await e.write(PUNKTE_PATH, LISTE, 'md');
  await writeDuringUpload(PUNKTE_PATH, mitHaken(LISTE, PB));
  await e.flush();
  await e.write(PUNKTE_PATH, mitHaken(LISTE, PB, PA), 'md');
  await e.flush();
  expect(fake.files[PUNKTE_PATH].text).toBe(mitHaken(NEU_GESCHRIEBEN, PB, PA));
  expect(e.status.value).toEqual({ state: 'gesichert', pending: 0 });
});

const HEUTE = base.replace('Urlaube im Plan nachziehen', 'Urlaube heute nachziehen');

/** Die Seite hat ihren Haken geschickt, er wurde mit einer fremden Änderung vereint, und sie hat noch nicht neu gelesen. */
async function mergedButNotReread() {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  const sent = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  await e.write(A, sent, 'md');
  fake.files[A] = { text: HEUTE, sha: 's2' };
  await e.flush();
  return { sent, merged: fake.files[A].text };
}

/** Die lokale Kopie ist, was auf GitHub liegt, und nichts wartet. */
async function localIsRemote(remote: string) {
  expect(fake.files[A].text).toBe(remote);
  expect((await h.store.get('files', A))?.text).toBe(remote);
  expect(await h.store.getAll('outbox')).toEqual([]);
}

test('a change taken back after a conflict copy leaves the local copy on the remote text', async () => {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  fake.files[A] = { text: HEUTE, sha: 's2' };
  await e.write(A, base.replace('Urlaube im Plan nachziehen', 'Urlaube morgen nachziehen'), 'md');
  await e.flush();
  expect(h.conflicts).toHaveLength(1);
  await e.write(A, base, 'md');
  await e.flush();
  await localIsRemote(HEUTE);
});

test('the same after a merge: the conflict copy keeps the mark', async () => {
  const { sent, merged } = await mergedButNotReread();
  const theirs = merged.replace('Urlaube heute nachziehen', 'Urlaube gestern nachziehen');
  fake.files[A] = { text: theirs, sha: 's9' };
  await e.write(A, sent.replace('Urlaube im Plan nachziehen', 'Urlaube morgen nachziehen'), 'md');
  await e.flush();
  expect(h.conflicts).toHaveLength(1);
  await e.write(A, sent, 'md');
  await e.flush();
  await localIsRemote(theirs);
});

test('deleted and written again before the delete goes out: the merged text stays', async () => {
  const { sent, merged } = await mergedButNotReread();
  await e.write(A, base, 'md');
  await e.remove(A);
  await e.write(A, sent, 'md');
  await e.flush();
  await localIsRemote(merged);
});

test('a delete that is called off keeps the mark for the next write', async () => {
  const { sent, merged } = await mergedButNotReread();
  await e.write(A, base, 'md');
  await e.remove(A);
  await e.flush(); // die alte sha passt nicht mehr: Das Löschen entfällt
  expect(fake.files[A].text).toBe(merged);
  await e.write(A, sent, 'md');
  await e.flush();
  await localIsRemote(merged);
});

test('when the newer text cannot be moved onto the merged one, taking it back still merges', async () => {
  fake.files[A] = { text: base, sha: 's1' };
  await e.read(A);
  const sent = toggleTask(base, lineOf(base, 'Liste Planobjekte'));
  await e.write(A, sent, 'md');
  fake.files[A] = { text: HEUTE, sha: 's2' };
  await writeDuringUpload(A, sent.replace('Urlaube im Plan nachziehen', 'Urlaube morgen nachziehen'));
  const merged = fake.files[A].text;
  await e.write(A, sent, 'md');
  await e.flush();
  await localIsRemote(merged);
});

test('after a normal upload the mark is gone: taking a change back sends nothing', async () => {
  const { sent } = await mergedButNotReread();
  // Auf GitHub steht wieder genau das Geschickte: Das nächste Hochladen geht ohne Zusammenführen durch.
  fake.files[A] = { text: sent, sha: 's9' };
  const next = toggleTask(sent, lineOf(sent, 'Reorga abstimmen'));
  await e.write(A, next, 'md');
  await writeDuringUpload(A, sent);
  expect(fake.files[A].text).toBe(next);
  await e.write(A, next, 'md');
  const requests = fake.log.length;
  await e.flush();
  expect(fake.log.length).toBe(requests);
  await localIsRemote(next);
});

test('after the newer text moved onto the merged one the mark is gone too', async () => {
  const { sent } = await mergedButNotReread();
  await e.write(A, toggleTask(sent, lineOf(sent, 'Reorga abstimmen')), 'md');
  await writeDuringUpload(A, toggleTask(toggleTask(sent, lineOf(sent, 'Reorga abstimmen')), lineOf(sent, 'Liste Planobjekte')));
  const uploaded = fake.files[A].text;
  await e.read(A);
  await e.write(A, uploaded, 'md');
  const before = puts(A);
  const requests = fake.log.length;
  await e.flush();
  expect(puts(A)).toBe(before);
  expect(fake.log.length).toBe(requests);
  await localIsRemote(uploaded);
});

test('deleting a page with an unread stroke of the other device waiting: the delete is called off', async () => {
  fake.files[S] = { text: svgPage('a'), sha: 's1' };
  await e.read(S);
  fake.files[S] = { text: svgPage('a', 'r'), sha: 's2' }; // ein anderes Gerät hat Strich r ergänzt
  await e.write(S, svgPage('a', 'p'), 'svg');
  const put = fake.hold('put');
  const flushed = e.flush();
  await put.reached;
  await e.write(S, svgPage('a', 'p', 'o'), 'svg');
  put.release();
  await flushed;
  await e.write(S, svgPage('a', 'p'), 'svg'); // o wieder weg
  await e.flush(); // nichts hochzuladen
  expect(await h.store.getAll('outbox')).toEqual([]);
  await e.write(S, svgPage('a', 'p', 'q'), 'svg'); // ohne neu zu lesen
  await e.remove(S);
  await e.flush();
  expect(parsePage(fake.files[S].text).strokes.map((s) => s.id).sort()).toEqual(['a', 'p', 'r']);
  expect((await h.store.get('files', S))?.text).toBe(fake.files[S].text);
  expect(await h.store.getAll('outbox')).toEqual([]);
});
