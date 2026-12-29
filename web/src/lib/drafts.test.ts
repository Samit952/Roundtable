import { describe, expect, it } from "vitest";
import { getDraft, sendDraft, setDraft } from "./drafts.ts";

/** A send that ends when the test says so. */
function held() {
  let done!: () => void, refuse!: (why: string) => void;
  const answer = new Promise<void>((resolve, reject) => {
    done = resolve;
    refuse = (why) => reject(new Error(why));
  });
  return { send: () => answer, done, refuse };
}

describe("text you haven't sent yet", () => {
  it("stays per box until you throw it away", () => {
    setDraft("feedback:1", "half a page");
    setDraft("feedback:2", "other words");
    expect(getDraft("feedback:1").value).toBe("half a page");
    setDraft("feedback:1", undefined);
    expect(getDraft("feedback:1").value).toBeUndefined();
    expect(getDraft("feedback:2").value).toBe("other words");
  });

  it("is forgotten once the server took it", async () => {
    setDraft("note:1", "use tabs");
    expect(await sendDraft("note:1", "use tabs", () => Promise.resolve())).toBe(true);
    expect(getDraft("note:1")).toEqual({ value: undefined, sending: false, error: null });
  });

  it("goes out once, however often you press Enter", async () => {
    const h = held();
    let sent = 0;
    const send = () => (sent++, h.send());
    const first = sendDraft("new:1", "a task", send);
    expect(await sendDraft("new:1", "a task", send)).toBe(false);
    h.done();
    expect(await first).toBe(true);
    expect(sent).toBe(1);
  });

  it("stays with the reason when the server refuses it, until you type again", async () => {
    setDraft("edit:1", { details: "long" });
    expect(await sendDraft("edit:1", {}, () => Promise.reject(new Error("The details are too long")))).toBe(false);
    expect(getDraft("edit:1")).toEqual({ value: { details: "long" }, sending: false, error: "The details are too long" });
    setDraft("edit:1", { details: "short" });
    expect(getDraft("edit:1").error).toBeNull();
  });

  it("keeps what you typed while it was on its way", async () => {
    const h = held();
    setDraft("feedback:3", "first");
    const sent = sendDraft("feedback:3", "first", h.send);
    setDraft("feedback:3", "first and more");
    h.done();
    await sent;
    expect(getDraft("feedback:3").value).toBe("first and more");
  });

  it("empties the chat box at once and gives refused words back above the new ones", async () => {
    const h = held();
    setDraft("chat:1", "first message");
    const sent = sendDraft("chat:1", "first message", h.send, { emptyFirst: true });
    expect(getDraft("chat:1").value).toBeUndefined();
    setDraft("chat:1", "second message");
    h.refuse("The Chair is busy");
    await sent;
    expect(getDraft("chat:1")).toEqual({ value: "first message\nsecond message", sending: false, error: "The Chair is busy" });
  });
});
