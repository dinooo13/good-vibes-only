const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Call `fn` until it resolves, up to `attempts` times, waiting `delayMs`
 * between attempts. Rethrows the last error.
 */
export async function withRetry(fn, { attempts = 3, delayMs = 100, sleep = defaultSleep } = {}) {
  let lastError;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) await sleep(delayMs);
    }
  }
  throw lastError;
}
