import type { NetworkErrorAllowlist } from "./response-error-guard";

export const GRAPHQL_PATH = /\/graphql(?:\/|$)/i;

/** Maximum wait in milliseconds for monitored requests after a click. */
export const RESPONSE_WAIT_TIMEOUT_MS = 1_000;

/**
 * Maximum wait in milliseconds, before a guarded action, for pending
 * resources whose URL contains the project's baseURL. Bounded so a
 * resource that never finishes (long polling, stuck same-origin call)
 * cannot hang the action; on timeout the action proceeds and the
 * locator's actionability wait decides.
 */
export const RESOURCE_WAIT_TIMEOUT_MS = 5_000;

export type NetworkGuardOptions = {
  restApiEndpoints: readonly string[];
  monitorGraphql: boolean;
  networkErrorAllowlist: NetworkErrorAllowlist;
};

/**
 * Default filters for both network guards and exceptions for expected errors.
 * REST endpoints match their origin, path, and subpaths. Error exceptions match
 * exact REST paths or GraphQL operation names and allow all error statuses.
 *
 * @example
 * {
 *   restApiEndpoints: ["https://api.example.com/api"],
 *   monitorGraphql: true,
 *   networkErrorAllowlist: {
 *     restPaths: ["/api/login"],
 *     graphqlOperations: ["Login"],
 *   },
 * }
 */
export const NETWORK_CONFIG: NetworkGuardOptions = {
  restApiEndpoints: ["https://automationteststore.com/index.php"],
  monitorGraphql: false,
  networkErrorAllowlist: {
    restPaths: [],
    graphqlOperations: [],
  },
};
