/** A headset's panels are drawn after everything solid in the world, whatever stands in front of them… */
export const PANEL_ORDER = 2000;
/** …and the player's own hands after those, so that a hand in front of a panel is in front of it. */
export const HAND_ORDER = PANEL_ORDER + 1;
