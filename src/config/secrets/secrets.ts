import type { AppConfig } from "../validate/validate.js";
/**
 * Collects configured secrets for output and persistence guards.
 * @param config Validated application settings.
 * @returns Nonempty credentials prohibited in chat and curated memory.
 */
export const configuredSecrets = (
  config: Pick<AppConfig, "apiKey" | "token" | "integrations">,
): string[] =>
  [
    config.apiKey,
    config.token,
    config.integrations?.helix?.token,
    config.integrations?.dashboardToken,
    config.integrations?.obs?.password,
  ].filter((value): value is string => Boolean(value));
