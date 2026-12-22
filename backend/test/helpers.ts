import { buildApp } from "../src/app.js";
import type { Config } from "../src/config.js";

export async function makeApp(config: Partial<Config> = {}) {
  return buildApp({ dbPath: ":memory:", config: { providerMode: "offline", logLevel: "silent", ...config } });
}

export const LON01 = [
  { id: "a", name: "Aisha", location: { lat: 51.53929, lon: -0.14274 }, mode: "transit" },
  { id: "b", name: "Ben", location: { lat: 51.46296, lon: -0.11453 }, mode: "transit" },
  { id: "c", name: "Chloe", location: { lat: 51.52338, lon: -0.07525 }, mode: "cycling" },
  { id: "d", name: "Dev", location: { lat: 51.4923, lon: -0.22362 }, mode: "driving" },
];
