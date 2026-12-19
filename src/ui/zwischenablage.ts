// Zwischenablage: Safari erlaubt das Schreiben nur innerhalb der Geste. Darum entsteht der `ClipboardItem` sofort, das PNG
// kommt als Promise nach. Jeder Fehler gibt `false` statt zu werfen.

/** Schreibt ein Bild in die Zwischenablage. `png` darf noch laufen, `null` oder ein Fehler dort ergibt `false`. */
export async function bildKopieren(png: Promise<Blob | null>): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
    // Das Promise für den Browser entsteht vor dem Konstruktor. Wirft er, bekommt die Ablehnung trotzdem einen Abnehmer.
    const bild = png.then((b) => b ?? Promise.reject(new Error('kein Bild')));
    bild.catch(() => undefined);
    const item = new ClipboardItem({ 'image/png': bild });
    await navigator.clipboard.write([item]);
    return true;
  } catch {
    return false;
  }
}

/** Schreibt einen Text in die Zwischenablage. */
export async function textKopieren(text: string): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
