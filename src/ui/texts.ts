// Texte, die mehrere Stellen der Oberfläche gleich sagen müssen.

/** Etwas ist gescheitert, und ein neuer Versuch ist der richtige Weg. */
export const FAILED = 'Das hat nicht geklappt. Bitte noch einmal versuchen.';

/** Das Notizbuch ist schon in einem Fenster offen, das schreiben darf: Dieses liest nur. */
export const OTHER_WINDOW = 'Das Notizbuch ist schon in einem anderen Fenster offen.';

/** Das Repository wird gewechselt: Bis die Prüfung und das Speichern durch sind, wartet die App und nimmt nichts an. */
export const SWITCHING = 'Zugang wird umgestellt …';

/** Eine Änderung des Zugangs läuft noch (auch wenn man das Formular inzwischen verlassen hat): Eine zweite beginnt nicht daneben. */
export const ACCESS_BUSY = 'Es läuft schon eine Änderung des Zugangs. Bitte kurz warten.';

/** Das Bild der Auswahl des Lassos fehlt: „Als Text kopieren“ liest dann nichts, und „Claude fragen“ schickt die Frage nicht ab. */
export const AUSWAHL_OHNE_BILD = 'Das Bild der Auswahl ließ sich nicht erstellen.';

/** Die Antwort auf „Als Text“ wurde abgeschnitten: Die Auswahl hat zu viel Handschrift für eine Abschrift. */
export const AUSWAHL_ZU_GROSS = 'Die Auswahl ist zu groß. Bitte einen kleineren Teil auswählen.';
