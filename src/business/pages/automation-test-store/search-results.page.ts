import type { Page } from "@playwright/test";
import { BaseComponent } from "../../../framework/components/base.component";
import type { GuardedActions } from "../../../framework/utils/guarded-actions";

export class SearchResultsPage extends BaseComponent {
  constructor(page: Page, actions: GuardedActions) {
    super(page, actions);}

  get bronzerPrice() {
    return this.page
      .getByText(/Skinsheen Bronzer Stick\s+View\s+Write Review\s+[\d,.]+\s*€/i)
      .getByText(/^[\d,.]+\s*€$/);
  }

  async openProduct(name: string) {
    await this.click(this.page.getByRole("link", { name, exact: true }));
  }
}
