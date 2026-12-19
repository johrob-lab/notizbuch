// Fenster, die unter der Werkzeugleiste stehen („Frag Claude“, „Als Text“): Ihre Oberkante liegt unter der letzten Zeile der Leiste.
// Unter 744 Punkten Breite bricht die Leiste um und ist höher als eine Zeile.

const ABSTAND = 8;

/**
 * Setzt `--frag-oben` am Element auf die Unterkante von `.leiste` im Elternelement plus 8 Punkte und folgt ihrer Größe (und der des
 * Fensters der Seite) sowie jedem Zeichnen der Seite: Die Leiste gehört der Seite und wird beim Blättern neu gebaut. Ohne Leiste
 * entfernt es die Eigenschaft, dann gilt der Wert aus dem Stilblatt (69px). Gibt das Aufräumen zurück. Dessen Zusatz `messen` misst
 * sofort neu (nach dem Öffnen und nach jedem Zeichnen, falls die Leiste inzwischen eine andere ist).
 */
export function unterDieLeiste(el: HTMLElement): (() => void) & { messen(): void } {
  let beobachtet: { bar: Element; observer: ResizeObserver } | null = null;
  const messen = () => {
    const bar = el.parentElement?.querySelector('.leiste');
    if (!bar) {
      el.style.removeProperty('--frag-oben');
      return;
    }
    const oben = Math.ceil(bar.getBoundingClientRect().bottom - el.parentElement!.getBoundingClientRect().top + ABSTAND);
    el.style.setProperty('--frag-oben', `${oben}px`);
    if (typeof ResizeObserver === 'undefined' || beobachtet?.bar === bar) return;
    beobachtet?.observer.disconnect();
    const observer = new ResizeObserver(messen);
    observer.observe(bar);
    beobachtet = { bar, observer };
  };
  messen();
  window.addEventListener('resize', messen);
  const auf = () => {
    window.removeEventListener('resize', messen);
    beobachtet?.observer.disconnect();
    beobachtet = null;
  };
  return Object.assign(auf, { messen });
}
