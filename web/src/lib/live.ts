// The line to the server that carries live updates. Each event only tells the page
// what to refetch, so a missed one can never leave stale data behind.

export type LiveStatus = "connecting" | "live" | "reconnecting" | "signed-out";

export type Line = Pick<EventSource, "readyState" | "addEventListener" | "close">;

export type LiveOptions = {
  open: () => Line;
  /** How the server answers a plain request: a line can't say why it was refused. */
  ask: () => Promise<"ok" | "signed-out" | "gone">;
  /** Fetch everything again: events sent while there was no line are lost. */
  refetchAll: () => void;
  onChange: (data: string) => void;
  onStatus: (status: LiveStatus) => void;
  /** Can you see this tab? A hidden one doesn't look by itself. */
  visible: () => boolean;
};

const CLOSED = 2;
/** How often a page without a line looks by itself, and how soon a refused line is tried again. */
export const LOOK_MS = 5000;

export function keepLive(o: LiveOptions): { wake: () => void; stop: () => void } {
  let line: Line | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let resting = false;
  let stopped = false;

  const later = (what: () => void) => {
    if (timer) clearTimeout(timer);
    timer = stopped ? null : setTimeout(what, LOOK_MS);
  };

  const connect = () => {
    resting = false;
    if (timer) clearTimeout(timer);
    line?.close();
    const mine = (line = o.open());
    mine.addEventListener("ready", () => {
      if (line !== mine) return;
      o.onStatus("live");
      o.refetchAll();
    });
    mine.addEventListener("change", (e) => {
      if (line === mine) o.onChange((e as MessageEvent<string>).data);
    });
    // The server needs the connection for the buttons of all your tabs.
    mine.addEventListener("rest", () => {
      if (line !== mine) return;
      mine.close();
      line = null;
      resting = true;
      later(look);
    });
    mine.addEventListener("error", () => {
      if (line !== mine) return;
      o.onStatus("reconnecting");
      // Mostly the browser tries again by itself. After a refusal it doesn't.
      if (mine.readyState !== CLOSED) return;
      line = null;
      void o.ask().then((answer) => {
        if (stopped || line) return;
        if (answer === "signed-out") o.onStatus("signed-out");
        later(connect); // the new link, opened in another tab, lets this one in again too
      });
    });
  };

  /** Without a line: ask now and then, and only while someone is looking. */
  const look = () => {
    if (!o.visible()) return later(look);
    void o.ask().then((answer) => {
      if (stopped || !resting) return;
      o.onStatus(answer === "ok" ? "live" : answer === "signed-out" ? "signed-out" : "reconnecting");
      if (answer === "ok") o.refetchAll();
      later(look);
    });
  };

  o.onStatus("connecting");
  connect();
  return {
    /** You came back to this tab: it gets a line again. */
    wake: () => {
      if (resting && !stopped) connect();
    },
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      line?.close();
      line = null;
    },
  };
}
