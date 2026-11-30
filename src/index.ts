import { config } from "./config.js";
import { createRuntime } from "./runtime.js";
import { registerShutdownHandlers } from "./twitch/shutdown.js";

const app = createRuntime(config, { environment: process.env });

registerShutdownHandlers(
  (signal, listener) => process.once(signal, listener),
  async () => {
    try {
      await app.shutdown();
    } catch {
      process.exitCode = 1;
    }
  },
);
try {
  await app.start();
} catch {
  process.exitCode = 1;
}
