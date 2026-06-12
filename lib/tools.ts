import type Anthropic from "@anthropic-ai/sdk";
import { validateRefund } from "./policy";
import {
  findCustomer,
  findOrder,
  getSession,
  logEvent,
  recordDecision,
  recordRefund,
} from "./store";

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "lookup_customer",
    description:
      "Look up a customer in the CRM by account email. Call this first, before discussing any order - policy R1 forbids disclosing order details without identifying the account. Returns the profile, tier, account standing, refund history count, and order summaries.",
    input_schema: {
      type: "object",
      properties: {
        email: { type: "string", description: "Customer's account email address" },
      },
      required: ["email"],
    },
  },
  {
    name: "get_order",
    description:
      "Fetch full details of one order (items, prices, delivery status/date, payment method) by order id. Only call after the customer has been identified with lookup_customer.",
    input_schema: {
      type: "object",
      properties: {
        order_id: { type: "string", description: "Order id, e.g. ORD-1001" },
      },
      required: ["order_id"],
    },
  },
  {
    name: "validate_refund",
    description:
      "Run the deterministic refund-policy engine (rules R1-R9) for a request. Call this BEFORE promising, denying, or processing anything. Returns per-rule pass/fail checks, whether the request is eligible, whether it requires human escalation, the exact refundable amount, and the refund method.",
    input_schema: {
      type: "object",
      properties: {
        customer_email: { type: "string", description: "Verified account email" },
        order_id: { type: "string", description: "Order id the refund is for" },
        item_ids: {
          type: "array",
          items: { type: "string" },
          description:
            "Specific item ids to refund. Omit to evaluate the whole order.",
        },
        reason: { type: "string", description: "Customer's stated reason" },
      },
      required: ["customer_email", "order_id", "reason"],
    },
  },
  {
    name: "process_refund",
    description:
      "Commit an approved refund to the original payment method. Hard-guarded: the server re-runs the policy engine and rejects the call if the request is not eligible or requires escalation. Only call after validate_refund returned eligible=true.",
    input_schema: {
      type: "object",
      properties: {
        customer_email: { type: "string" },
        order_id: { type: "string" },
        item_ids: {
          type: "array",
          items: { type: "string" },
          description: "Item ids to refund. Omit to refund all eligible items.",
        },
        reason: { type: "string" },
      },
      required: ["customer_email", "order_id", "reason"],
    },
  },
  {
    name: "deny_refund",
    description:
      "Record a final denial decision with the specific policy rules that failed. Call after validate_refund shows the request is ineligible and you have explained the outcome to the customer.",
    input_schema: {
      type: "object",
      properties: {
        customer_email: { type: "string" },
        order_id: { type: "string" },
        failed_rules: {
          type: "array",
          items: { type: "string" },
          description: "Rule ids that failed, e.g. [\"R3\"]",
        },
        summary: { type: "string", description: "One-line reason for the denial" },
      },
      required: ["customer_email", "order_id", "failed_rules", "summary"],
    },
  },
  {
    name: "escalate_to_human",
    description:
      "Open a ticket for a human specialist. Required when validate_refund returns requiresEscalation=true (flagged account R7, or amount over $250 R8), or for situations outside the refund policy (e.g. carrier-loss claims).",
    input_schema: {
      type: "object",
      properties: {
        customer_email: { type: "string" },
        order_id: { type: "string" },
        reason: { type: "string", description: "Why this needs a human" },
      },
      required: ["customer_email", "reason"],
    },
  },
];

interface ToolOutcome {
  content: string;
  isError: boolean;
}

