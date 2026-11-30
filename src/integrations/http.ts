/**
 * Reads JSON with a strict byte budget and cancellation during response streaming.
 * @param response Successful JSON response.
 * @param signal Request deadline.
 * @returns Unknown JSON for domain validation.
 * @throws If status, media type, size, JSON, or cancellation is invalid.
 */
export const readIntegrationJson = async (
  response: Response,
  signal: AbortSignal,
): Promise<unknown> => {
  if (
    !response.ok ||
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json" ||
    !response.body
  ) {
    await response.body?.cancel().catch(() => {});
    throw new Error("Integration response unavailable.");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  /**
   * Cancels a pending response read when the deadline expires.
   * @returns Nothing.
   */
  const abort = (): void => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 32768) throw new Error("Integration response too large.");
      chunks.push(chunk.value);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } finally {
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
};

/**
 * Validates an object at a protocol boundary.
 * @param value Unknown external value.
 * @returns Plain record.
 * @throws If value is not an object.
 */
export const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid integration object.");
  return value as Record<string, unknown>;
};
