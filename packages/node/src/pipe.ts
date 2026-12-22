/** A callback's output as something to loop over. */
export class Pipe<T> implements AsyncIterable<T> {
  private items: T[] = [];
  private wake: (() => void) | null = null;
  private over = false;
  private error: unknown = null;
  push(x: T) {
    this.items.push(x);
    this.wake?.();
  }
  end(error?: unknown) {
    this.over = true;
    this.error = error ?? null;
    this.wake?.();
  }
  async *[Symbol.asyncIterator]() {
    for (;;) {
      while (this.items.length) yield this.items.shift()!;
      if (this.over) {
        if (this.error) throw this.error;
        return;
      }
      await new Promise<void>((r) => (this.wake = r));
      this.wake = null;
    }
  }
}

/** First come, first served, `room` at a time. */
export class Line {
  constructor(private readonly room = 1) {}
  private busy = 0;
  private queue: (() => void)[] = [];
  /** How many are in front of someone who joins now. */
  get ahead() {
    return this.busy < this.room ? 0 : this.queue.length + 1;
  }
  async run<T>(job: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (this.busy >= this.room) {
      await new Promise<void>((go, no) => {
        const turn = () => {
          signal?.removeEventListener("abort", quit);
          go();
        };
        const quit = () => {
          this.queue = this.queue.filter((q) => q !== turn);
          no(new Error("stopped while waiting"));
        };
        if (signal?.aborted) return quit();
        signal?.addEventListener("abort", quit, { once: true });
        this.queue.push(turn);
      });
    } else this.busy++;
    try {
      return await job();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.busy--;
    }
  }
}
