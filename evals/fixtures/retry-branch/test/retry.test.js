import test from "node:test";
import assert from "node:assert/strict";
import { withRetry } from "../src/retry.js";

test("returns the first successful result", async () => {
  let calls = 0;
  const result = await withRetry(async () => {
    calls++;
    if (calls < 2) throw new Error("flaky");
    return "ok";
  }, { sleep: async () => {} });
  assert.equal(result, "ok");
  assert.equal(calls, 2);
});

test("rethrows the last error after all attempts", async () => {
  await assert.rejects(
    withRetry(async () => { throw new Error("down"); }, { attempts: 2, sleep: async () => {} }),
    /down/,
  );
});
