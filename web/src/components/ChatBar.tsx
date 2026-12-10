// The chat bar under the workflow (A6). The Chair isn't wired up yet, so it is
// shown but switched off; it never creates tasks on its own.
export function ChatBar() {
  return (
    <form className="chatbar" onSubmit={(e) => e.preventDefault()} aria-describedby="chatbar-help">
      <label htmlFor="chatbar-input" className="visually-hidden">
        Message to the Chair
      </label>
      <div className="chatbar__row">
        <input id="chatbar-input" className="input" type="text" placeholder="Ask the Chair, or @claude @agy …" disabled />
        <button type="submit" className="btn" disabled>
          Send
        </button>
      </div>
      <p id="chatbar-help" className="chatbar__help">
        The Chair can’t take messages yet. Make tasks with New task for now.
      </p>
    </form>
  );
}
