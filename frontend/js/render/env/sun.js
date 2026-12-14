// One sun and one sky palette for the whole game. The directional light, the shadow that follows the player, the sky dome and
// the environment map all read this file, so the light always comes from where the sun is drawn.
// No 3D engine in here (plain numbers), so it can be tested on its own.

/**
 * Direction from the scene toward the sun (unit vector). Elevation 42 degrees, coming from the east with a little north in it:
 * shadows fall to the west and a bit south. The two bases face each other north-south, so neither team looks into the sun.
 */
const ELEVATION = (42 * Math.PI) / 180;
const AZIMUTH = (-14 * Math.PI) / 180; // 0 = from the east (+x); negative turns toward -z
export const SUN_DIR = Object.freeze([
  Math.cos(ELEVATION) * Math.cos(AZIMUTH),
  Math.sin(ELEVATION),
  Math.cos(ELEVATION) * Math.sin(AZIMUTH)
]);

/** Colours as sRGB hex numbers (what three.js's `new Color(hex)` expects). */
export const SUN_COLOR = 0xfff0d6;
export const SKY_ZENITH = 0x2a64b8;
export const SKY_MID = 0x6aa0da;
export const SKY_HORIZON = 0xbad3e8;
export const SKY_GROUND = 0x6b6258; // what the sky light "sees" below the horizon: sunlit dry ground

/** The haze colour: far things fade into it, and the sky dome ends in the very same colour at the horizon. */
export const FOG_COLOR = SKY_HORIZON;

/** How far the sun light is placed from the player (the light is directional: only the direction counts, the shadow camera needs a place). */
export const SUN_DISTANCE = 130;
