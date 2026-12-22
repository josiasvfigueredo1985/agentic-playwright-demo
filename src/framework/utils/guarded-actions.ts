import type { Locator, Page } from "@playwright/test";
import { RESPONSE_WAIT_TIMEOUT_MS } from "./network-config";
import type { ResponseWaitGuard } from "./response-wait-guard";

export type GuardedActions = {
  click: (locator: Locator, options?: Parameters<Locator["click"]>[0]) => Promise<void>;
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
 * Light pre-click wait: let DOM resources settle so a screen that only
 * looks ready is not clicked before its elements/handlers exist. Bounded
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
    .catch(() => undefined); // Navigation in flight: the click's own actionability wait decides.
}

/**
 * Explicit, named click action (actions wait, expectations assert):
 * light DOM wait, direct locator click (original stack preserved), then
 * wait for the monitored APIs this click triggered, then fail fast on
 * recorded backend/UI errors with the click as context.
 */
export function createGuardedActions(deps: GuardedActionsDeps): GuardedActions {
  async function guardedClick(
    locator: Locator,
    options?: Parameters<Locator["click"]>[0],
  ): Promise<void> {
    const description = String(locator);
    await deps.checkErrors(`before click on ${description}`);
    await waitForDomQuiet(deps.page);
    const marker = deps.responseWait.mark();
    await locator.click(options);
    await deps.responseWait.waitSince(
      marker,
      RESPONSE_WAIT_TIMEOUT_MS,
      deps.failureSignal,
    );
    await deps.checkErrors(`after click on ${description}`);
  }

  return { click: guardedClick };
}
