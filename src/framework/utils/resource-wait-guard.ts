import { setImmediate } from "node:timers";
import type { BrowserContext, Request } from "@playwright/test";

/**
 * Resource types that never "finish" by design, so waiting for them would
 * only ever burn the whole timeout: server-sent events stay open for the
 * life of the page. WebSocket handshakes do not surface as `request`
 * events in Playwright (they have their own `websocket` event), so they
 * are naturally outside this guard. Everything else counts as a resource:
 * document, script, stylesheet, image, media, font, xhr, fetch, manifest,
 * texttrack and other — the rule is "any resource containing the baseURL",
 * with no type allowlist to keep in sync.
 */
const NEVER_FINISHING_RESOURCE_TYPES = new Set(["eventsource", "websocket"]);

/**
 * Waits, before a guarded action, for the page resources to finish loading
 * so the action is not fired at a screen that only looks ready.
 *
 * Matching follows the pattern from the QA's production framework: the
 * project's `baseURL` is the parameter, and any resource whose URL
 * contains that baseURL is awaited before the action is released.
 * Third-party resources (analytics, CDNs, fonts hosted elsewhere) are not
 * awaited: they do not decide whether this screen is ready, and waiting
 * for someone else's server is how a suite inherits their downtime.
 *
 * Everything runs on the Node side from context request events — no
 * `page.evaluate`, no `waitForLoadState` — so nothing internal leaks into
 * the Playwright log/trace: the log shows only the test's own actions.
 */
export class ResourceWaitGuard {
  private readonly pending = new Map<Request, { done: Promise<void>; finish: () => void }>();
  private readonly baseUrl: string | undefined;
  private lastActivityAt = 0;

  constructor(
    private readonly context: BrowserContext,
    baseURL: string | undefined,
  ) {
    // Normalize a trailing slash so "http://localhost:3000/" and
    // "http://localhost:3000" match the same resources. Without a
    // baseURL there is nothing to match and the wait is a no-op; the
    // locator's own actionability wait still applies.
    this.baseUrl = baseURL?.replace(/\/+$/, "") || undefined;
    context.on("request", this.onRequest);
    context.on("requestfinished", this.onComplete);
    context.on("requestfailed", this.onComplete);
  }

  private readonly onRequest = (request: Request) => {
    if (!this.baseUrl) return;
    if (NEVER_FINISHING_RESOURCE_TYPES.has(request.resourceType())) return;
    if (!request.url().includes(this.baseUrl)) return;
    let finish!: () => void;
    const done = new Promise<void>((resolve) => { finish = resolve; });
    this.pending.set(request, { done, finish });
    this.lastActivityAt = Date.now();
  };

  private readonly onComplete = (request: Request) => {
    if (!this.pending.has(request)) return;
    this.pending.get(request)?.finish();
    this.pending.delete(request);
    this.lastActivityAt = Date.now();
  };

  /**
   * Wait until no baseURL resource is pending, including ones dispatched
   * a tick later within the grace window after the last resource activity
   * (a script that loads another script, a stylesheet that pulls a font).
   * An already-idle screen does not pay a fresh grace window per action.
   * Bounded by timeoutMs and
   * silent on timeout, like the post-action API wait: a resource that
   * never finishes (long polling, a stuck analytics call on the same
   * origin) must not hang the action — after the cap, the locator's
   * actionability wait decides. Also returns early on failureSignal so
   * a recorded backend/UI error fails fast instead of after the wait.
   */
  async waitForResources(
    timeoutMs: number,
    failureSignal: Promise<void>,
    graceMs = 50,
  ): Promise<void> {
    if (!this.baseUrl) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const now = Date.now();
      const remaining = deadline - now;
      if (remaining <= 0) return;
      const pending = [...this.pending.values()];
      if (pending.length === 0) {
        if (now - this.lastActivityAt >= graceMs) return;
        await new Promise<void>((resolve) => setTimeout(resolve, Math.min(10, remaining)));
        continue;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const outcome = await Promise.race([
        Promise.all(pending.map(({ done }) => done)).then(() => "complete" as const),
        failureSignal.then(() => "failure" as const),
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
