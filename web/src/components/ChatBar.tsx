// The chat bar under the workflow (A6). Until the Chair is built (Step 5) it makes
// one-line tasks: Enter adds what you typed, and "@claude …" or "@agy …" picks the
// seat and starts it at once.
import { useState, type FormEvent } from "react";
import { SEAT_INFO, type CreateTaskResponse, type TableInfo } from "../../../shared/types.ts";
import { parseChat, quickDraft } from "../quickTask.ts";
import { useCreateTask } from "../taskMutations.ts";

export function ChatBar({ table }: { table: TableInfo | undefined }) {
  if (!table) {
    return (
      <form className="chatbar" aria-busy="true" onSubmit={(e) => e.preventDefault()}>
        <div className="chatbar__row">
          <input className="input" type="text" aria-label="What do you want done?" disabled />
          <button type="submit" className="btn" disabled>
            Add
          </button>
        </div>
      </form>
    );
  }
  return <ChatBarReady table={table} />;
}

function ChatBarReady({ table }: { table: TableInfo }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const create = useCreateTask(table);

  function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = parseChat(text);
    if (!parsed.ok) {
      setProblem(parsed.error);
      setAdded(null);
      return;
    }
    // "@claude …" and "@agy …" go straight to work: no planning, no extra click.
    const startNow = parsed.seat !== null && SEAT_INFO[parsed.seat].mode === "automatic";
    const draft = { ...quickDraft(parsed.text, parsed.seat), start: startNow };
    const typed = text;
    setText(""); // the task shows in the list at once
    setProblem(null);
    create.mutate(draft, {
      onSuccess: (saved) => {
        const t = saved as CreateTaskResponse;
        if (t.startError) {
          setAdded(null);
          setProblem(`Added #${t.id}, but it couldn't start: ${t.startError}`);
        } else setAdded(startNow && t.seat ? `Added #${t.id}. ${SEAT_INFO[t.seat].name} is on it.` : `Added #${t.id}.`);
      },
      onError: (err) => {
        setText(typed); // give the words back
        setAdded(null);
        setProblem(err.message);
      },
    });
  }

  const help = problem ?? added ?? "Enter adds it as a task. Start with @claude or @agy to send it straight to that seat.";
  return (
    <form className="chatbar" onSubmit={submit} noValidate>
      <label htmlFor="chatbar-input" className="visually-hidden">
        What do you want done?
      </label>
      <div className="chatbar__row">
        <input
          id="chatbar-input"
          className="input"
          type="text"
          autoComplete="off"
          maxLength={20_000}
          placeholder="What do you want done? @claude or @agy picks the seat"
          value={text}
          aria-invalid={problem ? "true" : undefined}
          aria-describedby="chatbar-help"
          onChange={(e) => {
            setText(e.target.value);
            setProblem(null);
          }}
        />
        <button type="submit" className="btn btn--primary" disabled={create.isPending} aria-busy={create.isPending ? "true" : undefined}>
          Add
        </button>
      </div>
      <p id="chatbar-help" className={problem ? "chatbar__help inline-error" : "chatbar__help"} role={problem ? "alert" : "status"}>
        {help}
      </p>
    </form>
  );
}
