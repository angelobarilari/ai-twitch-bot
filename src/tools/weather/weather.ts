import type { Tool, ToolData } from "../types.js";
import type { Observability } from "../../observability/index.js";

const cities = {
  sao_paulo: [-23.5505, -46.6333],
  lisbon: [38.7223, -9.1393],
  london: [51.5074, -0.1278],
} as const;

/**
 * Reads a small JSON response with strict media type, byte budget, and cancellation.
 * @param response HTTP response from the fixed approved endpoint.
 * @param signal Execution deadline/cancellation signal supplied by the registry.
 * @returns Parsed unknown payload; it must still pass domain validation.
 * @throws If headers, size, encoding, JSON, or cancellation are invalid.
 */
export const readWeatherJson = async (
  response: Response,
  signal: AbortSignal,
): Promise<unknown> => {
  const length = Number(response.headers.get("content-length") ?? "0");
  const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (
    type !== "application/json" ||
    !response.body ||
    !Number.isSafeInteger(length) ||
    length < 0 ||
    length > 16384
  ) {
    await response.body?.cancel().catch(() => {});
    throw new Error("Invalid approved API response headers.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  /**
   * Cancels an active response read when the enclosing tool execution is aborted.
   * @returns Nothing.
   */
  const abort = (): void => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    while (true) {
      if (signal.aborted) throw new Error("Approved API request cancelled.");
      const chunk = await reader.read();
      if (signal.aborted) throw new Error("Approved API request cancelled.");
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 16384) throw new Error("Approved API response exceeds the byte limit.");
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    throw new Error("Could not read approved weather JSON.");
  } finally {
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
};

/**
 * Validates only the numeric weather fields and observation time needed by chat.
 * @param payload Unknown public API JSON.
 * @param city Fixed allowlisted city identifier.
 * @param now Current UTC epoch used to reject stale/future observations.
 * @returns Bounded attributed current conditions without links or raw provider text.
 * @throws If weather values or observation age are invalid.
 */
export const parseWeather = (payload: unknown, city: string, now: number): ToolData => {
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("current" in payload) ||
    typeof payload.current !== "object" ||
    payload.current === null ||
    Array.isArray(payload.current)
  )
    throw new Error("Invalid approved weather data.");
  const current = payload.current as Record<string, unknown>;
  const temperature = current.temperature_2m;
  const humidity = current.relative_humidity_2m;
  const code = current.weather_code;
  if (
    typeof temperature !== "number" ||
    !Number.isFinite(temperature) ||
    temperature < -100 ||
    temperature > 70 ||
    typeof humidity !== "number" ||
    !Number.isFinite(humidity) ||
    humidity < 0 ||
    humidity > 100 ||
    typeof code !== "number" ||
    !Number.isInteger(code) ||
    code < 0 ||
    code > 99 ||
    typeof current.time !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(current.time)
  )
    throw new Error("Invalid approved weather fields.");
  const observed = Date.parse(`${current.time}Z`);
  if (!Number.isFinite(observed) || observed > now + 900_000 || now - observed > 3_600_000)
    throw new Error("Approved weather observation is stale or invalid.");
  return {
    source: "Open-Meteo",
    city,
    observedAt: new Date(observed).toISOString(),
    temperatureC: temperature,
    humidityPercent: humidity,
    weatherCode: code,
  };
};

/**
 * Creates the sole approved public-API tool, with fixed host, path, cities, and fields.
 * @param options Injected transport, clock, and sanitized HTTP telemetry.
 * @returns Read-only tool; application opt-in controls whether it is registered.
 */
export const createWeatherTool = (options: {
  fetch?: typeof fetch;
  now?: () => number;
  telemetry: Observability;
}): Tool => ({
  name: "current_weather",
  description:
    "Read current modelled weather conditions from Open-Meteo for Sao Paulo, Lisbon, or London only. Attribute the source and observation time.",
  parameters: {
    type: "OBJECT",
    properties: { city: { type: "STRING", enum: Object.keys(cities) } },
    required: ["city"],
  },
  run: async (args, signal) => {
    const [latitude, longitude] = cities[args.city as keyof typeof cities];
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.search = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: "temperature_2m,relative_humidity_2m,weather_code",
      timezone: "UTC",
      forecast_days: "1",
    }).toString();
    const started = performance.now();
    let status: number | undefined;
    let success = false;
    try {
      const response = await (options.fetch ?? fetch)(url, {
        method: "GET",
        redirect: "error",
        credentials: "omit",
        headers: { accept: "application/json" },
        signal,
      });
      status = response.status;
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new Error("Approved weather API failed.");
      }
      const result = parseWeather(
        await readWeatherJson(response, signal),
        args.city!,
        (options.now ?? Date.now)(),
      );
      success = true;
      return result;
    } finally {
      options.telemetry.log(success ? "info" : "warn", "tool.http", {
        tool: "current_weather",
        outcome: success ? "success" : "error",
        status,
        durationMs: performance.now() - started,
      });
    }
  },
});
