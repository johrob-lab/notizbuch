import { useEffect, useRef, useState } from 'preact/hooks';
import { eigeneSchrift } from '../handschrift/eigeneSchrift';
import { SCHRIFT_FEHLER } from '../handschrift/schriftStand';
import { looksLikeKey } from '../ki/claude';
import { dollarLabel } from '../ki/cost';
import { formatDay, formatStand } from '../lib/dates';
import { handschriftAn, kiModelOf, vollbildOf, type KiModel, type Settings } from '../lib/settings';
import { ZEICHEN } from '../pages/handschrift';
import { AccessForm, type AccessValues } from './AccessForm';
import { confirmDialog } from './Dialog';
import { FAILED } from './texts';
import { inkPrefs, setInkPrefs } from './inkPrefs';
import { pruefenTitel } from './toolActions';

// Die Einstellungen dieses Geräts: Glättung des Stifts, Vorhersage, Gerät und der Zugang zu GitHub. Eine Wahl gilt sofort
// (der nächste Strich schreibt damit) und wird gespeichert. Der Token steht hier nie: nur, dass er gespeichert ist und bis
// wann er gilt. „Zugang ändern“ öffnet dasselbe Formular wie die Einrichtung, immer leer. Auf dem iPad kommt der Abschnitt „KI“
// dazu: Der Schlüssel für Claude steht ebenso nie da, nur ob er gespeichert ist, und wie viele Zeilen „Prüfen“ diesen Monat las.
// Pausiert das Prüfen, steht hier auch, warum: Am iPad zeigt der Knopf keinen Titel. Vor dem Zugang steht der Abschnitt „Eigene
// Handschrift“: wie viele Zeichen das Blatt hat, der Weg dorthin und der Schalter für die vorbereiteten Punkte.

type Choices = Pick<Settings, 'smoothing' | 'prediction' | 'device' | 'messung' | 'vollbild' | 'kiModel' | 'handschrift'>;

/** Wie viele Zeilen „Prüfen“ im laufenden Monat gelesen hat und was sie kosteten (US-Cent). `monat` ist der Name, zum Beispiel `November`. */
type PruefenZaehler = { monat: string; zeilen: number; cents: number };

type Props = {
  settings: Settings;
  /** Die Warnung, dass der Zugang bald abläuft (oder schon abgelaufen ist), oder `null`. */
  warning: string | null;
  /** Das zweite Fenster eines Geräts darf nichts ändern: Alles ist gesperrt. */
  passive: boolean;
  /** Übernimmt die Wahl sofort und speichert sie. Scheitert das Speichern, wirft es. */
  onChange(patch: Partial<Choices>): Promise<void>;
  /** Prüft den neuen Zugang und speichert ihn. Liefert den Text, was nicht geklappt hat, oder `null`. */
  onAccess(values: AccessValues): Promise<string | null>;
  /** Prüft den KI-Schlüssel und speichert ihn. Liefert den Text, was nicht passt, oder `null`. */
  onKiKey(key: string): Promise<string | null>;
  /** Vergisst den KI-Schlüssel. */
  onKiRemove(): Promise<void>;
  /** Liest Zeilen und Kosten von „Prüfen“ im laufenden Monat. Ohne Angabe steht keine Zeile dazu da. */
  pruefenZaehler?: () => Promise<PruefenZaehler>;
  /** Warum das Prüfen gerade pausiert (der Text aus dem Zustand des Mitlesers), sonst nichts: Dann fehlt die Zeile dazu. */
  pruefenPause?: string | null;
  /** Die schmale Fassung am iPhone: nur das Gerät, der Zugang und die Version. Alles andere gehört zum Stift oder zur KI am iPad. */
  handy?: boolean;
};

type Option<T extends string> = { value: T; label: string };

