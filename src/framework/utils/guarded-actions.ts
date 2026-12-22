import type { Locator } from "@playwright/test";
import {
  RESOURCE_WAIT_TIMEOUT_MS,
  RESPONSE_WAIT_TIMEOUT_MS,
} from "./network-config";
import type { ResourceWaitGuard } from "./resource-wait-guard";
import type { ExpectedRequest, ResponseWaitGuard } from "./response-wait-guard";

/** Playwright options plus an opt-in wait for a newly triggered request. */
export type GuardedActionOptions<Options> = NonNullable<Options> & {
  waitForRequest?: ExpectedRequest;
};

export type GuardedActions = {
  click: (locator: Locator, options?: GuardedActionOptions<Parameters<Locator["click"]>[0]>) => Promise<void>;
  check: (locator: Locator, options?: GuardedActionOptions<Parameters<Locator["check"]>[0]>) => Promise<void>;
  setChecked: (
    locator: Locator,
    checked: boolean,
    options?: GuardedActionOptions<Parameters<Locator["setChecked"]>[1]>,
  ) => Promise<void>;
  fill: (
    locator: Locator,
    value: string,
    options?: GuardedActionOptions<Parameters<Locator["fill"]>[1]>,
  ) => Promise<void>;
  press: (
    locator: Locator,
    key: string,
    options?: GuardedActionOptions<Parameters<Locator["press"]>[1]>,
  ) => Promise<void>;
};

type GuardedActionsDeps = {
  resourceWait: ResourceWaitGuard;
  responseWait: ResponseWaitGuard;
  failureSignal: Promise<void>;
  /** Throws with the given context when a guard recorded failures. */
  checkErrors: (context: string) => Promise<void>;
};

/**
 * Pre-action resource wait: before acting, wait for the pending resources
 * whose URL contains the project's baseURL to finish loading, so a screen
 * that only looks ready is not acted on before its resources arrive. This
 * is a custom Node-side wait over context request events (see
 * ResourceWaitGuard): no `page.evaluate` and no `waitForLoadState`, so
 * nothing internal leaks into the Playwright log/trace — the log shows
 * only the test's own actions. Bounded and silent on timeout; after the
 * cap, the locator's own actionability wait (visible, stable, receives
 * events, enabled/editable) decides whether this element can be acted on.
 */

/**
 * Explicit, named guarded actions (actions wait, expectations assert):
 * error check, baseURL resource wait, the direct locator action (original stack
 * preserved), then wait for the monitored APIs the action triggered, then
 * fail fast on recorded backend/UI errors with the action as context.
 * One cycle for every action that can trigger network work, so click,
 * check, setChecked, fill (autocomplete) and press (Enter to submit)
 * cannot drift apart.
 */
export function createGuardedActions(deps: GuardedActionsDeps): GuardedActions {
  async function runGuarded(
    name: string,
    locator: Locator,
    act: (signal: AbortSignal) => Promise<void>,
    callerSignal?: AbortSignal,
    expectedRequest?: ExpectedRequest,
  ): Promise<void> {
    const description = String(locator);
    await deps.checkErrors(`before ${name} on ${description}`);
    await deps.resourceWait.waitForResources(
      RESOURCE_WAIT_TIMEOUT_MS,
      deps.failureSignal,
    );
    // An error recorded while resources loaded fails here, before the
    // action, not after it.
    await deps.checkErrors(`before ${name} on ${description}`);
    const marker = deps.responseWait.mark();
    const controller = new AbortController();
    const signal = callerSignal
      ? AbortSignal.any([controller.signal, callerSignal])
      : controller.signal;
    const failureSignal = deps.failureSignal;
    let finished = false;
    void failureSignal.then(() => {
      if (!finished) controller.abort(new Error(`[guard] failure during ${name} on ${description}`));
    });
    let action: Promise<void> | undefined;
    let request: Promise<void> | undefined;
    try {
      if (expectedRequest) {
        request = deps.responseWait.waitForRequest(
          expectedRequest,
          expectedRequest.timeout ?? RESPONSE_WAIT_TIMEOUT_MS,
          signal,
        );
      }
      action = Promise.resolve().then(() => act(signal));
      await Promise.all([action, request]);
      signal.throwIfAborted();
      await deps.responseWait.waitSince(
        marker,
        RESPONSE_WAIT_TIMEOUT_MS,
        failureSignal,
      );
      signal.throwIfAborted();
      await deps.checkErrors(`after ${name} on ${description}`);
    } catch (error) {
      controller.abort(error);
      await Promise.allSettled([action, request]);
      await deps.checkErrors(`during ${name} on ${description}`);
      throw error;
    } finally {
      finished = true;
      controller.abort();
    }
  }

  async function guardedClick(
    locator: Locator,
    options?: GuardedActionOptions<Parameters<Locator["click"]>[0]>,
  ): Promise<void> {
    const { waitForRequest, ...actionOptions } = options ?? {};
    await runGuarded("click", locator, (signal) =>
      locator.click({ ...actionOptions, signal }), actionOptions.signal, waitForRequest);
  }

  async function guardedCheck(
    locator: Locator,
    options?: GuardedActionOptions<Parameters<Locator["check"]>[0]>,
  ): Promise<void> {
    const { waitForRequest, ...actionOptions } = options ?? {};
    await runGuarded("check", locator, (signal) =>
      locator.check({ ...actionOptions, signal }), actionOptions.signal, waitForRequest);
  }

  async function guardedSetChecked(
    locator: Locator,
    checked: boolean,
    options?: GuardedActionOptions<Parameters<Locator["setChecked"]>[1]>,
  ): Promise<void> {
    const { waitForRequest, ...actionOptions } = options ?? {};
    await runGuarded("setChecked", locator, (signal) =>
      locator.setChecked(checked, { ...actionOptions, signal }), actionOptions.signal, waitForRequest);
  }

  async function guardedFill(
    locator: Locator,
    value: string,
    options?: GuardedActionOptions<Parameters<Locator["fill"]>[1]>,
  ): Promise<void> {
    const { waitForRequest, ...actionOptions } = options ?? {};
    await runGuarded("fill", locator, (signal) =>
      locator.fill(value, { ...actionOptions, signal }), actionOptions.signal, waitForRequest);
  }

  async function guardedPress(
    locator: Locator,
    key: string,
    options?: GuardedActionOptions<Parameters<Locator["press"]>[1]>,
  ): Promise<void> {
    const { waitForRequest, ...actionOptions } = options ?? {};
    await runGuarded("press", locator, (signal) =>
      locator.press(key, { ...actionOptions, signal }), actionOptions.signal, waitForRequest);
  }

  return {
    click: guardedClick,
    check: guardedCheck,
    setChecked: guardedSetChecked,
    fill: guardedFill,
    press: guardedPress,
  };
}
