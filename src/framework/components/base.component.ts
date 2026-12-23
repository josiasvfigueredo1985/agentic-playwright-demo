import type { Locator, Page } from "@playwright/test";
import type { GuardedActionOptions, GuardedActions } from "../utils/guarded-actions";

/**
 * Base for every component and page object.
 *
 * Everything is a component: locators do not live loose, they belong to a
 * component, and a page is a composition of components. Inheritance gives
 * the ergonomics (the guarded methods are always at hand, impossible to
 * forget), composition does the work (each method delegates to the
 * guarded actions), and nothing is overwritten: `this.click(locator)` is
 * the house click, named as such, never a disguised `locator.click()`.
 * Whoever reads `locator.click()` can trust it is Playwright's click —
 * and the checker blocks that raw call in tests and page objects.
 */
export abstract class BaseComponent {
  protected constructor(
    protected readonly page: Page,
    protected readonly actions: GuardedActions,
  ) {}

  /** Guarded click: error check, baseURL resource wait, direct click, wait for
   * the APIs the click triggered, error check with context. */
  protected click(
    locator: Locator,
    options?: GuardedActionOptions<Parameters<Locator["click"]>[0]>,
  ): Promise<void> {
    return this.actions.click(locator, options);
  }

  protected check(
    locator: Locator,
    options?: GuardedActionOptions<Parameters<Locator["check"]>[0]>,
  ): Promise<void> {
    return this.actions.check(locator, options);
  }

  protected setChecked(
    locator: Locator,
    checked: boolean,
    options?: GuardedActionOptions<Parameters<Locator["setChecked"]>[1]>,
  ): Promise<void> {
    return this.actions.setChecked(locator, checked, options);
  }

  protected fill(
    locator: Locator,
    value: string,
    options?: GuardedActionOptions<Parameters<Locator["fill"]>[1]>,
  ): Promise<void> {
    return this.actions.fill(locator, value, options);
  }

  protected press(
    locator: Locator,
    key: string,
    options?: GuardedActionOptions<Parameters<Locator["press"]>[1]>,
  ): Promise<void> {
    return this.actions.press(locator, key, options);
  }
}
