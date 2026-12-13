/** Ob es etwas zum Rückgängigmachen und Wiederholen gibt. */
export type Historie = { canUndo: boolean; canRedo: boolean };

/** Dieselbe Historie, wenn sich nichts geändert hat (kein Neuaufbau der Oberfläche), sonst eine neue. */
export function historieNach(alt: Historie, canUndo: boolean, canRedo: boolean): Historie {
  return alt.canUndo === canUndo && alt.canRedo === canRedo ? alt : { canUndo, canRedo };
}
