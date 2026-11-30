export type IntegrationConfig = {
  channels: string[];
  provider: "gemini" | "openai" | "anthropic";
  providerModel: string;
  helix?: { clientId: string; token: string };
  eventsEnabled: boolean;
  eventsubEnabled: boolean;
  dashboardPort?: number;
  dashboardToken?: string;
  dashboardActorId?: string;
  obs?: { port: number; password: string };
};

/**
 * Validates optional integrations before any connection is opened.
 * @param env Explicit operator settings.
 * @param channel Primary normalized channel.
 * @returns Bounded channels and opt-in integration settings.
 * @throws If a selected integration lacks valid credentials or settings.
 */
export const loadIntegrations = (env: NodeJS.ProcessEnv, channel: string): IntegrationConfig => {
  /**
   * Reads one explicit opt-in switch.
   * @param name Environment variable name.
   * @returns Whether the integration is enabled.
   * @throws If the switch is not a literal boolean.
   */
  const enabled = (name: string): boolean => {
    const value = env[name]?.trim() || "false";
    if (!["true", "false"].includes(value)) throw new Error(`${name} must be true or false.`);
    return value === "true";
  };
  /**
   * Validates a loopback service port.
   * @param name Environment variable name.
   * @param fallback Default port when unset.
   * @returns TCP port number.
   * @throws If the port is outside the supported range.
   */
  const port = (name: string, fallback: number): number => {
    const value = Number(env[name]?.trim() || fallback);
    if (!Number.isInteger(value) || value < 1 || value > 65535)
      throw new Error(`${name} must be a port from 1 to 65535.`);
    return value;
  };
  const channels = [
    ...new Set(
      [channel, ...(env.TWITCH_CHANNELS?.split(",") ?? [])].map((value) =>
        value.trim().replace(/^#/, "").toLowerCase(),
      ),
    ),
  ];
  if (channels.length > 10 || channels.some((value) => !/^[a-z0-9_]{1,25}$/.test(value)))
    throw new Error("TWITCH_CHANNELS must contain at most 10 valid channel names.");
  const provider = env.AI_PROVIDER?.trim() || "gemini";
  if (provider !== "gemini" && provider !== "openai" && provider !== "anthropic")
    throw new Error("AI_PROVIDER must be gemini, openai, or anthropic.");
  const providerModel =
    env.AI_MODEL?.trim() || (provider === "openai" ? "gpt-4.1-mini" : "claude-sonnet-5-5");
  if (!/^[a-zA-Z0-9._-]{1,100}$/.test(providerModel)) throw new Error("AI_MODEL is invalid.");
  const helixEnabled = enabled("TWITCH_API_ENABLED");
  const clientId = env.TWITCH_CLIENT_ID?.trim() || "";
  const token = env.TWITCH_API_TOKEN?.trim() || "";
  if (
    helixEnabled &&
    (!/^[a-zA-Z0-9]{1,100}$/.test(clientId) || !/^[a-zA-Z0-9_-]{1,300}$/.test(token))
  )
    throw new Error("TWITCH_API_ENABLED requires TWITCH_CLIENT_ID and a bare TWITCH_API_TOKEN.");
  const eventsubEnabled = enabled("TWITCH_EVENTSUB_ENABLED");
  const eventsEnabled = enabled("CHANNEL_EVENTS_ENABLED");
  if (eventsubEnabled && (!helixEnabled || !eventsEnabled))
    throw new Error("EventSub requires TWITCH_API_ENABLED and CHANNEL_EVENTS_ENABLED.");
  if (eventsubEnabled && channels.length > 5)
    throw new Error("EventSub supports at most 5 channels within the subscription cost budget.");
  const dashboardEnabled = enabled("DASHBOARD_ENABLED");
  const dashboardToken = env.DASHBOARD_TOKEN?.trim() || "";
  if (dashboardEnabled && !/^[a-zA-Z0-9_-]{32,200}$/.test(dashboardToken))
    throw new Error("DASHBOARD_TOKEN must contain 32-200 letters, digits, underscores or hyphens.");
  const dashboardActorId = env.DASHBOARD_ACTOR_ID?.trim() || "";
  if (dashboardEnabled && !/^[1-9]\d{0,19}$/.test(dashboardActorId))
    throw new Error("DASHBOARD_ACTOR_ID must be the operator's numeric Twitch user ID.");
  const obsEnabled = enabled("OBS_ENABLED");
  const password = env.OBS_PASSWORD || "";
  if (obsEnabled && (!password || password.length > 200))
    throw new Error("OBS_PASSWORD is required and must not exceed 200 characters.");
  return {
    channels,
    provider,
    providerModel,
    eventsEnabled,
    eventsubEnabled,
    helix: helixEnabled ? { clientId, token } : undefined,
    dashboardPort: dashboardEnabled ? port("DASHBOARD_PORT", 3210) : undefined,
    dashboardToken: dashboardEnabled ? dashboardToken : undefined,
    dashboardActorId: dashboardEnabled ? dashboardActorId : undefined,
    obs: obsEnabled ? { port: port("OBS_PORT", 4455), password } : undefined,
  };
};
