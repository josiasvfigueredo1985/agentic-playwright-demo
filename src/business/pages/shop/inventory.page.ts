import type { Locator, Page } from "@playwright/test";

export class InventoryPage {
  readonly title: Locator;
  readonly sortSelect: Locator;
  readonly applyFiltersButton: Locator;
  readonly items: Locator;
  readonly cartLink: Locator;
  readonly cartBadge: Locator;

  constructor(private readonly page: Page) {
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
    // The shop applies sorting on form submit; the click goes through the
    // shared fixture, which waits for monitored APIs to resolve before
    // returning (actions wait, expectations assert).
    await this.applyFiltersButton.click();
  }

  async addToCart(name: string) {
    await this.item(name)
      .getByRole("button", { name: `Add ${name} to cart` })
      .click();
  }

  async openCart() {
    await this.cartLink.click();
  }
}
