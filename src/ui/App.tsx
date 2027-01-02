import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Kopie } from '../gehirn/kopie';
import { useEigeneSchrift } from '../handschrift/eigeneSchrift';
import { SMOOTHING } from '../ink/types';
import { checkKey, FAILURE_TEXT } from '../ki/claude';
import { Mitleser } from '../lesen/mitleser';
import { openLeseSpeicher, type LeseSpeicher } from '../lesen/speicher';
import { AccessChangedError, accessProblem, PendingChangesError, saveAccess, waitingText } from '../lib/access';
import { MONTHS, monthKey, todayVienna, type Day } from '../lib/dates';
import { sperrenZiel } from '../lib/sperren';
import { expiryWarning, knownExpiry } from '../lib/expiry';
import { pageName } from '../lib/filenames';
import { handschriftAn, kiModelOf, loadSettings, pruefenAn, updateSettings, vollbildOf, type Settings, type Vollbild } from '../lib/settings';
import { initInkPrefs } from './inkPrefs';
import { SyncEngine } from '../sync/engine';
import { GitHubClient, type ListDir, type ReadFile } from '../sync/github';
import { openStore, type Store } from '../sync/store';
import { acquireActiveWindow, type ActiveWindow } from './activeWindow';
import type { AccessValues } from './AccessForm';
import type { AskHooks, AskPage } from './ask';
import { AskWindow, type AskControl } from './AskWindow';
import { BesprechungenPage } from './BesprechungenPage';
import { BesprechungPage } from './BesprechungPage';
import { HandschriftPage } from './HandschriftPage';
import { JahrPage } from './JahrPage';
import { lassoSchritte, type PruefenHooks } from './Lesemarken';
import { MonatPage } from './MonatPage';
import { MonthTabs } from './MonthTabs';
import { SperrenPage } from './SperrenPage';
import { draftsSettled, parkedPaths } from './pageSession';
import type { PageProps } from './PageView';
import { parseRoute, routeHash, shownMonth, STEP_LABELS, stepTargets, type Route, type Steps } from './router';
import { HandyApp } from './handy/HandyApp';
import { SettingsPage } from './Settings';
import { Setup } from './Setup';
import { TagPage } from './TagPage';
import { ACCESS_BUSY, FAILED, OTHER_WINDOW, SWITCHING } from './texts';
import { TodosPage } from './TodosPage';
import { TopBar } from './TopBar';
import { WochePage } from './WochePage';
import './app.css';

/** Alles, was zu einem Zugang gehört: Wechselt das Repository, entsteht das alles neu. */
type Session = {
  engine: SyncEngine;
  client: GitHubClient;
  settings: Settings;
  listDir: ListDir;
  readFile: ReadFile;
};

type Ready = { phase: 'bereit'; store: Store; window: ActiveWindow } & Session;

type Boot = { phase: 'laden' } | { phase: 'einrichten'; store: Store } | { phase: 'fehler' } | Ready;

/** Was beim Schließen der App aufgeräumt werden muss, und was gerade läuft. */
type Live = {
  store?: Store;
  /** Die Engine, die gilt. Sie ist vermerkt, bevor sie startet: Schließt die App währenddessen, hält das Aufräumen auch sie an. */
  engine?: SyncEngine;
  /** Die Frage nach der Sperre des Fensters, ab dem Augenblick, in dem sie gestellt ist: Schließt die App, bevor der Browser antwortet, gibt das Aufräumen die Sperre frei, sobald sie kommt. */
  lock?: Promise<ActiveWindow>;
  /** Eine Änderung des Zugangs läuft. Es läuft nie mehr als eine. */
  changing: boolean;
  gone: boolean;
};

/** Die Einstellungen als Seite. Solange der Zugang umgestellt wird, zeigt die App nur sie, welche Adresse auch dasteht. */
const SETTINGS_ROUTE: Route = { view: 'einstellungen', key: '' };

/** Der Speicher des Mitlesens aus `halter`: beim ersten Zugriff geöffnet und dann behalten. Scheitert das Öffnen, öffnet der nächste Zugriff neu. */
function leseSpeicherVon(halter: { current: Promise<LeseSpeicher> | null }): Promise<LeseSpeicher> {
  const offen = (halter.current ??= openLeseSpeicher());
  offen.catch(() => {
    if (halter.current === offen) halter.current = null;
  });
  return offen;
}

function useHash(): string {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}

/**
 * Der Kalendertag in Wien. Er ändert sich nicht mitten im Schreiben, sondern wenn die App wieder sichtbar wird: Wer sie über
 * Nacht im Hintergrund lässt, bekommt dann den Hinweis auf den Ablauf des Zugangs, der erst heute fällig ist.
 */
function useToday(): Day {
  const [today, setToday] = useState(() => todayVienna());
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') setToday(todayVienna());
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  return today;
}

/** Die Warnung vor dem Ablauf, für diesen Augenblick gerechnet: nach dem Datum, das GitHub genannt hat, sonst nach dem aus der Einrichtung. */
const warningFor = (client: GitHubClient, typedExpiry: Day | undefined): string | null => expiryWarning(knownExpiry(client, typedExpiry), new Date());

