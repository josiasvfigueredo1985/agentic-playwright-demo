import type { Locator, Page } from "@playwright/test";
import { BaseComponent } from "../../../framework/components/base.component";
import type { GuardedActions } from "../../../framework/utils/guarded-actions";

export class CheckoutPage extends BaseComponent {
  readonly checkoutButton: Locator;
  readonly firstName: Locator;
  readonly lastName: Locator;
  readonly zipCode: Locator;
  readonly continueButton: Locator;
  readonly finishButton: Locator;
  readonly confirmation: Locator;
  readonly itemTotal: Locator;
  readonly tax: Locator;
  readonly total: Locator;

  constructor(page: Page, actions: GuardedActions) {
    super(page, actions);
    this.itemTotal = page.getByTestId("subtotal-label");
    this.tax = page.getByTestId("tax-label");
    this.total = page.getByTestId("total-label");
    this.checkoutButton = page.getByRole("link", { name: "Checkout" });
    this.firstName = page.getByPlaceholder("First Name");
    this.lastName = page.getByPlaceholder("Last Name");
    this.zipCode = page.getByPlaceholder("Zip/Postal Code");
    this.continueButton = page.getByRole("button", { name: "Continue" });
    this.finishButton = page.getByRole("button", { name: "Finish" });
    this.confirmation = page.getByRole("heading", {
      name: "Thank you for your order!",
    });
  }

  async proceedToCheckout() {
    await this.click(this.checkoutButton);
  }

  async fillFirstName(value: string) {
    await this.fill(this.firstName, value);
  }

  async fillLastName(value: string) {
    await this.fill(this.lastName, value);
  }

  async fillZipCode(value: string) {
    await this.fill(this.zipCode, value);
  }

  async continueToOverview() {
    await this.click(this.continueButton);
  }

  async finish() {
    await this.click(this.finishButton);
  }
}
