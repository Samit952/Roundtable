// The trailer's running order, shared by trailer.js (the picture) and sound.mjs (the sound).
//
// The main story is drawn on its own clock, "story time", 0 to 50 seconds. The finished
// trailer plays that story and stops it at three points to show extra scenes on top of the
// table: setting up a table, choosing how much usage to spend, and the results at the end.
// While the story is stopped, the table keeps breathing (orbs bob, rings spin, the camera
// drifts), so nothing looks frozen.

/** [story from, story to] plays the story at normal speed; { hold, len, scene, shift } stops it.
 *  shift moves the camera sideways (in scene units) to make room for the scene's panel. */
export const PIECES = [
  [0, 11.56],
  { hold: 11.56, len: 6, scene: "setup", shift: 4.0 },
  [11.56, 20.7],
  { hold: 20.7, len: 6.5, scene: "modes", shift: 3.2 },
  [20.7, 43.1],
  { hold: 43.1, len: 23, scene: "results", shift: 0 },
  [43.1, 50],
  { hold: 50, len: 3, scene: null, shift: 0 },
];

export const STORY_END = 50;

// Each piece with its start and end in trailer time.
const LAID = [];
{
  let at = 0;
  for (const p of PIECES) {
    const len = Array.isArray(p) ? p[1] - p[0] : p.len;
    LAID.push({ p, start: at, end: at + len });
    at += len;
  }
}

/** Length of the finished trailer, in seconds. */
export const DURATION = LAID[LAID.length - 1].end;

/**
 * Where trailer time T falls. story: the story time to draw. scene, local, len: the extra
 * scene playing at T, if any, and how far into it T is.
 */
export function locate(T) {
  for (const { p, start, end } of LAID) {
    if (T < end || end === DURATION) {
      if (Array.isArray(p)) return { story: Math.min(p[0] + (T - start), p[1]), scene: null, local: 0, len: 0, shift: 0, start, end };
      return { story: p.hold, scene: p.scene, local: T - start, len: p.len, shift: p.shift, start, end };
    }
  }
  return { story: STORY_END, scene: null, local: 0, len: 0, shift: 0, start: DURATION, end: DURATION };
}

/** The trailer time at which story time t plays. A stop's own moment maps to just after it. */
export function storyToTrailer(t) {
  for (const { p, start } of LAID) {
    if (Array.isArray(p) && t >= p[0] && t < p[1]) return start + (t - p[0]);
  }
  return t >= STORY_END ? LAID.find((l) => Array.isArray(l.p) && l.p[1] === STORY_END).end : t;
}

/** Start and end, in trailer time, of the extra scene with this name. */
export function sceneSpan(name) {
  const l = LAID.find((x) => !Array.isArray(x.p) && x.p.scene === name);
  return [l.start, l.end];
}
