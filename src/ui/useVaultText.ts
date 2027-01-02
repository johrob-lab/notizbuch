import { useEffect, useState } from 'preact/hooks';
import { isNotUtf8 } from '../sync/base64';
import type { SyncEngine } from '../sync/engine';
import { normalizePath } from '../sync/paths';
import { askingFor, lastAnswer } from './lastAnswers';
import { onNoteWrite } from './noteQueue';
import { retryCues } from './retryCues';

/** Die Antwort für eine Datei, die es gibt, die sich aber nicht lesen lässt (zum Beispiel Text, der kein UTF-8 ist). */
export const UNLESBAR = Symbol('unlesbar');

/** Die Antwort mit `ohneNetz`: Die Datei ist nicht auf dem Gerät, und GitHub ließ sich nicht fragen. */
export const OHNE_NETZ = Symbol('ohneNetz');

/**
 * Der Text einer Datei des Vaults (zum Beispiel des Excel-Stands der Sperren), solange die Seite offen ist: `undefined`, bis die
 * Engine geantwortet hat, `null`, wenn die Datei fehlt oder sich ohne Netz nicht holen lässt (keine Kopie auf dem Gerät),
 * `UNLESBAR`, wenn sie sich nicht lesen lässt. Ändert ein anderes Gerät die Datei, kommt der neue Text von selbst, ebenso nach
 * `announceNoteWrite` für sie (dieses Gerät hat sie geschrieben). `path` darf in jeder Unicode-Form kommen (auch mit zerlegten
 * Umlauten): Gelesen, verglichen und gemeldet wird mit der NFC-Form.
 *
 * Bis die eigene Anfrage antwortet, gilt die letzte Antwort, die die Engine für diese Datei gab, auch einer Seite davor (siehe
 * `lastAnswers.ts`). Für eine Datei, die sich nicht lesen ließ, merkt sich die Engine `null`. Antwortet eine frühere Anfrage erst
 * nach einer späteren, gilt die spätere.
 *
 * Mit `ohneNetz` fragt der Haken `engine.lookup` und unterscheidet „die Datei gibt es nicht“ (`null`) von „ohne Netz nicht zu
 * holen“ (`OHNE_NETZ`). Solange eines von beiden gilt, fragt er neu, wenn das Netz zurück ist, die App in den Vordergrund kommt und
 * alle drei Minuten: Auch eine Datei, die die Routine erst noch schreibt, kommt so von selbst (die Engine sieht nur nach denen, die sie
 * schon hat). Scheitert ein solcher Versuch, bleibt `null` stehen. Ohne die Wahl bleibt alles wie oben.
 */
export function useVaultText(
  engine: SyncEngine,
  path: string,
  o: { ohneNetz?: boolean } = {},
): string | null | undefined | typeof UNLESBAR | typeof OHNE_NETZ {
  const ohneNetz = o.ohneNetz === true;
  const [text, setText] = useState<string | null | undefined | typeof UNLESBAR | typeof OHNE_NETZ>(() =>
    lastAnswer(engine, normalizePath(path)),
  );

  useEffect(() => {
    const nfc = normalizePath(path);
    let current = true;
    // Zählt die Anfragen: Antwortet eine frühere erst nach einer späteren, gilt die spätere.
    let latest = 0;
    // Solange es keinen Text gab, lohnt ein neuer Versuch bei einem Anlass von `retryCues`.
    let wartet = false;
    // Es steht fest, dass es die Datei nicht gibt: Scheitert ein neuer Versuch, ändert das nichts daran.
    let fehlt = false;
    const load = () => {
      const mine = ++latest;
      const keep = askingFor(engine, nfc);
      const antwort: Promise<string | null | typeof OHNE_NETZ> = ohneNetz
        ? engine.lookup(nfc).then((r) => (r.text === null && r.unknown ? OHNE_NETZ : r.text))
        : engine.read(nfc);
      antwort.then(
        (answer) => {
          // Ein Fehlschlag, der Netz heißt, ist keine Antwort über die Datei: Die nächste Seite beginnt nicht mit `null`.
          if (answer !== OHNE_NETZ) keep(answer);
          if (current && mine === latest && !(fehlt && answer === OHNE_NETZ)) {
            fehlt = ohneNetz && answer === null;
            wartet = fehlt || answer === OHNE_NETZ;
            setText(answer);
          }
        },
        (error) => {
          if (fehlt && !isNotUtf8(error)) return;
          keep(null);
          if (current && mine === latest) setText(UNLESBAR);
        },
      );
    };
    load();
    const stopCues = ohneNetz ? retryCues(() => wartet && load()) : () => {};
    const stop = engine.addRemoteChangeListener((paths) => {
      if (paths.some((changed) => normalizePath(changed) === nfc)) load();
    });
    const stopWrites = onNoteWrite(engine, (written) => {
      if (normalizePath(written) === nfc) load();
    });
    return () => {
      current = false;
      stopCues();
      stop();
      stopWrites();
    };
  }, [engine, path, ohneNetz]);

  return text;
}
