import type { Page } from "@playwright/test";
import { BaseComponent } from "../../../framework/components/base.component";
import type { GuardedActions } from "../../../framework/utils/guarded-actions";

export class CartPage extends BaseComponent {
  constructor(page: Page, actions: GuardedActions) {
    super(page, actions);
  }

  product(name: string) {
    return this.page.getByRole("row").filter({
      has: this.page.getByRole("link", { name, exact: true }),
    });
  }

  unitPrice(name: string) {
    // The cart table's Unit Price is its fourth column.
    return this.product(name).getByRole("cell").nth(3);
  }
}
