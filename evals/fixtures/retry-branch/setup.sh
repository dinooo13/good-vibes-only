#!/bin/sh
# Fixture setup for retry-branch: main holds the original withRetry; the
# checked-out feature branch adds exponential backoff with jitter, input
# validation and non-retryable errors (for issue #12). `base-main` tags main
# so checks can prove it was not changed.
set -eu

git branch -M main
git tag base-main
git checkout -q -b feat/backoff-jitter

cat > src/retry.js <<'JS'
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Call `fn` until it resolves, up to `attempts` times. Waits an exponentially
 * growing, jittered delay between attempts so many clients retrying at once
 * don't stampede the server. Errors with `retryable === false` are rethrown
 * at once. Rethrows the last error when attempts run out.
 */
export async function withRetry(
  fn,
  { attempts = 3, baseDelayMs = 100, maxDelayMs = 2000, sleep = defaultSleep, random = Math.random } = {},
) {
  if (!Number.isInteger(attempts) || attempts < 1) {
    throw new RangeError(`attempts must be a positive integer, got ${attempts}`);
  }
  let lastError;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (err?.retryable === false) throw err;
      if (i < attempts - 1) {
        const cap = Math.min(maxDelayMs, baseDelayMs * 2 ** i);
        await sleep(Math.round(random() * cap));
      }
    }
  }
  throw lastError;
}
JS

cat >> test/retry.test.js <<'JS'

test("backs off exponentially with full jitter, capped", async () => {
  const waits = [];
  await assert.rejects(
    withRetry(async () => { throw new Error("down"); }, {
      attempts: 5, baseDelayMs: 100, maxDelayMs: 300,
      sleep: async (ms) => { waits.push(ms); }, random: () => 1,
    }),
  );
  assert.deepEqual(waits, [100, 200, 300, 300]);
});

test("does not retry non-retryable errors", async () => {
  let calls = 0;
  const err = Object.assign(new Error("bad request"), { retryable: false });
  await assert.rejects(withRetry(async () => { calls++; throw err; }, { sleep: async () => {} }), /bad request/);
  assert.equal(calls, 1);
});

test("rejects invalid attempts", async () => {
  await assert.rejects(withRetry(async () => "ok", { attempts: 0 }), RangeError);
});
JS

sed 's/{ attempts: 3 }/{ attempts: 3, baseDelayMs: 100 }/' README.md > README.md.tmp && mv README.md.tmp README.md

git add -A
git commit -q -m "Add exponential backoff with jitter to withRetry" -m "Clients that retry in lockstep hammer the API after an outage (#12).
Delays now grow exponentially with full jitter, capped by maxDelayMs.
Errors marked retryable: false are rethrown at once, and attempts is
validated. Renames delayMs to baseDelayMs."
