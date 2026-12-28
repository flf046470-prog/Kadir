/**
 * The sun's shafts are light in the air against the rock and the ground, and nothing else: those are drawn
 * first, the light on them, and trees, players and the sky over it. Nobody has the glare in front of them.
 */
export const SHAFT_ORDER = -10;
export const BEHIND_SHAFTS = SHAFT_ORDER - 1;
/** A headset's panels are drawn after everything solid in the world, whatever stands in front of them… */
export const PANEL_ORDER = 2000;
/** …and the player's own hands after those, so that a hand in front of a panel is in front of it. */
export const HAND_ORDER = PANEL_ORDER + 1;
