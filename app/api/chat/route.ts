import { NextRequest } from "next/server";
import { runAgentTurn } from "@/lib/agent";
import { createSession, getSession, logEvent } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/chat — runs one agent turn and streams progress as SSE:
 *   session     { id }                    once, so the client can persist it
 *   text        { delta }                 assistant tokens
 *   tool        { name, input }           agent invoked a tool
 *   tool_done   { name, ok }              tool finished
 *   done        {}                        turn complete
 *   error       { message }               fatal error
 */
export async function POST(req: NextRequest) {
  const { sessionId, message } = (await req.json()) as {
    sessionId?: string;
    message?: string;
  };

  if (!message?.trim()) {
    return Response.json({ error: "message is required" }, { status: 400 });
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json(
      { error: "ANTHROPIC_API_KEY is not set. Add it to .env.local and restart." },
      { status: 500 }
    );
  }

  let session = sessionId ? getSession(sessionId) : undefined;
  if (!session) {
    session = createSession();
    logEvent(session.id, "session_start", {});
  }
  const activeSession = session;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          // client disconnected — agent keeps running so the log stays complete
        }
      };

      send("session", { id: activeSession.id });
      try {
        await runAgentTurn(activeSession.id, message.trim(), {
          onText: (delta) => send("text", { delta }),
          onThinking: () => {},
          onTool: (name, input) => send("tool", { name, input }),
          onToolDone: (name, ok) => send("tool_done", { name, ok }),
        });
        send("done", { decision: activeSession.decision });
      } catch (err) {
        send("error", {
          message: err instanceof Error ? err.message : "Agent failed",
        });
      } finally {
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
