import type { Page } from '@playwright/test';

// Ersatz für `navigator.clipboard` in Playwright: Die echte Zwischenablage lässt sich dort nicht über Rechte lesen. Der Ersatz hält fest,
// was ankam: bei `write` die Typen des `ClipboardItem` und die Größe des PNG (erst nach dem Auflösen seines Promise), bei `writeText`
// den Text. Mit `ablageEinrichten(page)` vor dem Laden der App einbauen (`addInitScript`), mit `ablageGelesen(page)` auslesen.

/** Ein Eintrag, den die App in die Zwischenablage geschrieben hat. */
export type AblageEintrag = { art: 'bild'; typen: string[]; pngBytes: number } | { art: 'text'; text: string };

/**
 * Baut den Ersatz vor dem Start der App ein. Vor `openSeeded` aufrufen. Mit `verweigern` lehnen `write` und `writeText` ab, wie ein
 * Browser, der die Zwischenablage nicht freigibt: Es kommt nichts an.
 */
export async function ablageEinrichten(page: Page, o: { verweigern?: boolean } = {}): Promise<void> {
  await page.addInitScript((verweigern) => {
    const eintraege: unknown[] = [];
    (window as unknown as { __ablage: unknown[] }).__ablage = eintraege;
    const ersatz = {
      async write(items: ClipboardItem[]) {
        if (verweigern) throw new DOMException('Zwischenablage gesperrt', 'NotAllowedError');
        for (const item of items) {
          const typen = [...item.types];
          let pngBytes = 0;
          for (const typ of typen) {
            const blob = await item.getType(typ);
            if (typ === 'image/png') pngBytes = blob.size;
          }
          eintraege.push({ art: 'bild', typen, pngBytes });
        }
      },
      async writeText(text: string) {
        if (verweigern) throw new DOMException('Zwischenablage gesperrt', 'NotAllowedError');
        eintraege.push({ art: 'text', text });
      },
    };
    Object.defineProperty(navigator, 'clipboard', { value: ersatz, configurable: true });
  }, o.verweigern === true);
}

/** Alles, was die App bisher in die Zwischenablage geschrieben hat, in der Reihenfolge. */
export function ablageGelesen(page: Page): Promise<AblageEintrag[]> {
  return page.evaluate(() => (window as unknown as { __ablage: AblageEintrag[] }).__ablage);
}
