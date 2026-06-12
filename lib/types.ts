import type Anthropic from "@anthropic-ai/sdk";

export interface OrderItem {
  id: string;
  name: string;
  price: number;
  qty: number;
  finalSale: boolean;
  digital: boolean;
  downloaded: boolean;
}

export interface Order {
  id: string;
  placedAt: string;
  status: "processing" | "shipped" | "delivered";
  deliveredAt: string | null;
  shippingFee: number;
  paymentMethod: string;
  items: OrderItem[];
}

export interface Customer {
  id: string;
  name: string;
  email: string;
  tier: "standard" | "gold";
  joinedAt: string;
  flagged: boolean;
  flagNote: string | null;
  refundHistory: { date: string; amount: number }[];
  orders: Order[];
}

export interface PolicyCheck {
  rule: string;
  title: string;
  passed: boolean;
  detail: string;
}

export interface ValidationResult {
  eligible: boolean;
  requiresEscalation: boolean;
  checks: PolicyCheck[];
  refundableAmount: number;
  refundMethod: string | null;
  eligibleItemIds: string[];
}

export interface RefundRecord {
  id: string;
  orderId: string;
  customerEmail: string;
  amount: number;
  method: string;
  itemIds: string[];
  createdAt: string;
}

export type Decision = "approved" | "denied" | "escalated";

export type LogEventType =
  | "session_start"
  | "user_message"
  | "iteration_start"
  | "thinking"
  | "assistant_text"
  | "tool_call"
  | "tool_result"
  | "tool_error"
  | "guard_block"
  | "retry"
  | "decision"
  | "error"
  | "turn_end";

export interface LogEvent {
  id: string;
  sessionId: string;
  ts: string;
  type: LogEventType;
  data: Record<string, unknown>;
}

export interface AgentSession {
  id: string;
  createdAt: string;
  updatedAt: string;
  customerEmail: string | null;
  status: "active" | "responding";
  decision: Decision | null;
  decisionDetail: string | null;
  messages: Anthropic.MessageParam[];
  events: LogEvent[];
  toolCallCount: number;
}
