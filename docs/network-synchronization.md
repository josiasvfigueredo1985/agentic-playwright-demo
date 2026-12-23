# Network synchronization

Playwright waits for the DOM: an element exists, is visible, and is
actionable. It does not wait for the resources and API calls behind the
screen to resolve. In a slow environment, or while a framework is still
hydrating, a test can act on a screen that only looks ready, or assert
before the data it depends on has arrived. That gap is where a large
share of flakes comes from.

The rule in this project: **actions wait, expectations assert.** Waiting
belongs to the action; assertions only validate the result.

## Everything is a component

Page objects and components extend `BaseComponent`
(`src/framework/components/base.component.ts`). A locator never lives on
its own: it belongs to a component, and the component owns the actions
performed on it. A page is a composition of components.

The base exposes explicit, named methods — `this.click(locator)`,
`this.check(locator)`, `this.setChecked(locator, checked)`,
`this.fill(locator, value)`, and `this.press(locator, key)`. Inheritance
is the ergonomics on the outside; composition is the mechanism on the
inside: every method delegates to the guarded actions in
`src/framework/utils/guarded-actions.ts`. Nothing overwrites
`locator.click()` or any other Playwright method. Whoever reads
`locator.click()` can trust it is Playwright's click — and the checker
blocks that raw call in tests and page objects (see below).

## The guarded cycle

All five methods share one guarded cycle, so they cannot diverge:

1. **Pre-action error check.** If a guard already recorded a backend or
   UI error, the test fails here, with the action as context, instead of
   failing later on a missing locator that is only a symptom.
2. **Resource wait by baseURL.** Before acting, the cycle waits for the
   pending resources whose URL contains the project's `baseURL` to
   finish loading — any resource type: document, script, stylesheet,
   image, font, xhr/fetch. The baseURL comes from the Playwright project
   (`http://localhost:3000` for the local fixture,
   `https://automationteststore.com` for the live target); no extra
   configuration. Third-party resources (analytics, CDNs, fonts hosted
   elsewhere) are not awaited: they do not decide whether this screen
   is ready, and waiting for someone else's server is how a suite
   inherits their downtime. The wait is bounded (5s,
   `RESOURCE_WAIT_TIMEOUT_MS` in
   `src/framework/utils/network-config.ts`) and silent on timeout, so a
   resource that never finishes — long polling, a stuck same-origin
   call — cannot hang the action; after the cap, the locator's own
   actionability wait decides. Server-sent events are excluded because
   they stay open for the life of the page by design; WebSocket
   handshakes do not surface as request events at all. The grace window
   is measured from the last matching resource activity, not restarted
   for every action on an already-idle screen.
3. **Error check again.** An error recorded while resources loaded
   fails here, before the action, not after it.
4. **Direct action.** The locator method is called directly, so a
   Playwright error keeps its original stack trace and points at the
   page object line that acted. Backend and UI failure signals cancel
   an in-flight action through Playwright's supported `AbortSignal`;
   a caller's cancellation signal is preserved. If the action fails,
   recorded guard errors are checked before propagating the locator
   error, so a missing element does not hide the backend/UI cause.
   Cancellation is awaited before returning; there is no abandoned
   locator action running behind a rejected wrapper.
5. **Wait for the triggered APIs.** Only monitored requests started by
   this action are awaited (with a small grace window for requests
   fired a tick later), then the error guards are checked again. A
   failure reports with the action and locator as context and the
   original error as `cause`.

### Explicit waits for debounced requests

The automatic API wait uses a small grace window. It cannot predict a
request that has not started yet, such as a debounced autocomplete call.
Do not increase the delay for every action to accommodate one flow.
Instead, a page/component method can opt into an expected-request
completion contract:

```typescript
await this.fill(this.searchInput, query, {
  waitForRequest: {
    predicate: (request) =>
      new URL(request.url()).pathname === "/api/search" &&
      request.method() === "GET",
    timeout: 1_000,
  },
});
```

The listener is armed before acting and waits for the first matching
**new** request to finish, including its response body. It does not
mistake a pre-existing request finishing later for the action's request.
The predicate can match an unmonitored endpoint; it does not change the
network error allowlist or monitoring configuration. Match the specific
endpoint, method, and relevant request data for the flow.

An expected request that fails, never starts, or does not complete within
the timeout fails explicitly. The default timeout is
`RESPONSE_WAIT_TIMEOUT_MS`; the explicit timeout covers the action and
request completion together. A failed action, guard failure, or caller
cancellation cleans up the listener and cancels pending work. The option
is available on all five guarded methods and is not passed to Playwright.
Existing methods keep their signatures and need no test or skill changes.

`fill` and `press` run the same cycle on purpose: autocomplete fires
API calls while typing, and Enter submits forms. Consistency is worth
more than the small wait a simple field pays.

The monitored-API wait (step 5) uses the filters in
`src/framework/utils/network-config.ts`: by default the Automation
Test Store REST endpoint is monitored and GraphQL monitoring is off.
The resource wait (step 2) is separate and needs no filter list — the
baseURL is the parameter.

## The log stays clean

Everything above runs on the Node side, listening to context request
events (`src/framework/utils/resource-wait-guard.ts`). There is no
`page.evaluate` and no `waitForLoadState` in the cycle, so nothing
internal leaks into the Playwright log or trace: the log shows only the
test's own actions — `Fill`, `Fill`, `Click`, `Expect`, `Expect`. The
machinery works hidden; the test tells the story.

## Why not intercept the click?

An earlier version wrapped clicks in a `Proxy` inside the fixture, so
page objects could call plain `locator.click()` and still get the
waits. It worked, but the wrapper was an anonymous function: guard
errors were born without context — which click, which locator — and
the click stack trace was hidden. A later version waited for a quiet
DOM via `page.evaluate` with a MutationObserver; that leaked
`Evaluate` steps into the log. Explicit named methods on a base
component, with a Node-side resource wait, cost one `extends` and a
`super(page, actions)` per page object, and buy back traceability: the
locator in every error, the original stack when Playwright itself
fails, and a log that shows only test intent.

## The convention is a guardrail, not a guideline

The skill tells the agent to act only through the base methods. Skills
are instructions an agent may or may not follow, so the checker
enforces it mechanically: an added line in `tests/**` or
`src/business/pages/**` with a raw `.click(`, `.check(`,
`.setChecked(`, `.fill(`, or `.press(` — anything that is not
`this.<method>(` or `actions.<method>(` — is a `raw-click` /
`raw-action` violation and blocks the PR unless the QA signs the
exception with the `assertion-change-approved` label. See
[assertion-checker.md](./assertion-checker.md).

Known edges, stated plainly:

- `selectOption` and `hover` are not in the guarded cycle yet and are
  not blocked by the checker. The base is open to that extension when
  a scenario needs it; today the following guarded action already
  waits for the resources and APIs they trigger.
- Raw `mouse.click` is blocked by the rule. There is no current use;
  if a scenario needs it, add a guarded method or sign with the label.
- Matching is `url.includes(baseURL)`, literally. A third-party URL
  that contains the baseURL as text would be awaited by mistake,
  bounded by the 5s cap.
- Without a `baseURL` in the project, the resource wait is a no-op;
  the locator's actionability wait still applies.
- The checker sees added lines in the PR diff. A raw action already on
  `main` is not retroactively flagged.

## Fail-fast guards around the action

The action guard is one of a family. Console errors, errors leaking
into the UI, untranslated i18n keys shown to users, and server/network
errors fail the test immediately, with evidence, instead of letting
the test continue and fail later for a misleading reason. A missing
locator is often a symptom of an error behind the screen; the guard
reports the error itself.
