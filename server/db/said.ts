// What was said last about something on a task, so a line or a phone alert comes once.
// Saved, because the same news isn't new after a restart.
import type { Database } from "better-sqlite3";

export class LastSaid {
  constructor(
    private readonly db: Database,
    private readonly about: string,
  ) {}

  get(taskId: number): string | undefined {
    return (this.db.prepare("SELECT text FROM task_said WHERE task_id = ? AND about = ?").get(taskId, this.about) as { text: string } | undefined)?.text;
  }

  set(taskId: number, text: string): void {
    // The task can be deleted while GitHub or git answers.
    this.db.prepare("INSERT OR REPLACE INTO task_said (task_id, about, text) SELECT id, ?, ? FROM tasks WHERE id = ?").run(this.about, text, taskId);
  }

  delete(taskId: number): void {
    this.db.prepare("DELETE FROM task_said WHERE task_id = ? AND about = ?").run(taskId, this.about);
  }

  /** Notes this as said. False when it was the last thing said already. */
  first(taskId: number, text: string): boolean {
    if (this.get(taskId) === text) return false;
    this.set(taskId, text);
    return true;
  }
}
