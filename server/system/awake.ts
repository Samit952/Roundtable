// Time limits that count only the time the computer is awake (A13). A plain timer is
// overdue the moment the lid opens again, and would end a program that only stood still.

/** How often the clock is looked at. */
const TICK_MS = 5_000;
/** A tick this much late means the computer slept (like wake.ts). */
const GAP_MS = 30_000;

export type AwakeTimeout = {
  clear: () => void;
  /** Did the computer sleep since the start? */
  slept: () => boolean;
};

/** Calls `onEnd` once `ms` of awake time have passed. */
export function awakeTimeout(ms: number, onEnd: () => void): AwakeTimeout {
  let left = ms;
  let last = Date.now();
  let slept = false;
  let timer: NodeJS.Timeout;
  const next = () => {
    const wait = Math.max(0, Math.min(left, TICK_MS));
    timer = setTimeout(() => {
      const passed = Math.max(wait, Date.now() - last);
      last = Date.now();
      const asleep = passed - wait > GAP_MS;
      if (asleep) slept = true;
      left -= asleep ? wait : passed;
      if (left > 0) next();
      else onEnd();
    }, wait);
  };
  next();
  return { clear: () => clearTimeout(timer), slept: () => slept || Date.now() - last > TICK_MS + GAP_MS };
}
