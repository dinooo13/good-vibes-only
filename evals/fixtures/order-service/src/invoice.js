import { calculateTotalLegacy } from "./pricing.js";

export function formatInvoiceSummary(orderId, items, discountPct = 0) {
  const totalCents = calculateTotalLegacy(items);
  return {
    orderId,
    discountPct,
    totalCents,
    formatted: `$${(totalCents / 100).toFixed(2)}`,
  };
}
