// Shown in place of the page when a part of it can't be drawn. Without it React
// removes everything, and the page is blank until you reload.
import { Component, type ContextType, type ReactNode } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { navigate } from "../router.ts";
import { Button } from "./ui.tsx";

type State = { error: Error | null };

export class ErrorScreen extends Component<{ children: ReactNode }, State> {
  static override contextType = QueryClientContext;
  declare context: ContextType<typeof QueryClientContext>;
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  // Another address (Back, too) is another try. What you typed and didn't send is still there.
  // The answers it was drawn from go: the same ones would end here again.
  private readonly again = () => {
    if (!this.state.error) return;
    this.context?.removeQueries();
    this.setState({ error: null });
  };

  override componentDidMount(): void {
    window.addEventListener("popstate", this.again);
  }

  override componentWillUnmount(): void {
    window.removeEventListener("popstate", this.again);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <main className="mx-auto max-w-xl p-6">
        <div className="rounded-md border border-[color-mix(in_oklab,var(--danger)_35%,transparent)] bg-danger-soft p-4" role="alert">
          <h1 className="text-base font-semibold text-ink">This part of the page couldn't be drawn</h1>
          <p className="mt-1 text-sm text-ink-2">Your tasks and the AIs aren't affected.</p>
          <p className="mt-2 font-mono text-xs break-words text-ink-3">{error.message}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="primary" onClick={this.again}>
              Try again
            </Button>
            {/* The address without its task or plan: the same table's overview. */}
            <Button onClick={() => navigate(window.location.pathname)}>Back to the table</Button>
            <Button variant="ghost" onClick={() => navigate("/")}>
              Welcome page
            </Button>
          </div>
        </div>
      </main>
    );
  }
}
