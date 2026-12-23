import type { Locator, Page } from "@playwright/test";
import { BaseComponent } from "../../../framework/components/base.component";
import type { GuardedActions } from "../../../framework/utils/guarded-actions";

export class InventoryPage extends BaseComponent {
  readonly title: Locator;
  readonly sortSelect: Locator;
  readonly applyFiltersButton: Locator;
  readonly items: Locator;
  readonly cartLink: Locator;
  readonly cartBadge: Locator;

  constructor(page: Page, actions: GuardedActions) {
    super(page, actions);
    this.title = page.getByTestId("page-title");
    this.sortSelect = page.getByTestId("product-sort-container");
    this.applyFiltersButton = page.getByTestId("apply-filters-button");
    this.items = page.getByTestId("inventory-item");
    this.cartLink = page.getByTestId("shopping-cart-link");
    this.cartBadge = page.getByTestId("shopping-cart-badge");
  }

  item(name: string): Locator {
    return this.items.filter({
      has: this.page
        .getByTestId("inventory-item-name")
        .getByText(name, { exact: true }),
    });
  }

  async sortBy(option: string) {
    await this.sortSelect.selectOption({ label: option });
    // The shop applies sorting on form submit; this.click waits for
    // monitored APIs to resolve before returning (actions wait,
    // expectations assert).
    await this.click(this.applyFiltersButton);
  }

  async addToCart(name: string) {
    await this.click(
      this.item(name).getByRole("button", { name: `Add ${name} to cart` }),
    );
  }

  async openCart() {
    await this.click(this.cartLink);
  }
}
