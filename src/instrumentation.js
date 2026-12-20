import { applyNextAuthEnv } from "utils/env";

export async function register() {
  // webpack drops this block from the edge build only when the check guards the import itself
  if (process.env.NEXT_RUNTIME === "nodejs") {
    applyNextAuthEnv();

    // discovery needs Node.js APIs
    const { startKomodoWarmup } = await import("utils/komodo/warmup");
    startKomodoWarmup();
  }
}
