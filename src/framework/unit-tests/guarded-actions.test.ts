import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { BrowserContext, Locator, Page, Request } from "@playwright/test";
import { createGuardedActions } from "../utils/guarded-actions";
import { ResourceWaitGuard } from "../utils/resource-wait-guard";
import { ResponseWaitGuard } from "../utils/response-wait-guard";
import { UiErrorGuard } from "../utils/ui-error-guard";

/**
 * Versioned unit tests for the guarded-action hardening (cancellation via
 * AbortSignal, opt-in waitForRequest, idle grace, failureSignal races).
 * They replace the disposable probes used while developing the hardening:
 * a probe proves once, a unit test proves on every run. No browser and no
 * network: the context, requests, locator and page are fakes.
 */

const BASE_URL = "http://localhost:3000";

function fakeContext(): BrowserContext & EventEmitter {
  return new EventEmitter() as BrowserContext & EventEmitter;
}

function fakeRequest(url: string, resourceType = "fetch"): Request {
  return {
    url: () => url,
    resourceType: () => resourceType,
    failure: () => null,
    method: () => "GET",
    postData: () => null,
  } as unknown as Request;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => { resolve = res; });
  return { promise, resolve };
}

function makeActions(overrides: {
  failureSignal?: Promise<void>;
  checkErrors?: (context: string) => Promise<void>;
  context?: BrowserContext & EventEmitter;
} = {}) {
  const context = overrides.context ?? fakeContext();
  const resourceWait = new ResourceWaitGuard(context, BASE_URL);
  const responseWait = new ResponseWaitGuard(context, [], false);
  const actions = createGuardedActions({
    resourceWait,
    responseWait,
    failureSignal: overrides.failureSignal ?? new Promise<void>(() => {}),
    checkErrors: overrides.checkErrors ?? (async () => {}),
  });
  return { actions, context, resourceWait, responseWait };
}

function fakeLocator(click: (options?: { signal?: AbortSignal }) => Promise<void>): Locator {
  return {
    click,
    toString: () => "locator('#target')",
  } as unknown as Locator;
}

/** A click that only settles when its signal aborts, like Playwright's. */
function hangingClick(seen: { signal?: AbortSignal }) {
  return (options?: { signal?: AbortSignal }) => new Promise<void>((_resolve, reject) => {
    seen.signal = options?.signal;
    options?.signal?.addEventListener("abort", () => reject(options.signal?.reason), { once: true });
  });
}

test("backend/UI failure mid-action cancels the action and fails with guard context", async () => {
  const failure = deferred();
  const seen: { signal?: AbortSignal } = {};
  const { actions } = makeActions({
    failureSignal: failure.promise,
    checkErrors: async (context) => {
      if (context.startsWith("during")) throw new Error(`[guard] ${context}`);
    },
  });

  const running = actions.click(fakeLocator(hangingClick(seen)));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(seen.signal?.aborted, false);
  failure.resolve();

  await assert.rejects(running, /\[guard\] during click/);
  assert.equal(seen.signal?.aborted, true);
});

test("caller cancellation is preserved and not masked as a guard failure", async () => {
  const caller = new AbortController();
  const seen: { signal?: AbortSignal } = {};
  const { actions } = makeActions();

  const running = actions.click(fakeLocator(hangingClick(seen)), { signal: caller.signal });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const reason = new Error("caller gave up");
  caller.abort(reason);

  await assert.rejects(running, (error: unknown) => error === reason);
  assert.equal(seen.signal?.aborted, true);
});

test("waitForRequest is armed before the action and waits for the matching request to finish", async () => {
  const context = fakeContext();
  const { actions } = makeActions({ context });
  const request = fakeRequest(`${BASE_URL}/api/search?q=debounced`);
  let finished = false;

  const running = actions.fill(
    {
      fill: async () => {
        // Fired synchronously by the action: only an already-armed
        // listener can see this request.
        context.emit("request", request);
        setTimeout(() => { finished = true; context.emit("requestfinished", request); }, 60);
      },
      toString: () => "locator('#search')",
    } as unknown as Locator,
    "shoes",
    { waitForRequest: { predicate: (req) => req.url().includes("/api/search"), timeout: 2_000 } },
  );

  await running;
  assert.equal(finished, true);
});

