export function calculateOrderTotal(items, discountPct = 0) {
  const subtotalCents = items.reduce(
    (sum, item) => sum + Math.round(item.unitPriceCents * item.quantity),
    0,
  );
  const multiplier = (100 - discountPct) / 100;
  return Math.round(subtotalCents * multiplier);
}

// Deprecated legacy helper — callers should migrate to calculateOrderTotal.
export function calculateTotalLegacy(items) {
  let total = 0;
  for (const item of items) {
    total += item.unitPriceCents * item.quantity;
  }
  return total;
}
