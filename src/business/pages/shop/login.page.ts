import type { Locator, Page } from "@playwright/test";
import { BaseComponent } from "../../../framework/components/base.component";
import type { GuardedActions } from "../../../framework/utils/guarded-actions";

export class LoginPage extends BaseComponent {
  readonly username: Locator;
  readonly password: Locator;
  readonly loginButton: Locator;
  readonly error: Locator;

  constructor(page: Page, actions: GuardedActions) {
    super(page, actions);
    this.username = page.getByPlaceholder("Username");
    this.password = page.getByPlaceholder("Password");
    this.loginButton = page.getByRole("button", { name: "Login" });
    this.error = page.getByTestId("error-message");
  }

  async goto() {
    await this.page.goto("/");
  }

  async fillUsername(username: string) {
    await this.fill(this.username, username);
  }

  async fillPassword(password: string) {
    await this.fill(this.password, password);
  }

  async clickLogin() {
    await this.click(this.loginButton);
  }

  /** Precondition helper for scenarios that only need an authenticated user. */
  async loginAs(username: string, password = "secret_sauce") {
    await this.fillUsername(username);
    await this.fillPassword(password);
    await this.clickLogin();
  }
}
