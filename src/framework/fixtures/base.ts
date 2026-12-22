import { expect, mergeTests, type Page } from "@playwright/test";
import { test as networkTest } from "./network";
import { test as uiTest } from "./ui";
import type { NetworkGuardOptions } from "../utils/network-config";
import type { UiGuardOptions } from "../utils/ui-errors-config";
import { createGuardedActions, type GuardedActions } from "../utils/guarded-actions";

export { expect };
export type { GuardedActions };
export type GuardOptions = NetworkGuardOptions & UiGuardOptions;

type GuardRuntime = {
  checkErrors: (context: string) => Promise<void>;
  actions: GuardedActions;
};

// The page fixture owns the guard lifecycle (UI observer start, teardown
// check) for every test that touches the page; the actions fixture shares
// that runtime instead of starting a second set of guards.
const runtimes = new WeakMap<Page, GuardRuntime>();

/**
 * Composes network and UI guards around the Playwright page fixture.
 * Actions are explicit: components and page objects extend
 * `BaseComponent`, receive `actions`, and call `this.click(locator)`
 * (error check, baseURL resource wait, direct click, wait for the APIs the
 * click triggered, fail fast with the action as context). There is no
 * Proxy intercepting `.click()`, so stack traces point at the action
 * that actually failed.
 */
export const test = mergeTests(networkTest, uiTest).extend<{
  actions: GuardedActions;
}>({
  page: async ({ page, networkGuards, createUiErrorGuard }, use) => {
    const { resourceWait, responseWait, responseErrors } = networkGuards;
    const uiErrors = createUiErrorGuard(page);
    let uiStarted = false;

    const checkErrors = async (context: string, flushUi = false) => {
      await responseErrors.flush();
      // No per-action UI flush: it cost a frame.evaluate before and after
      // every guarded action, leaking internal Evaluate steps into the
      // log/trace. The observer reports through the binding as errors
      // appear, so recorded failures are already here; a just-appeared
      // error missed by the pre-action check is caught post-action or at
      // teardown, where the flush still runs as the final scan.
      if (flushUi && uiStarted) await uiErrors.flush();
      const failures = [...responseErrors.takeFailures(), ...uiErrors.takeFailures()];
      if (failures.length) {
        throw new Error(`[guard] ${context}\n\n${failures.join("\n\n")}`, {
          cause: failures,
        });
      }
    };

    runtimes.set(page, {
      checkErrors,
      actions: createGuardedActions({
        resourceWait,
        responseWait,
        get failureSignal() {
          return Promise.race([responseErrors.failureSignal, uiErrors.failureSignal]);
        },
        checkErrors,
      }),
    });

    try {
      await uiErrors.start();
      uiStarted = true;
      await use(page);
    } finally {
      runtimes.delete(page);
      await checkErrors("at test teardown", true);
    }
  },
  actions: async ({ page }, use) => {
    const runtime = runtimes.get(page);
    if (!runtime) throw new Error("Guard runtime is not initialized for this page");
    await use(runtime.actions);
  },
});
