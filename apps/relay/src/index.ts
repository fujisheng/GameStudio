import { fileURLToPath } from "node:url";
import { loadRelayServerConfig } from "./config.js";
import { RelayServer } from "./relay-server.js";

export { loadRelayServerConfig } from "./config.js";
export { RelayServer, type RelayServerConfig } from "./relay-server.js";

async function main(): Promise<void> {
  const config = loadRelayServerConfig(process.env);
  const relay = new RelayServer(config);
  await relay.start();
  const addr = relay.getAddress();
  const proto = config.tlsCertPath && config.tlsKeyPath ? "https" : "http";
  console.log(
    `[gamestudio-relay] listening on ${proto}://${addr.address}:${addr.port} (requireTls=${Boolean(config.requireTls)})`,
  );

  const shutdown = async () => {
    await relay.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

const isDirectRun =
  process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectRun) {
  void main().catch((err) => {
    console.error("[gamestudio-relay] fatal:", err);
    process.exit(1);
  });
}
