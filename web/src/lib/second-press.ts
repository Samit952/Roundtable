// The second press of a double click counts only on the control the first one was on.
// After the first, that control can be gone, with another one (the next note's Remove,
// a box of the map) in its place.

type Click = Pick<MouseEvent, "detail" | "target" | "preventDefault" | "stopImmediatePropagation">;
type Control = { id: string };
type Spot = { closest: (selector: string) => (Control & { control?: Control | null }) | null };

const CONTROLS = "a, button, input, label, select, summary, textarea";

/** The control a click is on: for a label, the box it belongs to. Null beside all of them. */
function controlOf(target: EventTarget | null): Control | null {
  const on = (target as Spot | null)?.closest?.(CONTROLS) ?? null;
  return on?.control ?? on;
}

/** Gets every click before the page does. An id says which control it is, also when React draws another one with the same element. */
export function secondPress(): (e: Click) => void {
  let first: { control: Control | null; id: string } = { control: null, id: "" };
  return (e) => {
    const on = controlOf(e.target);
    // 0 is the keyboard, 1 a press of its own.
    if (e.detail < 2) {
      first = { control: on, id: on?.id ?? "" };
      return;
    }
    if (on === null || (on.id === first.id && (on.id !== "" || on === first.control))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
}
