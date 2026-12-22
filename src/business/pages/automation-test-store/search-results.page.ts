import type { Page } from "@playwright/test";
import type { GuardedActions } from "../../../framework/utils/guarded-actions";

export class SearchResultsPage {
  constructor(
    private readonly page: Page,
    private readonly actions: GuardedActions,
  ) {}

  get bronzerPrice() {
    return this.page
      .getByText(/Skinsheen Bronzer Stick\s+View\s+Write Review\s+[\d,.]+\s*€/i)
      .getByText(/^[\d,.]+\s*€$/);
  }

  async openProduct(name: string) {
    await this.actions.click(this.page.getByRole("link", { name, exact: true }));
  }
}
