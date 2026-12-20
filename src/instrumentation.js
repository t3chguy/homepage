import { applyNextAuthEnv } from "utils/env";

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  applyNextAuthEnv();

  // only in the Node.js runtime: discovery needs Node APIs
  const { startKomodoWarmup } = await import("utils/komodo/warmup");
  startKomodoWarmup();
}