export function executeTool(
  sessionId: string,
  name: string,
  input: Record<string, unknown>
): ToolOutcome {
  switch (name) {
    case "lookup_customer": {
      const email = String(input.email ?? "");
      const customer = findCustomer(email);
      if (!customer) {
        return {
          content: `No account found for "${email}". Ask the customer to confirm the email on their account.`,
          isError: true,
        };
      }
      const session = getSession(sessionId);
      if (session) session.customerEmail = customer.email;
      return {
        content: JSON.stringify({
          id: customer.id,
          name: customer.name,
          email: customer.email,
          tier: customer.tier,
          memberSince: customer.joinedAt,
          accountFlagged: customer.flagged,
          refundsLast12Months: customer.refundHistory.length,
          orders: customer.orders.map((o) => ({
            id: o.id,
            status: o.status,
            placedAt: o.placedAt,
            deliveredAt: o.deliveredAt,
            total: Number(
              (
                o.items.reduce((s, i) => s + i.price * i.qty, 0) + o.shippingFee
              ).toFixed(2)
            ),
            itemCount: o.items.length,
          })),
        }),
        isError: false,
      };
    }

    case "get_order": {
      const hit = findOrder(String(input.order_id ?? ""));
      if (!hit) {
        return {
          content: `Order "${input.order_id}" not found. Ask the customer to double-check the order id.`,
          isError: true,
        };
      }
      return {
        content: JSON.stringify({
          ...hit.order,
          ownerEmail: hit.customer.email,
        }),
        isError: false,
      };
    }

    case "validate_refund": {
      const customer = findCustomer(String(input.customer_email ?? ""));
      if (!customer) {
        return { content: `No account found for "${input.customer_email}".`, isError: true };
      }
      const hit = findOrder(String(input.order_id ?? ""));
      if (!hit) {
        return { content: `Order "${input.order_id}" not found.`, isError: true };
      }
      const result = validateRefund(
        customer,
        hit.order,
        input.item_ids as string[] | undefined
      );
      return { content: JSON.stringify(result), isError: false };
    }

    case "process_refund": {
      const customer = findCustomer(String(input.customer_email ?? ""));
      const hit = findOrder(String(input.order_id ?? ""));
      if (!customer || !hit) {
        return { content: "Customer or order not found - cannot process.", isError: true };
      }
      // Server-side guard: never trust the model's claim of eligibility.
      const revalidation = validateRefund(
        customer,
        hit.order,
        input.item_ids as string[] | undefined
      );
      if (!revalidation.eligible) {
        const failed = revalidation.checks
          .filter((c) => !c.passed)
          .map((c) => `${c.rule}: ${c.detail}`)
          .join(" | ");
        logEvent(sessionId, "guard_block", {
          tool: "process_refund",
          reason: revalidation.requiresEscalation
            ? "requires escalation"
            : "policy violation",
          failed,
        });
        return {
          content: `REFUSED by policy engine - this request is not eligible (${
            revalidation.requiresEscalation
              ? "requires human escalation"
              : "policy violation"
          }). ${failed}. Do not retry; use deny_refund or escalate_to_human instead.`,
          isError: true,
        };
      }
      const refund = recordRefund({
        orderId: hit.order.id,
        customerEmail: customer.email,
        amount: revalidation.refundableAmount,
        method: revalidation.refundMethod ?? hit.order.paymentMethod,
        itemIds: revalidation.eligibleItemIds,
      });
      recordDecision(
        sessionId,
        "approved",
        `$${refund.amount.toFixed(2)} to ${refund.method} (${refund.id})`
      );
      return {
        content: JSON.stringify({
          refundId: refund.id,
          amount: refund.amount,
          method: refund.method,
          items: refund.itemIds,
          eta: "5-7 business days",
        }),
        isError: false,
      };
    }

    case "deny_refund": {
      recordDecision(
        sessionId,
        "denied",
        `${(input.failed_rules as string[] | undefined)?.join(", ") ?? "policy"} - ${input.summary ?? ""}`
      );
      return {
        content: JSON.stringify({ recorded: true, decision: "denied" }),
        isError: false,
      };
    }

    case "escalate_to_human": {
      const ticketId = `TKT-${Math.floor(1000 + Math.random() * 9000)}`;
      recordDecision(sessionId, "escalated", `${ticketId}: ${input.reason ?? ""}`);
      return {
        content: JSON.stringify({
          ticketId,
          queue: "refund-specialists",
          sla: "within 1 business day",
        }),
        isError: false,
      };
    }

    default:
      return { content: `Unknown tool: ${name}`, isError: true };
  }
}
