import { randomUUID } from "crypto";
import customersSeed from "@/data/customers.json";
import type {
  AgentSession,
  Customer,
  Decision,
  LogEvent,
  LogEventType,
  RefundRecord,
} from "./types";

// In-memory store, persisted on globalThis so it survives Next.js dev
// hot-reloads. Single-process by design - this is a demo CRM, not a database.
interface HoldlineStore {
  customers: Customer[];
  sessions: Map<string, AgentSession>;
  refunds: RefundRecord[];
  eventCounter: number;
}

const g = globalThis as unknown as { __holdline?: HoldlineStore };

function init(): HoldlineStore {
  return {
    customers: structuredClone(customersSeed) as Customer[],
    sessions: new Map(),
    refunds: [],
    eventCounter: 0,
  };
}

export function store(): HoldlineStore {
  if (!g.__holdline) g.__holdline = init();
  return g.__holdline;
}

export function resetStore(): void {
  g.__holdline = init();
}

// ---- CRM access ----

export function findCustomer(email: string): Customer | undefined {
  return store().customers.find(
    (c) => c.email.toLowerCase() === email.trim().toLowerCase()
  );
}

export function findOrder(orderId: string) {
  for (const customer of store().customers) {
    const order = customer.orders.find(
      (o) => o.id.toLowerCase() === orderId.trim().toLowerCase()
    );
    if (order) return { customer, order };
  }
  return undefined;
}

// ---- Sessions & reasoning log ----

export function createSession(): AgentSession {
  const now = new Date().toISOString();
  const session: AgentSession = {
    id: `ses_${randomUUID().slice(0, 8)}`,
    createdAt: now,
    updatedAt: now,
    customerEmail: null,
    status: "active",
    decision: null,
    decisionDetail: null,
    messages: [],
    events: [],
    toolCallCount: 0,
  };
  store().sessions.set(session.id, session);
  return session;
}

export function getSession(id: string): AgentSession | undefined {
  return store().sessions.get(id);
}

export function listSessions(): AgentSession[] {
  return [...store().sessions.values()].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
}

export function logEvent(
  sessionId: string,
  type: LogEventType,
  data: Record<string, unknown> = {}
): LogEvent {
  const s = store();
  const session = s.sessions.get(sessionId);
  const event: LogEvent = {
    id: `evt_${++s.eventCounter}`,
    sessionId,
    ts: new Date().toISOString(),
    type,
    data,
  };
  if (session) {
    session.events.push(event);
    session.updatedAt = event.ts;
  }
  return event;
}

export function recordDecision(
  sessionId: string,
  decision: Decision,
  detail: string
): void {
  const session = store().sessions.get(sessionId);
  if (session) {
    session.decision = decision;
    session.decisionDetail = detail;
  }
  logEvent(sessionId, "decision", { decision, detail });
}

export function recordRefund(record: Omit<RefundRecord, "id" | "createdAt">): RefundRecord {
  const refund: RefundRecord = {
    ...record,
    id: `ref_${randomUUID().slice(0, 8)}`,
    createdAt: new Date().toISOString(),
  };
  store().refunds.push(refund);
  // Reflect in the customer's rolling refund history so the frequency cap
  // applies to refunds granted earlier in the demo too.
  const customer = findCustomer(record.customerEmail);
  customer?.refundHistory.push({
    date: refund.createdAt.slice(0, 10),
    amount: refund.amount,
  });
  return refund;
}
