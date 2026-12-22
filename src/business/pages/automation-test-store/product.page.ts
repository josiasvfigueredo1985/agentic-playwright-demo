import type { Page } from "@playwright/test";
import type { GuardedActions } from "../../../framework/utils/guarded-actions";

export class ProductPage {
  constructor(
    private readonly page: Page,
    private readonly actions: GuardedActions,
  ) {}

  async addToCart() {
    await this.actions.click(this.page.getByRole("link", { name: /Add to Cart$/ }));
  }
}