test("waitForRequest ignores non-matching requests and fails loudly on timeout", async () => {
  const context = fakeContext();
  const { actions } = makeActions({ context });

  await assert.rejects(
    actions.click(
      fakeLocator(async () => {
        const other = fakeRequest(`${BASE_URL}/api/other`);
        context.emit("request", other);
        context.emit("requestfinished", other);
      }),
      { waitForRequest: { predicate: (req) => req.url().includes("/api/expected"), timeout: 80 } },
    ),
    /Expected request did not complete within 80ms/,
  );
});

test("waitForRequest rejects when the matched request fails", async () => {
  const context = fakeContext();
  const { actions } = makeActions({ context });
  const request = fakeRequest(`${BASE_URL}/api/search`);

  await assert.rejects(
    actions.click(
      fakeLocator(async () => {
        context.emit("request", request);
        setTimeout(() => context.emit("requestfailed", request), 10);
      }),
      { waitForRequest: { predicate: () => true, timeout: 2_000 } },
    ),
    /Expected request failed/,
  );
});

test("idle screen does not pay a fresh grace window per action", async () => {
  const context = fakeContext();
  const guard = new ResourceWaitGuard(context, BASE_URL);
  const never = new Promise<void>(() => {});

  const resource = fakeRequest(`${BASE_URL}/app.js`, "script");
  context.emit("request", resource);
  context.emit("requestfinished", resource);

  // Let the grace window since the last activity elapse.
  await new Promise((resolve) => setTimeout(resolve, 70));

  const started = Date.now();
  await guard.waitForResources(5_000, never);
  await guard.waitForResources(5_000, never);
  assert.ok(Date.now() - started < 40, "idle waits should return immediately");
  guard.dispose();
});

test("resource wait returns early when the failure signal fires", async () => {
  const context = fakeContext();
  const guard = new ResourceWaitGuard(context, BASE_URL);
  const failure = deferred();

  context.emit("request", fakeRequest(`${BASE_URL}/slow.js`, "script"));
  const started = Date.now();
  const waiting = guard.waitForResources(5_000, failure.promise);
  setTimeout(() => failure.resolve(), 30);
  await waiting;
  assert.ok(Date.now() - started < 1_000, "failure must cut the resource wait short");
  guard.dispose();
});

test("third-party and never-finishing resources are not awaited", async () => {
  const context = fakeContext();
  const guard = new ResourceWaitGuard(context, BASE_URL);
  const never = new Promise<void>(() => {});

  context.emit("request", fakeRequest("https://analytics.example.com/collect"));
  context.emit("request", fakeRequest(`${BASE_URL}/events`, "eventsource"));

  const started = Date.now();
  await guard.waitForResources(5_000, never, 10);
  assert.ok(Date.now() - started < 500);
  guard.dispose();
});

test("UiErrorGuard failureSignal fires on a reported alert, not on an allowed message", async () => {
  let binding: ((source: unknown, text: unknown) => void) | undefined;
  const page = {
    exposeBinding: async (_name: string, fn: typeof binding) => { binding = fn; },
    addInitScript: async () => {},
    url: () => "about:blank",
  } as unknown as Page;
  const guard = new UiErrorGuard(page, [".alert"], ["known banner"]);
  await guard.start();
  assert.ok(binding);

  binding({}, "known banner");
  const allowedOutcome = await Promise.race([
    guard.failureSignal.then(() => "fired"),
    new Promise((resolve) => setTimeout(() => resolve("quiet"), 40)),
  ]);
  assert.equal(allowedOutcome, "quiet");

  binding({}, "Something broke");
  await guard.failureSignal;
  assert.match(guard.takeFailures().join("\n"), /Something broke/);

  // After taking failures the signal resets for the next action.
  const resetOutcome = await Promise.race([
    guard.failureSignal.then(() => "fired"),
    new Promise((resolve) => setTimeout(() => resolve("quiet"), 40)),
  ]);
  assert.equal(resetOutcome, "quiet");
});
