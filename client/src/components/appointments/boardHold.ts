/**
 * Bug D8: a dialog opened from a Today card lives inside that card. The board's poll can move the card to another group (the patient
 * was checked in before the payment dialog opened), and a card in a new group is a new card — the dialog would close under the user.
 * While anything holds the board, polls and tab-visible reloads are skipped; the holder reloads the board itself when it lets go.
 */
let holds = 0;

/** Pauses the board's automatic reload until the returned function is called (once). */
export const holdBoard = (): (() => void) => {
  holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
  };
};

export const boardHeld = (): boolean => holds > 0;
