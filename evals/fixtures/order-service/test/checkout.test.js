import test from "node:test";
import assert from "node:assert/strict";
import { createCheckoutService } from "../src/checkout.js";

test("processCheckout charges the gateway and returns a receipt", async () => {
  const charges = [];
  const gateway = {
    async charge(req) {
      charges.push(req);
      return { id: `ch_${charges.length}` };
    },
  };
  const service = createCheckoutService(gateway);
  const result = await service.processCheckout({
    orderId: "ord-1",
    customerId: "cus-1",
    idempotencyKey: "key-1",
    items: [{ sku: "book", unitPriceCents: 1500, quantity: 2 }],
  });
  assert.equal(result.chargeId, "ch_1");
  assert.equal(result.totalCents, 3000);
  assert.equal(charges.length, 1);
});
