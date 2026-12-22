import type { Locator, Page } from "@playwright/test";
import { RESPONSE_WAIT_TIMEOUT_MS } from "./network-config";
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
  page: Page;
  responseWait: ResponseWaitGuard;
  failureSignal: Promise<void>;
  /** Throws with the given context when a guard recorded failures. */
  checkErrors: (context: string) => Promise<void>;
};

const DOM_QUIET_MS = 50;
const DOM_WAIT_CAP_MS = 500;

/**
 * Light pre-action wait: let DOM resources settle so a screen that only
 * looks ready is not acted on before its elements/handlers exist. Bounded
 * and quiet-based; this is not networkidle in disguise.
 */
async function waitForDomQuiet(page: Page): Promise<void> {
  if (page.isClosed()) return;
  await page.waitForLoadState("domcontentloaded").catch(() => undefined);
  await page
    .evaluate(
      ({ quietMs, capMs }) =>
        new Promise<void>((resolve) => {
          let quietTimer: ReturnType<typeof setTimeout> | undefined;
          const capTimer = setTimeout(finish, capMs);
          const observer = new MutationObserver(schedule);
          function finish() {
            observer.disconnect();
            clearTimeout(capTimer);
            if (quietTimer) clearTimeout(quietTimer);
            resolve();
          }
          function schedule() {
            if (quietTimer) clearTimeout(quietTimer);
            quietTimer = setTimeout(finish, quietMs);
          }
          observer.observe(document, {
            subtree: true,
            childList: true,
            attributes: true,
            characterData: true,
          });
          schedule();
        }),
      { quietMs: DOM_QUIET_MS, capMs: DOM_WAIT_CAP_MS },
    )
    .catch(() => undefined); // Navigation in flight: the action's own actionability wait decides.
}

/**
 * Explicit, named guarded actions (actions wait, expectations assert):
 * error check, light DOM wait, the direct locator action (original stack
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
    await waitForDomQuiet(deps.page);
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