const SMOOTHING: Option<Settings['smoothing']>[] = [
  { value: 'aus', label: 'aus' },
  { value: 'leicht', label: 'leicht' },
  { value: 'mittel', label: 'mittel' },
  { value: 'stark', label: 'stark' },
];
/** Die Füllfeder glättet nicht mit der Glättung, sondern mit der Strich-Stabilisierung in ihrem Regler-Fenster. */
const SMOOTHING_HINT = 'Gilt für Kugelschreiber und Fineliner. Die Füllfeder hat eigene Regler: zweimal auf die Füllfeder tippen.';
const ON_OFF: Option<'an' | 'aus'>[] = [
  { value: 'an', label: 'an' },
  { value: 'aus', label: 'aus' },
];
const VOLLBILD_TOOLS: Option<'kreis' | 'tab'>[] = [
  { value: 'kreis', label: 'Kreis' },
  { value: 'tab', label: 'Tab' },
];
const KI_MODELS: Option<KiModel>[] = [
  { value: 'sonnet', label: 'Sonnet (genauer)' },
  { value: 'haiku', label: 'Haiku (sparsam)' },
];
const DEVICES: Option<Settings['device']>[] = [
  { value: 'iPad', label: 'iPad' },
  { value: 'iPhone', label: 'iPhone' },
  { value: 'Firmen-PC', label: 'Firmen-PC' },
];

