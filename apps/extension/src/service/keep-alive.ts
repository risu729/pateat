import { browser } from "wxt/browser";

/** An extension API call this often resets the worker's 30-second idle timeout. */
const AWAKE_CALL_MS = 20_000;
const awakeCalls = () => setInterval(() => void browser.runtime.getPlatformInfo(), AWAKE_CALL_MS);

/**
 * Keeps the service worker up until `work` settles: a model call can outlast the worker's
 * 30-second idle timeout; an extension API call resets it, so the answer is not lost with a
 * stopped worker.
 */
export const keepAlive = <T>(work: Promise<T>): Promise<T> => {
  const timer = awakeCalls();
  return work.finally(() => clearInterval(timer));
};

/** Keeps the service worker up from `true` until `false`, however often each is said. */
export function createKeepAwake(): (awake: boolean) => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  return (awake) => {
    if (!awake) {
      clearInterval(timer);
      timer = undefined;
    } else timer ??= awakeCalls();
  };
}
