import { setImmediate } from "node:timers";
import type { BrowserContext, Request } from "@playwright/test";
import { isMonitoredRequest, safeRequestUrl } from "./network-requests";

/** Explicit completion contract for a request triggered by an action. */
export type ExpectedRequest = {
  predicate: (request: Request) => boolean;
  timeout?: number;
};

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

  /** Arm before the action; await the first matching new request's completion. */
  waitForRequest(
    expected: ExpectedRequest,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<void> {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error("[network] Expected request timeout must be a positive finite number");
    }
    return new Promise<void>((resolve, reject) => {
      let matched: Request | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        this.context.off("request", onRequest);
        this.context.off("requestfinished", onFinished);
        this.context.off("requestfailed", onFailed);
        this.context.off("close", onClose);
        signal.removeEventListener("abort", onAbort);
      };
      const fail = (error: unknown) => { cleanup(); reject(error); };
      const onRequest = (request: Request) => {
        try {
          if (!matched && expected.predicate(request)) matched = request;
        } catch (error) {
          fail(error);
        }
      };
      const onFinished = (request: Request) => {
        if (request !== matched) return;
        cleanup();
        resolve();
      };
      const onFailed = (request: Request) => {
        if (request !== matched) return;
        fail(new Error(`[network] Expected request failed: ${safeRequestUrl(request)} (${request.failure()?.errorText ?? "unknown error"})`));
      };
      const onClose = () => fail(new Error("[network] Browser context closed while waiting for the expected request"));
      const onAbort = () => fail(signal.reason);
      if (signal.aborted) {
        fail(signal.reason);
        return;
      }
      this.context.on("request", onRequest);
      this.context.on("requestfinished", onFinished);
      this.context.on("requestfailed", onFailed);
      this.context.on("close", onClose);
      signal.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => {
        fail(new Error(`[network] Expected request did not complete within ${timeoutMs}ms`));
      }, timeoutMs);
    });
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
