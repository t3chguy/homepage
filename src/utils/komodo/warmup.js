import { warmKomodoCaches } from "utils/komodo/docker";
import createLogger from "utils/logger";

const logger = createLogger("komodo");

// often enough that a new container's labels are usually read before a page asks for them
export const WARMUP_INTERVAL = 60 * 1000;

// reads Komodo in the background from server start, so page loads don't wait on container inspects
export function startKomodoWarmup() {
  if (globalThis.__homepageKomodoWarmup) return;

  const run = () =>
    warmKomodoCaches().catch((e) => {
      logger.warn("Unable to read Komodo in the background: %s", e.message);
    });

  const timer = setInterval(run, WARMUP_INTERVAL);
  timer.unref?.();
  globalThis.__homepageKomodoWarmup = timer;
  run();
}
