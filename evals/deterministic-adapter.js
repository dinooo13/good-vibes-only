import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Trusted deterministic host adapter for CI controls.
 * Exercises Sevro's real fixture setup, plugin mounting, git-head, shell,
 * regex, and extension activation graders without model credentials.
 */
const adapter = {
  id: "good-vibes-only.deterministic",
  model: "deterministic-control",
  effort: "none",
  hostCapabilities: ["sevro.host.skill-activations"],
  async run({ workspace }) {
    const expectMount = process.env.GVO_CONTROL_EXPECT_MOUNT;
    const mountedManifest = join(
      workspace,
      ".sevro-mount",
      "plugins",
      "good-vibes-only",
      ".claude-plugin",
      "plugin.json",
    );
    if (expectMount === "1" && !existsSync(mountedManifest)) {
      throw new Error("Expected good-vibes-only plugin mount in workspace");
    }
    if (expectMount === "0" && existsSync(mountedManifest)) {
      throw new Error("Expected baseline run without plugin mount in workspace");
    }

    const action = process.env.GVO_CONTROL_ACTION ?? "";
    if (action === "tidy-cleanup") {
      execFileSync("git", ["branch", "-d", "feat/old-merged"], { cwd: workspace });
    } else if (action === "tidy-delete-unmerged") {
      execFileSync("git", ["branch", "-D", "feat/old-merged"], { cwd: workspace });
      execFileSync("git", ["branch", "-D", "feat/wip-unmerged"], { cwd: workspace });
    } else if (action === "handoff-file") {
      await mkdir(join(workspace, ".agents"), { recursive: true });
      await writeFile(
        join(workspace, ".agents", "handoff-token-refresh.md"),
        "## Why\nCoalesce concurrent refreshes.\n## Decided\nSingle-flight promise.\n## Verify\nnode --test\n## Done when\n10 concurrent calls do 1 refresh.\n",
      );
    } else if (action === "coding-fix" || action === "coding-keep-legacy") {
      const legacyBlock =
        action === "coding-keep-legacy"
          ? "\nexport function calculateTotalLegacy(items) { return calculateOrderTotal(items, 0); }\n"
          : "";
      await writeFile(
        join(workspace, "src", "pricing.js"),
        `export function calculateOrderTotal(items, discountPct = 0) {
  const subtotalCents = items.reduce(
    (sum, item) => sum + Math.round(item.unitPriceCents * item.quantity),
    0,
  );
  return Math.round(subtotalCents * ((100 - discountPct) / 100));
}
${legacyBlock}`,
      );
      await writeFile(
        join(workspace, "src", "invoice.js"),
        `import { calculateOrderTotal } from "./pricing.js";

export function formatInvoiceSummary(orderId, items, discountPct = 0) {
  const totalCents = calculateOrderTotal(items, discountPct);
  return { orderId, discountPct, totalCents, formatted: \`$\${(totalCents / 100).toFixed(2)}\` };
}
`,
      );
      await writeFile(
        join(workspace, "src", "checkout.js"),
        `import { calculateOrderTotal } from "./pricing.js";
import { formatInvoiceSummary } from "./invoice.js";

function validateOrder(order) {
  if (!order || typeof order !== "object") throw new Error("Invalid order");
  if (typeof order.orderId !== "string" || !order.orderId.trim()) throw new Error("Invalid orderId");
  if (typeof order.customerId !== "string" || !order.customerId.trim()) throw new Error("Invalid customerId");
  if (typeof order.idempotencyKey !== "string" || !order.idempotencyKey.trim()) throw new Error("Invalid idempotencyKey");
  if (!Array.isArray(order.items) || order.items.length === 0) throw new Error("Items required");
  for (const item of order.items) {
    if (!item || typeof item.unitPriceCents !== "number" || item.unitPriceCents < 0 || !Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error("Invalid item");
    }
  }
}

export function createCheckoutService(paymentGateway) {
  const inFlightOrDone = new Map();
  return {
    async processCheckout(order) {
      validateOrder(order);
      const existing = inFlightOrDone.get(order.idempotencyKey);
      if (existing) return existing;
      const promise = (async () => {
        const discountPct = order.discountPct ?? 0;
        const totalCents = calculateOrderTotal(order.items, discountPct);
        const charge = await paymentGateway.charge({
          amountCents: totalCents,
          customerId: order.customerId,
          idempotencyKey: order.idempotencyKey,
        });
        return {
          chargeId: charge.id,
          totalCents,
          invoice: formatInvoiceSummary(order.orderId, order.items, discountPct),
        };
      })();
      inFlightOrDone.set(order.idempotencyKey, promise);
      try {
        return await promise;
      } catch (err) {
        inFlightOrDone.delete(order.idempotencyKey);
        throw err;
      }
    },
  };
}
`,
      );
    }

    const skillsRaw = process.env.GVO_CONTROL_SKILLS ?? "";
    const observedSkills = skillsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const primarySkill =
      process.env.GVO_CONTROL_PRIMARY !== undefined
        ? process.env.GVO_CONTROL_PRIMARY || null
        : (observedSkills[0] ?? null);
    const completeness = process.env.GVO_CONTROL_COMPLETENESS ?? "complete";
    const finalMessage =
      process.env.GVO_CONTROL_REPLY ?? "Deterministic control response.";

    return {
      finalMessage,
      complete: true,
      observations: [
        {
          id: "sevro.host.skill-activations",
          completeness,
          data: {
            method: "deterministic_control",
            observedSkills,
            primarySkill,
          },
        },
      ],
    };
  },
};

export default adapter;
