import type { Locator } from "@playwright/test";
import {
  RESOURCE_WAIT_TIMEOUT_MS,
  RESPONSE_WAIT_TIMEOUT_MS,
} from "./network-config";
import type { ResourceWaitGuard } from "./resource-wait-guard";
import type { ResponseWaitGuard } from "./response-wait-guard";

export type GuardedActions = {
  click: (locator: Locator, options?: Parameters<Locator["click"]>[0]) => Promise<void>;
  check: (locator: Locator, options?: Parameters<Locator["check"]>[0]) => Promise<void>;
  setChecked: (
    locator: Locator,
    checked: boolean,
    options?: Parameters<Locator["setChecked"]>[1],
  ) => Promise<void>;
  fill: (
    locator: Locator,
    value: string,
    options?: Parameters<Locator["fill"]>[1],
  ) => Promise<void>;
  press: (
    locator: Locator,
    key: string,
    options?: Parameters<Locator["press"]>[1],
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
    act: () => Promise<void>,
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
    await act();
    await deps.responseWait.waitSince(
      marker,
      RESPONSE_WAIT_TIMEOUT_MS,
      deps.failureSignal,
    );
    await deps.checkErrors(`after ${name} on ${description}`);
  }

  async function guardedClick(
    locator: Locator,
    options?: Parameters<Locator["click"]>[0],
  ): Promise<void> {
    await runGuarded("click", locator, () => locator.click(options));
  }

  async function guardedCheck(
    locator: Locator,
    options?: Parameters<Locator["check"]>[0],
  ): Promise<void> {
    await runGuarded("check", locator, () => locator.check(options));
  }

  async function guardedSetChecked(
    locator: Locator,
    checked: boolean,
    options?: Parameters<Locator["setChecked"]>[1],
  ): Promise<void> {
    await runGuarded("setChecked", locator, () =>
      locator.setChecked(checked, options),
    );
  }

  async function guardedFill(
    locator: Locator,
    value: string,
    options?: Parameters<Locator["fill"]>[1],
  ): Promise<void> {
    await runGuarded("fill", locator, () => locator.fill(value, options));
  }

  async function guardedPress(
    locator: Locator,
    key: string,
    options?: Parameters<Locator["press"]>[1],
  ): Promise<void> {
    await runGuarded("press", locator, () => locator.press(key, options));
  }

  return {
    click: guardedClick,
    check: guardedCheck,
    setChecked: guardedSetChecked,
    fill: guardedFill,
    press: guardedPress,
  };
}
