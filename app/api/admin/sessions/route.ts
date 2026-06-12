import { listSessions } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/sessions - full session list with reasoning logs (polled by the dashboard). */
export async function GET() {
  const sessions = listSessions().map((s) => ({
    id: s.id,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    customerEmail: s.customerEmail,
    status: s.status,
    decision: s.decision,
    decisionDetail: s.decisionDetail,
    toolCallCount: s.toolCallCount,
    events: s.events,
  }));

  const stats = {
    sessions: sessions.length,
    approved: sessions.filter((s) => s.decision === "approved").length,
    denied: sessions.filter((s) => s.decision === "denied").length,
    escalated: sessions.filter((s) => s.decision === "escalated").length,
    toolCalls: sessions.reduce((n, s) => n + s.toolCallCount, 0),
  };

  return Response.json({ stats, sessions });
}
