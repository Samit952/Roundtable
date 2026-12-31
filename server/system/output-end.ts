/** The end of a program's output, where the errors are. The rest is only counted, so a chatty program can't fill the memory. */
export class OutputEnd {
  text = "";
  /** How many characters were dropped before `text`. */
  dropped = 0;

  constructor(private readonly keep: number) {}

  add(chunk: string): void {
    this.text += chunk;
    if (this.text.length <= this.keep * 2) return;
    const over = this.text.length - this.keep;
    this.dropped += over;
    this.text = this.text.slice(over);
  }
}
