import { setImmediate } from "node:timers";
import type { BrowserContext, Request } from "@playwright/test";
import { isMonitoredRequest } from "./network-requests";

export class ResponseWaitGuard {
  private readonly pending = new Map<Request, { done: Promise<void>; finish: () => void; seq: number }>();
  private seq = 0;

  constructor(
    private readonly context: BrowserContext,
    private readonly endpoints: readonly URL[],
    private readonly monitorGraphql: boolean,
  ) {
    context.on("request", this.onRequest);
    context.on("requestfinished", this.onComplete);
    context.on("requestfailed", this.onComplete);
  }

  private readonly onRequest = (request: Request) => {
    if (!isMonitoredRequest(request, this.endpoints, this.monitorGraphql)) return;
    let finish!: () => void;
    const done = new Promise<void>((resolve) => { finish = resolve; });
    this.pending.set(request, { done, finish, seq: ++this.seq });
  };

  private readonly onComplete = (request: Request) => {
    this.pending.get(request)?.finish();
    this.pending.delete(request);
  };

  /** Marker for waitSince: only requests started after it are awaited. */
  mark(): number {
    return this.seq;
  }

  async wait(timeoutMs: number, failureSignal: Promise<void>): Promise<void> {
    return this.waitSince(0, timeoutMs, failureSignal, 0);
  }

  /**
   * Wait for monitored requests started after `marker` (e.g. triggered by
   * a click), including ones dispatched a tick later within the grace
   * window. Bounded by timeoutMs; silent on timeout, like wait().
   */
  async waitSince(
    marker: number,
    timeoutMs: number,
    failureSignal: Promise<void>,
    graceMs = 50,
  ): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve));
    const started = Date.now();
    const deadline = started + timeoutMs;
    for (;;) {
      const pending = [...this.pending.values()].filter(({ seq }) => seq > marker);
      if (pending.length === 0) {
        if (Date.now() - started >= graceMs) return;
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
        continue;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const outcome = await Promise.race([
        Promise.all(pending.map(({ done }) => done)).then(() => "complete"),
        failureSignal.then(() => "failure"),
        new Promise<"timeout">((resolve) => {
          timer = setTimeout(() => resolve("timeout"), remaining);
        }),
      ]);
      if (timer) clearTimeout(timer);
      if (outcome !== "complete") return;
    }
  }

  dispose(): void {
    this.context.off("request", this.onRequest);
    this.context.off("requestfinished", this.onComplete);
    this.context.off("requestfailed", this.onComplete);
    for (const request of this.pending.keys()) this.onComplete(request);
  }
}