/** Eine Wahl aus wenigen Möglichkeiten: Jede ist eine große Fläche, die ein Finger trifft. `hint` steht als Zeile darunter. */
function Choice<T extends string>({
  title,
  name,
  value,
  options,
  hint,
  onPick,
}: {
  title: string;
  name: string;
  value: T;
  options: Option<T>[];
  hint?: string;
  onPick(value: T): void;
}) {
  const hintId = hint ? `${name}-hinweis` : undefined;
  return (
    <fieldset class="wahl" aria-describedby={hintId}>
      <legend>{title}</legend>
      <div class="wahl-flaechen">
        {options.map((option) => (
          <label key={option.value}>
            <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onPick(option.value)} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {hint && (
        <p id={hintId} class="wahl-hinweis">
          {hint}
        </p>
      )}
    </fieldset>
  );
}

/** Die Zeile zu „Prüfen“, zum Beispiel `Prüfen im November: 312 Zeilen, etwa 0,94 $`. */
function pruefenText({ monat, zeilen, cents }: PruefenZaehler): string {
  if (zeilen === 0) return `Prüfen im ${monat}: noch keine Zeilen`;
  return `Prüfen im ${monat}: ${zeilen} ${zeilen === 1 ? 'Zeile' : 'Zeilen'}, ${dollarLabel(cents)}`;
}

/**
 * Der Abschnitt „KI“: Stand des Schlüssels, das Feld dafür, das Modell. Der Schlüssel wird erst auf die Form geprüft, dann bei
 * Claude (kostenlos) und erst danach gespeichert. Er bleibt nur im Feld, solange er nicht gespeichert ist, und steht nie in der Anzeige.
 * Mit gespeichertem Schlüssel steht am Ende, wie viele Zeilen „Prüfen“ diesen Monat las und was sie etwa kosteten, und solange das
 * Prüfen pausiert, davor mit demselben Text wie am Knopf, warum.
 */
function KiSection({
  settings,
  onKiKey,
  onKiRemove,
  onPick,
  pruefenZaehler,
  pruefenPause,
}: {
  settings: Settings;
  onKiKey(key: string): Promise<string | null>;
  onKiRemove(): Promise<void>;
  onPick(patch: Partial<Choices>): void;
  pruefenZaehler?: () => Promise<PruefenZaehler>;
  pruefenPause?: string | null;
}) {
  const [key, setKey] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Der Zähler wird gelesen, sobald ein Schlüssel gespeichert ist. Lässt er sich nicht lesen, fehlt nur die Zeile.
  const withKey = Boolean(settings.kiKey);
  const [zaehler, setZaehler] = useState<PruefenZaehler | null>(null);
  useEffect(() => {
    if (!withKey || !pruefenZaehler) return;
    let current = true;
    pruefenZaehler().then(
      (z) => {
        if (current) setZaehler(z);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [withKey, pruefenZaehler]);

  const submit = async (event: Event) => {
    event.preventDefault();
    if (working.current) return; // ein zweiter Tipp, während geprüft wird, tut nichts
    const clean = key.trim();
    if (!looksLikeKey(clean)) {
      setMessage('Das ist kein KI-Schlüssel. Er beginnt mit sk-ant-.');
      return;
    }
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      const result = await onKiKey(clean);
      if (!mounted.current) return;
      if (result === null) {
        setKey(''); // gespeichert: Der Schlüssel bleibt nicht im Feld stehen
        setMessage('Gespeichert.');
      } else setMessage(result);
    } catch {
      // Kein Text aus dem Fehler: Er könnte Teile der Anfrage enthalten.
      if (mounted.current) setMessage(FAILED);
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const remove = async () => {
    setMessage('');
    let yes: boolean;
    try {
      yes = await confirmDialog({ frage: 'Den KI-Schlüssel und die Kopie deiner Notizen von diesem iPad entfernen?', ja: 'Entfernen' });
    } catch {
      // Eine Rückfrage, die nicht aufgeht, gilt wie „Abbrechen“: Schlüssel und Kopie bleiben, und die Einstellungen sagen es.
      if (mounted.current) setMessage(FAILED);
      return;
    }
    if (!yes) return;
    try {
      await onKiRemove();
      if (mounted.current) setMessage('');
    } catch {
      if (mounted.current) setMessage(FAILED);
    }
  };

  return (
    <section class="ki" aria-labelledby="ki-titel">
      <h2 id="ki-titel">KI</h2>
      <p class="ki-stand">Schlüssel: {settings.kiKey ? 'gespeichert' : 'keiner'}</p>
      <form class="zugang-formular" noValidate aria-busy={busy} onSubmit={submit}>
        <div class="feld">
          <label for="ki-schluessel">KI-Schlüssel</label>
          <input
            id="ki-schluessel"
            type="password"
            autoComplete="off"
            autoCapitalize="off"
            autocorrect="off"
            spellcheck={false}
            value={key}
            onInput={(e) => setKey(e.currentTarget.value)}
          />
        </div>
        {/* Auch leer im Baum: Eine Meldung, die erst später erscheint, liest die Sprachausgabe nur dann vor. */}
        <p class="ki-meldung" role="status">
          {message}
        </p>
        <div class="zugang-knoepfe">
          <button type="submit" class="knopf primaer" disabled={busy}>
            {busy ? 'Wird geprüft …' : 'Prüfen und speichern'}
          </button>
          {settings.kiKey && (
            <button type="button" class="knopf" disabled={busy} onClick={() => void remove()}>
              Schlüssel entfernen
            </button>
          )}
        </div>
      </form>
      <Choice title="Modell" name="modell" value={kiModelOf(settings)} options={KI_MODELS} onPick={(kiModel) => onPick({ kiModel })} />
      <p class="wahl-hinweis">Der Schlüssel bleibt auf diesem iPad, bezahlt wird aus dem API-Guthaben, das Limit steht in der Claude Console.</p>
      {pruefenPause && <p class="wahl-hinweis ki-pruefen-pause">{pruefenTitel(pruefenPause)}</p>}
      {withKey && zaehler && <p class="wahl-hinweis ki-pruefen">{pruefenText(zaehler)}</p>}
    </section>
  );
}

/** Was unter dem Schalter steht, wenn die vorbereiteten Punkte trotzdem in der fertigen Schrift stehen. */
const IN_FERTIGER_SCHRIFT = 'Die Punkte stehen in der fertigen Schrift.';

/**
 * Der Abschnitt „Eigene Handschrift“: wie viele Zeichen auf dem Blatt stehen (solange es nicht gelesen ist, dass es gelesen wird),
 * der Weg zum Blatt und der Schalter für die vorbereiteten Punkte. Darunter steht, warum die Punkte in der fertigen Schrift stehen,
 * obwohl es eine eigene geben sollte: Sie geht gerade nicht, oder das Blatt hat noch kein Zeichen. Den Stand liest er aus der
 * eigenen Schrift (`eigeneSchrift.stand`) und zeichnet neu, sobald er sich ändert.
 */
function HandschriftSection({ an, onPick }: { an: boolean; onPick(patch: Partial<Choices>): void }) {
  const { anzahl, fehler } = eigeneSchrift.stand.value;
  const hinweis = fehler !== null ? `${SCHRIFT_FEHLER} ${IN_FERTIGER_SCHRIFT}` : an && anzahl === 0 ? `Noch keine Zeichen auf dem Blatt: ${IN_FERTIGER_SCHRIFT}` : undefined;
  // Ein Blatt, das sich nicht lesen lässt, ist gelesen: Dann steht nur der Hinweis da.
  const stand = anzahl !== null ? `${anzahl} von ${ZEICHEN.length} Zeichen geschrieben.` : fehler === null ? 'Das Blatt wird gelesen.' : null;
  return (
    <section class="handschrift" aria-labelledby="handschrift-titel">
      <h2 id="handschrift-titel">Eigene Handschrift</h2>
      {stand && <p class="handschrift-stand">{stand}</p>}
      <a class="knopf" href="#/handschrift">
        Blatt öffnen
      </a>
      <Choice
        title="Vorbereitete Punkte in eigener Handschrift"
        name="eigene-handschrift"
        value={an ? 'an' : 'aus'}
        options={ON_OFF}
        hint={hinweis}
        onPick={(next) => onPick({ handschrift: next === 'an' })}
      />
    </section>
  );
}

export function SettingsPage({ settings, warning, passive, onChange, onAccess, onKiKey, onKiRemove, pruefenZaehler, pruefenPause, handy }: Props) {
  const [changing, setChanging] = useState(false);
  const [problem, setProblem] = useState('');

  const pick = (patch: Partial<Choices>) => {
    setProblem('');
    onChange(patch).catch(() => setProblem(FAILED));
  };

  return (
    <section class="einstellungen">
      <h1>Einstellungen</h1>
      {/* Im zweiten Fenster eines Geräts ist alles gesperrt: Gespeichert wird nur vom Fenster, das schreiben darf. */}
      <fieldset class="einstellungen-gruppe" disabled={passive}>
        {!handy && (
          <>
            <Choice title="Glättung" name="glaettung" value={settings.smoothing} options={SMOOTHING} hint={SMOOTHING_HINT} onPick={(smoothing) => pick({ smoothing })} />
            <Choice
              title="Vorhersage"
              name="vorhersage"
              value={settings.prediction ? 'an' : 'aus'}
              options={ON_OFF}
              onPick={(next) => pick({ prediction: next === 'an' })}
            />
          </>
        )}
        <Choice title="Gerät" name="geraet" value={settings.device} options={DEVICES} onPick={(device) => pick({ device })} />
        {!handy && (
          <>
            <Choice
              title="Werkzeuge im Vollbild"
              name="vollbild-werkzeuge"
              value={vollbildOf(settings).werkzeuge}
              options={VOLLBILD_TOOLS}
              onPick={(werkzeuge) => pick({ vollbild: { ...vollbildOf(settings), werkzeuge } })}
            />
            <Choice
              title="Kritzeln löscht"
              name="kritzeln"
              value={inkPrefs.value.scribble ? 'an' : 'aus'}
              options={ON_OFF}
              onPick={(next) => setInkPrefs({ scribble: next === 'an' })}
            />
            <Choice
              title="Gerade Linien"
              name="gerade-linien"
              value={inkPrefs.value.gerade ? 'an' : 'aus'}
              options={ON_OFF}
              onPick={(next) => setInkPrefs({ gerade: next === 'an' })}
            />
            <Choice
              title="Messung anzeigen"
              name="messung"
              value={settings.messung ? 'an' : 'aus'}
              options={ON_OFF}
              onPick={(next) => pick({ messung: next === 'an' })}
            />
          </>
        )}
        <p class="einstellungen-fehler" role="alert">
          {problem}
        </p>

        {!handy && <HandschriftSection an={handschriftAn(settings)} onPick={pick} />}

        <section class="zugang" aria-labelledby="zugang-titel">
          <h2 id="zugang-titel">Zugang</h2>
          <dl class="zugang-daten">
            <div>
              <dt>Token</dt>
              <dd>{settings.tokenExpiry ? `gespeichert, gültig bis ${formatDay(settings.tokenExpiry)}` : 'gespeichert'}</dd>
            </div>
            <div>
              <dt>Repository</dt>
              <dd>{settings.repo}</dd>
            </div>
          </dl>
          {warning !== null && <p class="ablauf">{warning}</p>}
          {changing ? (
            <AccessForm
              repo={settings.repo}
              onCancel={() => setChanging(false)}
              onSubmit={async (values) => {
                const result = await onAccess(values);
                if (result === null) setChanging(false);
                return result;
              }}
            />
          ) : (
            <button type="button" class="knopf" onClick={() => setChanging(true)}>
              Zugang ändern
            </button>
          )}
        </section>

        {!handy && settings.device === 'iPad' && (
          <KiSection settings={settings} onKiKey={onKiKey} onKiRemove={onKiRemove} onPick={pick} pruefenZaehler={pruefenZaehler} pruefenPause={pruefenPause} />
        )}
      </fieldset>
      {/* Woran man am Gerät sieht, ob die neue Version schon läuft. */}
      <p class="version">Version vom {formatStand(__STAND__)}</p>
    </section>
  );
}
