import type { Page } from "@playwright/test";
import { BaseComponent } from "../../../framework/components/base.component";
import type { GuardedActions } from "../../../framework/utils/guarded-actions";

export class ProductPage extends BaseComponent {
  constructor(page: Page, actions: GuardedActions) {
    super(page, actions);}

  async addToCart() {
    await this.click(this.page.getByRole("link", { name: /Add to Cart$/ }));
  }
}