function Seite({ route, listDir, readFile, onSteps, onSperrenOpen, ...page }: { route: Route; listDir: ListDir; readFile: ReadFile; onSteps(steps: Steps | null): void; onSperrenOpen(key: string): void } & PageProps) {
  switch (route.view) {
    case 'tag':
      return <TagPage day={route.key} listDir={listDir} {...page} />;
    case 'woche':
      return <WochePage week={route.key} {...page} />;
    case 'monat':
      return <MonatPage month={route.key} {...page} />;
    case 'besprechung':
      return <BesprechungPage base={route.key} n={route.n ?? 1} listDir={listDir} readFile={readFile} onSteps={onSteps} {...page} />;
    case 'sperren':
      return <SperrenPage sperrenKey={route.key} readFile={readFile} onOpen={onSperrenOpen} {...page} />;
    case 'handschrift':
      return <HandschriftPage {...page} />;
    case 'besprechungen':
    case 'todos':
    case 'einstellungen':
      return null; // Einstellungen und die beiden Listen sind keine Seite zum Schreiben, die App zeigt sie selbst
    case 'jahr':
    case 'halbjahr':
      return null; // Die Jahresseiten sind nur zum Ansehen, die App zeigt sie selbst (`JahrPage`)
  }
}

export function App() {
  const [boot, setBoot] = useState<Boot>({ phase: 'laden' });
  const bootNow = useRef(boot);
  bootNow.current = boot;
  // Das Repository wird gewechselt: Bis das durch ist, wartet die App. Sie zeigt nur die Einstellungen und nimmt weder eine Berührung
  // noch einen Strich an, denn die Seiten gehörten sonst zur Engine und zu den Dateien des alten Repositorys.
  const [switching, setSwitching] = useState(false);
  const hash = useHash();
  const today = useToday();
  // Nur wenn sich die Adresse ändert: Ohne gültige Adresse gilt „heute“, und das soll sich nicht mitten im Schreiben
  // ändern, weil nach Mitternacht etwas anderes neu gezeichnet wird.
  const route = useMemo(() => (switching ? SETTINGS_ROUTE : parseRoute(hash)), [hash, switching]);
  // Wohin ‹ und › von einer Besprechungsseite aus führen, mit der Adresse der Seite, für die das gilt: Beim Wechsel zur
  // nächsten Seite gilt der Stand der alten nicht mehr, auch nicht für den Augenblick, bis die neue ihren meldet.
  const [pageSteps, setPageSteps] = useState<{ hash: string; steps: Steps } | null>(null);
  const here = routeHash(route);
  const reportSteps = useCallback((steps: Steps | null) => setPageSteps(steps && { hash: here, steps }), [here]);
  // Ein Tipp auf „Besprechungen“, während die Liste offen ist, zählt hoch. Die Zahl gehört zum Schlüssel der Liste: Sie entsteht
  // neu und lädt alles noch einmal.
  const [listRound, setListRound] = useState(0);
  // „Frag Claude“: Das Fenster gehört der App und bleibt beim Blättern offen. Die offene Seite meldet sich an (`askPage`), der Knopf
  // öffnet es über `askControl`.
  const askControl = useRef<AskControl | null>(null);
  const [askPage, setAskPage] = useState<AskPage | null>(null);

  // Der Hinweis zum Start: Er kommt mit dem Start der Sitzung und, wenn sich dadurch ein anderer Text ergibt, noch einmal an einem anderen
  // Tag, sobald die App wieder sichtbar wird. Derselbe Text kommt nicht wieder, auch wenn man ihn geschlossen hat. (`today` stößt nur
  // das Neurechnen an.)
  const usedClient = boot.phase === 'bereit' ? boot.client : null;
  const typedExpiry = boot.phase === 'bereit' ? boot.settings.tokenExpiry : undefined;
  const startNotice = useMemo(() => (usedClient === null ? null : warningFor(usedClient, typedExpiry)), [usedClient, typedExpiry, today]);

  const live = useRef<Live>({ changing: false, gone: false });

  /**
   * Merkt sich die Engine, die gilt, und beendet die, die sie ablöst: Es läuft immer genau eine, und beim Schließen der App wird
   * genau diese angehalten.
   */
  const register = (engine: SyncEngine): void => {
    const replaced = live.current.engine;
    live.current.engine = engine;
    if (replaced !== undefined && replaced !== engine) replaced.close();
  };

  /**
   * Startet die Engine für diese Einstellungen. Ein Fenster, das nicht schreiben darf (`active` ist falsch), bekommt eine Engine,
   * die nur liest: Sie fragt GitHub nicht, lädt nichts hoch und legt nichts im Speicher an. Ist die App am Ende des Starts
   * geschlossen (oder die Engine abgelöst), gibt es keine Sitzung: `null`.
   */
  const startSession = async (store: Store, settings: Settings, active: boolean): Promise<Session | null> => {
    const client = new GitHubClient({ token: settings.token, repo: settings.repo });
    const engine = new SyncEngine({ client, store, device: settings.device, readOnly: !active });
    register(engine); // vor dem Start, damit das Schließen der App sie auch mitten im Start anhält
    await engine.start();
    if (live.current.gone || live.current.engine !== engine) {
      engine.stop();
      return null;
    }
    // Die Dateilisten (Projekte, Seiten einer Besprechung) holt die Oberfläche selbst: Sie gehören nicht zum Abgleich.
    return { engine, client, settings, listDir: (folder) => client.listDir(folder), readFile: (path) => client.getFile(path).then((file) => (file ? file.text : null)) };
  };

  /**
   * Das Fenster fragt einmal, ob es schreiben darf, und behält die Antwort, solange es offen ist. Dann läuft die Engine. Ein
   * Fenster, das die Sperre nicht bekommt, liest nur und sagt es. Ist die App inzwischen geschlossen, startet nichts (`null`):
   * Die Sperre, nach der gefragt wurde, gibt das Aufräumen frei, sobald der Browser antwortet.
   */
  const begin = async (store: Store, settings: Settings): Promise<Ready | null> => {
    if (live.current.gone) return null;
    const hold = await (live.current.lock ??= acquireActiveWindow());
    if (live.current.gone) return null;
    const session = await startSession(store, settings, hold.active);
    if (session === null) return null;
    // Die Werkzeugwahl gilt für alle Seiten. Gespeichert wird sie nur vom Fenster, das schreiben darf.
    initInkPrefs(settings, hold.active ? store : undefined);
    return { phase: 'bereit', store, window: hold, ...session };
  };

  useEffect(() => {
    live.current.gone = false;
    void (async () => {
      try {
        const store = await openStore();
        if (live.current.gone) {
          store.close(); // die App wurde geschlossen, bevor der Speicher offen war: Das Aufräumen kannte ihn nicht
          return;
        }
        live.current.store = store;
        const settings = await loadSettings(store);
        if (live.current.gone) return;
        if (!settings) {
          setBoot({ phase: 'einrichten', store });
          return;
        }
        const next = await begin(store, settings);
        if (next !== null && !live.current.gone) setBoot(next);
      } catch {
        if (!live.current.gone) setBoot({ phase: 'fehler' });
      }
    })();
    return () => {
      live.current.gone = true;
      live.current.engine?.stop();
      // Die Sperre kommt vielleicht erst später vom Browser: Dann wird sie sofort wieder freigegeben.
      void live.current.lock?.then((hold) => hold.release(), () => undefined);
      live.current.store?.close();
    };
    // `begin` hängt nur von `live` ab, das sich nie ändert.
  }, []);

  /** Setzt die Oberfläche auf eine andere Sitzung um: neue Engine, neuer Client, neue Einstellungen. */
  const take = (session: Session) => setBoot((now) => (now.phase === 'bereit' ? { ...now, ...session } : now));

  /**
   * Startet die Sitzung für diese Einstellungen und setzt die Oberfläche darauf um. Die Engine davor ist beendet; gelingt es nicht,
   * eine neue zu starten, bleibt nur der Fehlerschirm, denn eine App mit beendeter Engine sähe gesund aus und schriebe nichts.
   */
  const restart = async (store: Store, settings: Settings): Promise<void> => {
    try {
      const session = await startSession(store, settings, true);
      if (session !== null) take(session);
    } catch {
      if (!live.current.gone) setBoot({ phase: 'fehler' });
    }
  };

  /**
   * Ein Wechsel, der nicht stattgefunden hat, oder ein Speicher, der anders aussieht, als die App glaubte: Es geht mit dem weiter,
   * was im Speicher steht (nicht mit dem, was die App vor der Prüfung gelesen hat, und was ein anderes Fenster inzwischen geändert
   * haben kann), in einer neuen Engine, denn die alte ist beendet.
   */
  const resume = async (store: Store): Promise<void> => {
    let stored: Settings | null;
    try {
      stored = await loadSettings(store);
    } catch {
      if (!live.current.gone) setBoot({ phase: 'fehler' });
      return;
    }
    if (live.current.gone) return;
    if (stored === null) {
      // Die Einstellungen sind weg (der Browser hat die Daten dieser Seite gelöscht): Es bleibt die Einrichtung.
      live.current.engine?.close();
      setBoot({ phase: 'einrichten', store });
      return;
    }
    await restart(store, stored);
  };

  // ---------- Einrichtung ----------

  /**
   * Ein anderes Fenster hat die Einrichtung inzwischen abgeschlossen: Dieses ändert und leert nichts, es öffnet die App mit dem,
   * was gespeichert ist. Liefert den Text, was nicht geklappt hat, oder `null`.
   */
  const reopen = async (store: Store): Promise<string | null> => {
    const stored = await loadSettings(store);
    if (live.current.gone) return null;
    if (stored === null) return FAILED;
    const next = await begin(store, stored);
    if (next === null) return null;
    setBoot(next);
    window.location.hash = routeHash({ view: 'tag', key: todayVienna() });
    return null;
  };

  const setUp = async (values: AccessValues): Promise<string | null> => {
    const now = bootNow.current;
    if (now.phase !== 'einrichten') return FAILED;
    const { store } = now;
    const client = new GitHubClient({ token: values.token, repo: values.repo });
    const problem = await accessProblem(client);
    if (live.current.gone) return null;
    if (problem !== null) return problem;
    let saved: Settings;
    try {
      saved = (await saveAccess(store, values, values.device, null)).settings;
    } catch (error) {
      if (error instanceof AccessChangedError) return reopen(store);
      throw error;
    }
    const next = await begin(store, saved);
    if (next === null) return null;
    setBoot(next);
    window.location.hash = routeHash({ view: 'tag', key: todayVienna() });
    return null;
  };

  // ---------- Einstellungen ----------

  /** Eine Wahl der Einstellungen gilt sofort und wird gespeichert, ausgehend vom Stand im Speicher: Nichts anderes geht dabei verloren. */
  const choose = async (patch: Partial<Pick<Settings, 'smoothing' | 'prediction' | 'device' | 'messung' | 'vollbild' | 'kiModel' | 'handschrift'>>): Promise<void> => {
    const now = bootNow.current;
    if (now.phase !== 'bereit' || !now.window.active) return;
    const before = Object.fromEntries(Object.keys(patch).map((key) => [key, now.settings[key as keyof Settings]])) as Partial<Settings>;
    setBoot((current) => (current.phase === 'bereit' ? { ...current, settings: { ...current.settings, ...patch } } : current));
    if (patch.device) now.engine.setDevice(patch.device);
    try {
      await updateSettings(now.store, (saved) => ({ ...saved, ...patch, ...(patch.vollbild && { vollbild: { ...vollbildOf(saved), ...patch.vollbild } }) }));
    } catch (error) {
      // Gespeichert ist nichts: Die Oberfläche zeigt wieder, was gilt, und die Seite sagt, dass es nicht geklappt hat.
      setBoot((current) => (current.phase === 'bereit' ? { ...current, settings: { ...current.settings, ...before } } : current));
      if (before.device) now.engine.setDevice(before.device);
      throw error;
    }
  };

  /**
   * Ein neuer Zugang. Bei einem anderen Repository wird zuerst gesichert, was noch wartet (zum alten Repository, mit dem alten
   * Zugang), und dem neuen wird nichts geschickt, solange etwas wartet. Dazu gehören Striche verlassener Seiten, die nur im
   * Arbeitsspeicher liegen (siehe `PageSession`): Die App wartet, bis ihre Sitzungen sie gespeichert oder aufgehoben haben, und
   * ein aufgehobener Entwurf zählt wie eine wartende Änderung. Dann beendet die App die alte Engine und leert in einem Zug mit
   * dem Speichern der Einstellungen alles, was zum alten Repository gehört: So kann nichts davon ins neue gelangen.
   * Bei gleichem Repository gilt der neue Token für die laufende Engine, und Dateien und Warteschlange bleiben, wie sie sind.
   * Nach jedem Warten gilt noch, dass die App offen ist und die Engine dieselbe: Sonst endet die Änderung, ohne etwas zu tun.
   */
  const applyAccess = async (now: Ready, values: AccessValues, switching: boolean): Promise<string | null> => {
    const { store, engine, settings } = now;
    const abandoned = () => live.current.gone || live.current.engine !== engine;

    if (switching) {
      // Danach steht jeder fertige Entwurf in der Warteschlange.
      await draftsSettled(engine);
      if (abandoned()) return FAILED;
      await engine.flush();
      if (abandoned()) return FAILED;
      const waiting = await store.count('outbox');
      if (abandoned()) return FAILED;
      const pages = parkedPaths(engine).map(pageName);
      if (waiting > 0 || pages.length > 0) return waitingText(waiting, pages);
    }
    const client = new GitHubClient({ token: values.token, repo: values.repo });
    const problem = await accessProblem(client);
    if (abandoned()) return FAILED;
    if (problem !== null) return problem;

    // Ab hier schreibt und lädt die alte Engine nichts mehr. Was sie schon in den Speicher gestellt hat, sieht die Prüfung beim Speichern.
    if (switching) engine.close();
    let result: Awaited<ReturnType<typeof saveAccess>>;
    try {
      result = await saveAccess(store, values, settings.device, settings.repo);
    } catch (error) {
      const refused = error instanceof PendingChangesError || error instanceof AccessChangedError ? error : null;
      // Nichts wurde gewechselt. Beim Wechsel ist die alte Engine beendet, und war der Speicher ein anderer als gedacht, passt sie auch nicht mehr.
      if (switching || error instanceof AccessChangedError) await resume(store);
      if (refused !== null) return refused.message;
      throw error;
    }
    if (abandoned()) return FAILED;

    if (result.switched) {
      await restart(store, result.settings);
      return null;
    }
    // Gleiches Repository: Token und Ablaufdatum gelten, alles andere in den Einstellungen bleibt, wie es die Oberfläche gerade hat.
    engine.setClient(client);
    const { token, tokenExpiry } = result.settings;
    setBoot((current) =>
      current.phase === 'bereit' ? { ...current, client, listDir: (folder) => client.listDir(folder), readFile: (path) => client.getFile(path).then((file) => (file ? file.text : null)), settings: { ...current.settings, token, tokenExpiry } } : current,
    );
    // Was mit dem alten Token nicht ging, geht jetzt: hochladen, was wartet, und nach Änderungen anderswo fragen.
    void engine.flush();
    void engine.pollRemote();
    return null;
  };

  /**
   * Prüft den KI-Schlüssel (der Zähler für Token bei Claude kostet nichts) und speichert ihn nur, wenn er passt. Gibt den Text
   * zurück, was nicht passt, sonst `null`. Der Schlüssel steht in keinem Text und keinem Fehler.
   */
  const saveKiKey = async (input: string): Promise<string | null> => {
    const now = bootNow.current;
    if (now.phase !== 'bereit' || !now.window.active) return FAILED;
    const kiKey = input.trim();
    const failure = await checkKey(kiKey, kiModelOf(now.settings));
    if (failure !== null) return failure === 'key' ? 'Dieser Schlüssel passt nicht.' : failure === 'offline' ? 'Ohne Netz lässt sich der Schlüssel nicht prüfen.' : FAILURE_TEXT[failure];
    if (live.current.gone) return null;
    try {
      await updateSettings(now.store, (saved) => ({ ...saved, kiKey }));
    } catch {
      return FAILED;
    }
    setBoot((current) => (current.phase === 'bereit' ? { ...current, settings: { ...current.settings, kiKey } } : current));
    return null;
  };

  /** Vergisst den KI-Schlüssel: Das Feld verschwindet aus den Einstellungen, es wird nicht leer gespeichert. */
  const removeKiKey = async (): Promise<void> => {
    const now = bootNow.current;
    if (now.phase !== 'bereit' || !now.window.active) return;
    await updateSettings(now.store, (saved) => {
      const { kiKey: _removed, ...rest } = saved;
      return rest;
    });
    setBoot((current) => {
      if (current.phase !== 'bereit') return current;
      const { kiKey: _removed, ...rest } = current.settings;
      return { ...current, settings: rest };
    });
    // Die Kopie der Notizen gehört zum Schlüssel: Ein Fehler hier bleibt still, der Schlüssel ist trotzdem weg.
    try {
      await Kopie.loeschen();
    } catch {
      /* still */
    }
  };

  /**
   * Nimmt eine Änderung des Zugangs an, aber nur eine zugleich. Die Prüfung läuft weiter, auch wenn man das Formular verlässt (ein
   * neuer Token sperrt die App nicht); ein neues Formular könnte sonst eine zweite beginnen, die Engine und Einstellungen unter der
   * ersten austauscht. Ein Wechsel des Repositorys sperrt die App, bis er durch ist.
   */
  const changeAccess = async (values: AccessValues): Promise<string | null> => {
    const now = bootNow.current;
    if (now.phase !== 'bereit' || !now.window.active) return FAILED;
    if (live.current.changing) return ACCESS_BUSY;
    const switchesRepo = values.repo !== now.settings.repo;
    live.current.changing = true;
    if (switchesRepo) setSwitching(true);
    try {
      return await applyAccess(now, values, switchesRepo);
    } finally {
      live.current.changing = false;
      if (switchesRepo && !live.current.gone) setSwitching(false);
    }
  };

  // Der Schnellwechsel wurde verschoben: gleich auf dem Bildschirm, dann in den Einstellungen des Geräts. Gespeichert
  // wird der Stand aus dem Speicher, damit nichts überschrieben wird, was sich dort inzwischen geändert hat.
  const moveQuickSwitch = (pos: [number, number]) => {
    const now = bootNow.current;
    if (now.phase !== 'bereit' || !now.window.active) return; // das Fenster, das nur liest, speichert auch keine Einstellung
    setBoot((current) => (current.phase === 'bereit' ? { ...current, settings: { ...current.settings, quickSwitchPos: pos } } : current));
    void updateSettings(now.store, (saved) => ({ ...saved, quickSwitchPos: pos })).catch(() => undefined);
  };

  // Das Vollbild wurde ein- oder ausgeschaltet: gleich auf dem Bildschirm, dann in den Einstellungen des Geräts. Das Fenster, das
  // nur liest, ändert die Ansicht, speichert aber nichts. Ein Fehler beim Speichern ändert die Anzeige nicht.
  const setVollbild = (change: Partial<Vollbild>) => {
    const now = bootNow.current;
    if (now.phase !== 'bereit') return;
    setBoot((current) => (current.phase === 'bereit' ? { ...current, settings: { ...current.settings, vollbild: { ...vollbildOf(current.settings), ...change } } } : current));
    if (!now.window.active) return;
    void updateSettings(now.store, (saved) => ({ ...saved, vollbild: { ...vollbildOf(saved), ...change } })).catch(() => undefined);
  };

  // Die Sperrenseite, die zuletzt offen war, merkt sich das Gerät: „Sperren“ in der Leiste führt dorthin. Die Leiste kennt den Schlüssel
  // sofort (`boot.settings`), gespeichert wird nur im Fenster, das schreiben darf. Das zweite Fenster ändert nur die Anzeige.
  const openSperren = (key: string) => {
    const now = bootNow.current;
    if (now.phase !== 'bereit' || now.settings.sperren === key) return;
    setBoot((current) => (current.phase === 'bereit' ? { ...current, settings: { ...current.settings, sperren: key } } : current));
    if (!now.window.active) return;
    void updateSettings(now.store, (saved) => ({ ...saved, sperren: key })).catch(() => undefined);
  };
  const lastSperren = boot.phase === 'bereit' ? boot.settings.sperren : undefined;
  const sperrenKey = sperrenZiel(lastSperren, today);

  // Die eigene Schrift aus dem Blatt „Eigene Handschrift“: Die App liest das Blatt beim Start und wenn ein anderes Gerät es ändert,
  // die Seite des Blatts meldet jede Änderung selbst. Der Schalter kommt aus den Einstellungen des Geräts und gilt nur für die
  // vorbereiteten Punkte: Auf dem Blatt entsteht die Schrift für die Vorschau immer, und steht der Schalter auf „aus“, geht sie
  // beim Verlassen des Blatts wieder weg. Am iPhone gibt es weder das Blatt noch vorbereitete Punkte, also auch keine Schrift.
  useEigeneSchrift(
    boot.phase === 'bereit' && boot.settings.device !== 'iPhone' ? boot.engine : null,
    boot.phase === 'bereit' && (handschriftAn(boot.settings) || route.view === 'handschrift'),
  );

  // Jahresplaner und Jahresübersicht: nur zum Ansehen, die App zeigt sie selbst (`JahrPage`).
  const jahresseite = route.view === 'jahr' || route.view === 'halbjahr';
  // Die Liste der Besprechungen und die der offenen Punkte: zum Lesen und Antippen, auch sie zeigt die App selbst.
  const listenseite = route.view === 'besprechungen' || route.view === 'todos';

  // Vollbild gilt nur auf Seiten, nie in den Einstellungen, in den beiden Listen und auf den Jahresseiten, und nie am iPhone (der
  // Merker bleibt für das iPad gespeichert).
  const vollbild = boot.phase === 'bereit' && boot.settings.device !== 'iPhone' ? vollbildOf(boot.settings) : null;
  const fullscreen = vollbild !== null && vollbild.an && route.view !== 'einstellungen' && !listenseite && !jahresseite;

  // Wohin ‹ und › führen, in der Leiste oben wie im Rad: Die Schritte einer Besprechung gelten nur für die Seite, die sie gemeldet hat.
  const steps = pageSteps?.hash === here ? pageSteps.steps : undefined;
  const { back, forward } = stepTargets(route, steps);
  const nav = { back, forward, labels: STEP_LABELS[route.view], canBack: routeHash(back) !== here, canForward: routeHash(forward) !== here };

  // Die Reiter gehören zum Jahr und Monat der Seite, bei einer Woche zu denen ihres Donnerstags, auf den Jahresseiten zu deren Jahr.
  // Die Einstellungen, die beiden Listen, die Sperren und das Alphabet-Blatt sind keine Seiten des Kalenders und haben keine.
  const shown = shownMonth(route);
  const monthTabs = route.view !== 'einstellungen' && !listenseite && route.view !== 'sperren' && route.view !== 'handschrift';

  // „Frag Claude“ gibt es nur am iPad mit gespeichertem Schlüssel, in dem Fenster, das schreiben darf, und nicht, während der Zugang
  // umgestellt wird. Sonst gibt es weder Knopf noch Fenster.
  const askKey = boot.phase === 'bereit' && boot.settings.device === 'iPad' && boot.window.active && !switching ? boot.settings.kiKey : undefined;
  const canAsk = askKey !== undefined && askKey !== '';
  // Dieselben Haken, solange es „Frag Claude“ gibt: Sonst meldete sich die Seite bei jedem Zeichnen der App ab und wieder an. Die
  // Abmeldung räumt nur die Seite weg, die sich angemeldet hat, nicht eine, die schon nach ihr kam.
  const askHooks = useMemo<AskHooks>(
    () => ({
      open: (auswahl) => askControl.current?.open(auswahl),
      register: (page) => {
        setAskPage(page);
        return () => setAskPage((now) => (now === page ? null : now));
      },
    }),
    [canAsk],
  );

  // Mitlesen gibt es, wo es „Frag Claude“ gibt. Der Mitleser gehört zu Schlüssel, Modell und Engine: Wechselt eines davon oder fällt
  // „Frag Claude“ weg, hält er an, und es entsteht wenn nötig ein neuer, mit „Prüfen“ so, wie es in den Einstellungen steht. Die Seiten
  // bekommen ihn erst, wenn er gestartet ist, den Knopf „Prüfen“ aber gleich mit „Frag Claude“: So rückt in der Leiste nichts, wenn er
  // fertig ist. Seinen Speicher öffnet die App beim ersten Zugriff und behält ihn.
  const leseSpeicher = useRef<Promise<LeseSpeicher> | null>(null);
  /** Der Mitleser, sobald er gebaut ist, auch während er startet: Der Knopf schaltet ihn gleich um. */
  const leserJetzt = useRef<Mitleser | null>(null);
  const [mitleser, setMitleser] = useState<Mitleser | null>(null);
  /** Bringt die Schritte des Lassos von jeder Seite zum Mitleser, auch die, die kommen, während er startet. */
  const [schritte] = useState(() => lassoSchritte());
  const kiEngine = boot.phase === 'bereit' ? boot.engine : null;
  const kiModel = boot.phase === 'bereit' ? kiModelOf(boot.settings) : null;
  useEffect(() => {
    if (!askKey || !kiEngine || !kiModel) return;
    let weg = false;
    let leser: Mitleser | null = null;
    // Ohne Netz wartet eine Zeile. Safari bricht Abrufe auch ab, wenn die App in den Hintergrund geht: Kommt sie zurück, geht es weiter.
    const online = () => leser?.online();
    const sichtbar = () => {
      if (document.visibilityState === 'visible') leser?.online();
    };
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', sichtbar);
    void (async () => {
      try {
        const offen = await leseSpeicherVon(leseSpeicher);
        if (weg) return;
        const jetzt = bootNow.current;
        leser = new Mitleser({ engine: kiEngine, speicher: offen, key: askKey, model: kiModel, an: jetzt.phase === 'bereit' && pruefenAn(jetzt.settings) });
        leserJetzt.current = leser;
        // Schritte des Lassos, die kommen, während er startet, bekommt er danach (`lassoSchritte`).
        await schritte.starte(leser);
        if (!weg) setMitleser(leser);
      } catch {
        // Ohne Speicher wird nicht mitgelesen. Der nächste Mitleser öffnet ihn neu.
      }
    })();
    return () => {
      weg = true;
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', sichtbar);
      schritte.ende();
      leser?.stop();
      if (leserJetzt.current === leser) leserJetzt.current = null;
      setMitleser(null);
    };
  }, [askKey, kiEngine, kiModel]);

  /**
   * Der Knopf „Prüfen“: schaltet um, sofort beim Mitleser (aus vergisst gleich, was wartet) und auf den Seiten, dann in den
   * Einstellungen des Geräts, vom Stand im Speicher aus. Scheitert das Speichern, gilt die Wahl bis zum nächsten Start.
   */
  const schaltePruefen = () => {
    const now = bootNow.current;
    if (now.phase !== 'bereit' || !now.window.active) return;
    const an = !pruefenAn(now.settings);
    leserJetzt.current?.setzeAn(an);
    setBoot((current) => (current.phase === 'bereit' ? { ...current, settings: { ...current.settings, pruefen: an } } : current));
    void updateSettings(now.store, (saved) => ({ ...saved, pruefen: an })).catch(() => undefined);
  };

  // Was die Seiten zum Mitlesen bekommen. An oder aus steht in den Einstellungen (`pruefenAn`), ob es pausiert, sagt der Zustand des
  // Mitlesers: Die App liest ihn beim Zeichnen, pausiert das Prüfen oder geht es weiter, zeichnet sie neu, und der Knopf zeigt es.
  const pruefenEin = boot.phase === 'bereit' && pruefenAn(boot.settings);
  const pruefenPause = mitleser?.zustand.value.pause?.text ?? null;
  // `schaltePruefen` liest nur, was gerade gilt: Ein älteres davon tut dasselbe. `schritte` bleibt dasselbe.
  const pruefen = useMemo<PruefenHooks>(
    () => ({ mitleser, an: pruefenEin, pause: pruefenPause, umschalten: schaltePruefen, umziehen: schritte.umziehen }),
    [mitleser, pruefenEin, pruefenPause],
  );
  // Der Mitleser folgt der Einstellung, auf welchem Weg sie sich auch ändert (meist ist er schon so: Der Knopf schaltet ihn selbst).
  useEffect(() => mitleser?.setzeAn(pruefenEin), [mitleser, pruefenEin]);

  // Für die Einstellungen: Zeilen und Kosten von „Prüfen“ im laufenden Monat nach der Uhr in Wien, aus dem Speicher des Mitlesens.
  const pruefenZaehler = useCallback(async () => {
    const heute = todayVienna();
    const { zeilen, cents } = await (await leseSpeicherVon(leseSpeicher)).zaehler(monthKey(heute));
    return { monat: MONTHS[Number(heute.slice(5, 7)) - 1], zeilen, cents };
  }, []);

  // Was gleich unter der Leiste steht und bleibt: Das zweite Fenster eines Geräts liest nur, oder der Zugang wird umgestellt.
  const banner = boot.phase !== 'bereit' ? null : !boot.window.active ? OTHER_WINDOW : switching ? SWITCHING : null;
  const classes = [banner !== null ? 'mit-hinweis' : '', switching ? 'umstellen' : '', fullscreen ? 'vollbild' : ''].filter(Boolean).join(' ');

  // Die Einstellungen, am iPhone in der schmalen Fassung (`handy`).
  const settingsPage = (ready: Ready, handy: boolean) => (
    <SettingsPage
      key={here}
      settings={ready.settings}
      warning={warningFor(ready.client, ready.settings.tokenExpiry)}
      passive={!ready.window.active}
      onChange={choose}
      onAccess={changeAccess}
      onKiKey={saveKiKey}
      onKiRemove={removeKiKey}
      pruefenZaehler={pruefenZaehler}
      pruefenPause={pruefenPause}
      handy={handy}
    />
  );

  return (
    <main id="app" class={classes || undefined}>
      {boot.phase === 'bereit' && boot.settings.device === 'iPhone' ? (
        <>
          {banner !== null && (
            <p class="fensterhinweis" role="status">
              {banner}
            </p>
          )}
          <div class="inhalt" inert={switching}>
            {/* Bleibt eingehängt, auch in den Einstellungen: Reiter, Tag und die Kopie der Notizen gehen nicht verloren. */}
            <HandyApp
              engine={boot.engine}
              client={boot.client}
              repo={boot.settings.repo}
              heute={today}
              passive={!boot.window.active}
              startNotice={startNotice}
              einstellungen={route.view === 'einstellungen' ? settingsPage(boot, true) : null}
              onEinstellungen={() => (window.location.hash = routeHash(SETTINGS_ROUTE))}
              onZurueck={() => (window.location.hash = routeHash({ view: 'tag', key: today }))}
            />
          </div>
        </>
      ) : boot.phase === 'bereit' ? (
        <>
          <TopBar
            route={route}
            engine={boot.engine}
            steps={steps}
            sperrenKey={sperrenKey}
            startNotice={startNotice}
            passive={!boot.window.active}
            blocked={switching}
            vollbild={fullscreen}
            onVollbild={() => setVollbild({ an: true })}
            onReloadList={() => setListRound((round) => round + 1)}
          />
          {banner !== null && (
            <p class="fensterhinweis" role="status">
              {banner}
            </p>
          )}
          <div class="inhalt" inert={switching}>
            {/* Jede Seite ist ein eigenes Bauteil: Beim Wechsel wird die alte gesichert und geschlossen, die neue liest ihre Datei. */}
            {route.view === 'einstellungen' ? (
              settingsPage(boot, false)
            ) : route.view === 'besprechungen' ? (
              <BesprechungenPage key={`${here} ${listRound}`} engine={boot.engine} listDir={boot.listDir} />
            ) : route.view === 'todos' ? (
              // Ohne Schlüssel aus der Adresse: Ein anderes Thema geht in derselben Liste auf.
              <TodosPage engine={boot.engine} heute={today} thema={route.key} />
            ) : jahresseite ? (
              <JahrPage key={here} route={route} engine={boot.engine} />
            ) : (
              <Seite
                key={here}
                route={route}
                listDir={boot.listDir}
                readFile={boot.readFile}
                onSteps={reportSteps}
                onSperrenOpen={openSperren}
                engine={boot.engine}
                readOnly={boot.settings.device === 'Firmen-PC'}
                rahmen={boot.settings.device === 'Firmen-PC'}
                sigma={SMOOTHING[boot.settings.smoothing] ?? SMOOTHING.mittel}
                prediction={boot.settings.prediction}
                messung={boot.settings.messung ?? false}
                quickSwitchPos={boot.settings.quickSwitchPos}
                onQuickSwitchMove={moveQuickSwitch}
                vollbild={fullscreen ? vollbild.werkzeuge : null}
                nav={nav}
                onVollbildAus={() => setVollbild({ an: false })}
                ask={canAsk ? askHooks : undefined}
                pruefen={canAsk ? pruefen : undefined}
                ki={canAsk && askKey && kiModel ? { key: askKey, model: kiModel } : undefined}
              />
            )}
            {/* Auf den Jahresseiten gilt kein Monat als offen, hervorgehoben ist dort der Reiter „JAHR“. */}
            {monthTabs && !fullscreen && <MonthTabs year={Number(shown.slice(0, 4))} current={jahresseite ? '' : shown} jahrAktiv={jahresseite} />}
            {/* Außerhalb der Seite: Beim Blättern bleibt es offen. In den Einstellungen, den beiden Listen, auf dem Blatt
                „Eigene Handschrift“ und auf den Jahresseiten ist es versteckt. */}
            {canAsk && (
              <AskWindow
                engine={boot.engine}
                client={boot.client}
                repo={boot.settings.repo}
                kiKey={askKey}
                model={kiModelOf(boot.settings)}
                page={askPage}
                away={route.view === 'einstellungen' || listenseite || route.view === 'handschrift' || jahresseite}
                control={askControl}
              />
            )}
          </div>
        </>
      ) : boot.phase === 'einrichten' ? (
        <Setup onSubmit={setUp} />
      ) : (
        <>
          <h1>Notizbuch</h1>
          {boot.phase === 'fehler' && <p>Das Notizbuch lässt sich auf diesem Gerät nicht starten.</p>}
        </>
      )}
    </main>
  );
}
