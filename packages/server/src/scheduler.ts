/**
 * Calls `tick` on a fixed period, aligned to wall-clock multiples of the period
 * (a 5-minute period fires at :00, :05, :10 ...), like a CGM transmitter.
 * A tick still running when the next is due is not overlapped: the late tick is
 * skipped and counted.
 */
export class Scheduler {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  skipped = 0;

  constructor(
    private readonly periodMs: number,
    private readonly tick: (now: Date) => Promise<void>,
    private readonly onError: (e: unknown) => void = (e) => console.error(e),
    private readonly now: () => number = Date.now,
  ) {
    if (!(periodMs > 0)) throw new Error('period must be positive');
  }

  start(): void {
    if (this.timer !== undefined) return;
    this.schedule();
  }

  stop(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(): void {
    const t = this.now();
    const wait = this.periodMs - (t % this.periodMs);
    this.timer = setTimeout(() => void this.fire(), wait);
  }

  private async fire(): Promise<void> {
    this.schedule();
    if (this.running) {
      this.skipped++;
      return;
    }
    this.running = true;
    try {
      await this.tick(new Date(this.now()));
    } catch (e) {
      this.onError(e);
    } finally {
      this.running = false;
    }
  }
}
