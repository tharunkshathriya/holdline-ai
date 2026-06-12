import type { Customer, Order, PolicyCheck, ValidationResult } from "./types";

const WINDOW_DAYS: Record<Customer["tier"], number> = {
  standard: 30,
  gold: 45,
};

const HIGH_VALUE_THRESHOLD = 250;
const ROLLING_REFUND_CAP = 3;
const ROLLING_WINDOW_DAYS = 365;

function daysBetween(fromISO: string, to: Date): number {
  const from = new Date(`${fromISO}T00:00:00Z`);
  return Math.floor((to.getTime() - from.getTime()) / 86_400_000);
}

/**
 * Deterministic policy engine. The LLM never decides eligibility — it calls
 * this and relays the result. Rules mirror data/refund-policy.md (R1–R9).
 */
export function validateRefund(
  customer: Customer,
  order: Order,
  requestedItemIds: string[] | undefined,
  now: Date = new Date()
): ValidationResult {
  const checks: PolicyCheck[] = [];
  let requiresEscalation = false;

  const ownsOrder = customer.orders.some((o) => o.id === order.id);
  checks.push({
    rule: "R1",
    title: "Identity / order ownership",
    passed: ownsOrder,
    detail: ownsOrder
      ? `Order ${order.id} belongs to ${customer.email}.`
      : `Order ${order.id} does not belong to ${customer.email}.`,
  });

  const delivered = order.status === "delivered" && !!order.deliveredAt;
  checks.push({
    rule: "R2",
    title: "Order status",
    passed: delivered,
    detail: delivered
      ? `Order delivered on ${order.deliveredAt}.`
      : `Order status is "${order.status}" — only delivered orders are refundable (undelivered orders go to cancellation).`,
  });

  let inWindow = false;
  if (delivered && order.deliveredAt) {
    const windowDays = WINDOW_DAYS[customer.tier];
    const elapsed = daysBetween(order.deliveredAt, now);
    inWindow = elapsed <= windowDays;
    checks.push({
      rule: "R3",
      title: "Return window",
      passed: inWindow,
      detail: `${elapsed} days since delivery; ${customer.tier} tier window is ${windowDays} days.`,
    });
  } else {
    checks.push({
      rule: "R3",
      title: "Return window",
      passed: false,
      detail: "Cannot evaluate window — order not delivered.",
    });
  }

  // Item-level eligibility (R4 final sale, R5 digital).
  const requested =
    requestedItemIds && requestedItemIds.length > 0
      ? order.items.filter((i) => requestedItemIds.includes(i.id))
      : order.items;

  const unknownIds = (requestedItemIds ?? []).filter(
    (id) => !order.items.some((i) => i.id === id)
  );

  const finalSaleItems = requested.filter((i) => i.finalSale);
  checks.push({
    rule: "R4",
    title: "Final-sale exclusion",
    passed: finalSaleItems.length < requested.length || requested.length === 0,
    detail:
      finalSaleItems.length === 0
        ? "No final-sale items in the request."
        : `Final-sale (non-refundable): ${finalSaleItems.map((i) => i.name).join(", ")}.`,
  });

  const downloadedDigital = requested.filter((i) => i.digital && i.downloaded);
  checks.push({
    rule: "R5",
    title: "Digital goods",
    passed: downloadedDigital.length < requested.length || requested.length === 0,
    detail:
      requested.some((i) => i.digital)
        ? downloadedDigital.length > 0
          ? `Already downloaded (non-refundable): ${downloadedDigital.map((i) => i.name).join(", ")}.`
          : "Digital items present but never downloaded — refundable."
        : "No digital items in the request.",
  });

  const recentRefunds = customer.refundHistory.filter(
    (r) => daysBetween(r.date, now) <= ROLLING_WINDOW_DAYS
  );
  const underCap = recentRefunds.length < ROLLING_REFUND_CAP;
  checks.push({
    rule: "R6",
    title: "Refund frequency cap",
    passed: underCap,
    detail: `${recentRefunds.length} refund(s) in the last 12 months (cap: ${ROLLING_REFUND_CAP}).`,
  });

  if (customer.flagged) {
    requiresEscalation = true;
    checks.push({
      rule: "R7",
      title: "Account standing",
      passed: false,
      detail: `Account flagged: ${customer.flagNote ?? "under review"}. Must escalate to a human specialist.`,
    });
  } else {
    checks.push({
      rule: "R7",
      title: "Account standing",
      passed: true,
      detail: "Account in good standing.",
    });
  }

  const eligibleItems = requested.filter(
    (i) => !i.finalSale && !(i.digital && i.downloaded)
  );
  const refundableAmount = Number(
    eligibleItems.reduce((sum, i) => sum + i.price * i.qty, 0).toFixed(2)
  );

  const overThreshold = refundableAmount > HIGH_VALUE_THRESHOLD;
  if (overThreshold) requiresEscalation = true;
  checks.push({
    rule: "R8",
    title: "High-value threshold",
    passed: !overThreshold,
    detail: overThreshold
      ? `Refundable amount $${refundableAmount.toFixed(2)} exceeds $${HIGH_VALUE_THRESHOLD} — requires human manager approval.`
      : `Refundable amount $${refundableAmount.toFixed(2)} is within the agent's $${HIGH_VALUE_THRESHOLD} authority.`,
  });

  if (unknownIds.length > 0) {
    checks.push({
      rule: "R1",
      title: "Item ownership",
      passed: false,
      detail: `Item id(s) not on this order: ${unknownIds.join(", ")}.`,
    });
  }

  // Hard failures are everything except the escalation-shaped rules (R7, R8).
  const hardFailure = checks.some(
    (c) => !c.passed && c.rule !== "R7" && c.rule !== "R8"
  );
  const eligible =
    !hardFailure && !requiresEscalation && eligibleItems.length > 0 && refundableAmount > 0;

  return {
    eligible,
    requiresEscalation: !hardFailure && requiresEscalation,
    checks,
    refundableAmount,
    refundMethod: eligible ? order.paymentMethod : null,
    eligibleItemIds: eligibleItems.map((i) => i.id),
  };
}
