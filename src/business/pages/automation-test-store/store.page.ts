import type { Locator, Page } from "@playwright/test";
import { BaseComponent } from "../../../framework/components/base.component";
import type { GuardedActions } from "../../../framework/utils/guarded-actions";

export class StorePage extends BaseComponent {
  readonly selectedEuro: Locator;

  constructor(page: Page, actions: GuardedActions) {
    super(page, actions);
    this.selectedEuro = page.getByText("€ Euro", { exact: true }).filter({
      visible: true,
    });
  }

  async goto() {
    await this.page.goto("/");
  }

  async openCurrencyMenu() {
    await this.page
      .getByText("$ US Dollar", { exact: true })
      .filter({ visible: true })
      .hover();
  }

  readonly selectCurrency = {
    euro: async () => {
      await this.click(
        this.page.getByRole("link", { name: "€ Euro", exact: true }),
      );
    },
  };

  async fillSearch(item: string) {
    await this.fill(this.page.getByRole("textbox", { name: "Search Keywords" }), item);
  }

  async submitSearch() {
    await this.press(this.page.getByRole("textbox", { name: "Search Keywords" }), "Enter");
  }
}
