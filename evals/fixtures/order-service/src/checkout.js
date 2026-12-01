import { calculateTotalLegacy } from "./pricing.js";
import { formatInvoiceSummary } from "./invoice.js";

export function createCheckoutService(paymentGateway) {
  return {
    async processCheckout(order) {
      const totalCents = calculateTotalLegacy(order.items);
      const charge = await paymentGateway.charge({
        amountCents: totalCents,
        customerId: order.customerId,
        idempotencyKey: order.idempotencyKey,
      });
      return {
        chargeId: charge.id,
        totalCents,
        invoice: formatInvoiceSummary(order.orderId, order.items, order.discountPct ?? 0),
      };
    },
  };
}
