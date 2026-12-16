import type { Clock } from "../../src/core/ports";

export class FakeClock implements Clock {
  private at: number;
  constructor(start: string | Date) { this.at = new Date(start).getTime(); }
  now() { return new Date(this.at); }
  iso() { return this.now().toISOString(); }
  set(to: string | Date) { this.at = new Date(to).getTime(); }
  advance(minutes: number) { this.at += minutes * 60_000; }
}
