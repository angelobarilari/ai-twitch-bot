import { config } from "./config/config.js";
import { createRuntime } from "./runtime/runtime.js";
import { registerShutdownHandlers } from "./twitch/shutdown/shutdown.js";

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
