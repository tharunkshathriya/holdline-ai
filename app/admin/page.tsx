"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

interface LogEvent {
  id: string;
  sessionId: string;
  ts: string;
  type: string;
  data: Record<string, unknown>;
}

interface SessionView {
  id: string;
  createdAt: string;
  updatedAt: string;
  customerEmail: string | null;
  status: "active" | "responding";
  decision: "approved" | "denied" | "escalated" | null;
  decisionDetail: string | null;
  toolCallCount: number;
  events: LogEvent[];
}

interface AdminPayload {
  stats: {
    sessions: number;
    approved: number;
    denied: number;
    escalated: number;
    toolCalls: number;
  };
  sessions: SessionView[];
}

const DECISION_STYLE: Record<string, string> = {
  approved: "bg-signal-green/15 text-signal-green border-signal-green/30",
  denied: "bg-signal-red/15 text-signal-red border-signal-red/30",
  escalated: "bg-signal-amber/15 text-signal-amber border-signal-amber/30",
};

function timeOf(ts: string) {
  return new Date(ts).toLocaleTimeString("en-US", { hour12: false });
}

function Json({ value }: { value: unknown }) {
  return (
    <pre className="console-scroll mt-1 max-h-44 overflow-auto rounded bg-black/30 p-2 text-[11px] leading-relaxed text-console-text/80">
      {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
    </pre>
  );
}

function EventRow({ event }: { event: LogEvent }) {
  const d = event.data;
  const base = "border-l-2 py-2 pl-3 pr-2";
  const time = (
    <span className="mr-2 text-[10px] tabular-nums text-console-dim">
      {timeOf(event.ts)}
    </span>
  );
  const tag = (label: string, color: string) => (
    <span className={`mr-2 text-[10px] font-semibold uppercase tracking-wider ${color}`}>
      {label}
    </span>
  );

  switch (event.type) {
    case "session_start":
      return (
        <div className={`${base} border-console-line text-console-dim`}>
          {time}
          {tag("session", "text-console-dim")}new conversation opened
        </div>
      );
    case "user_message":
      return (
        <div className={`${base} border-signal-cyan/50`}>
          {time}
          {tag("customer", "text-signal-cyan")}
          <span className="text-console-text">{String(d.text ?? "")}</span>
        </div>
      );
    case "iteration_start":
      return (
        <div className={`${base} border-console-line text-console-dim`}>
          {time}
          {tag("loop", "text-console-dim")}iteration {String(d.iteration)} ·{" "}
          {String(d.model)}
        </div>
      );
    case "thinking":
      return (
        <div className={`${base} border-signal-violet/40`}>
          {time}
          {tag("reasoning", "text-signal-violet")}
          <span className="italic text-console-text/70">{String(d.text ?? "")}</span>
        </div>
      );
    case "assistant_text":
      return (
        <div className={`${base} border-console-text/30`}>
          {time}
          {tag("agent", "text-console-text")}
          <span className="text-console-text/90">{String(d.text ?? "")}</span>
        </div>
      );
    case "tool_call":
      return (
        <div className={`${base} border-signal-amber/50`}>
          {time}
          {tag("tool →", "text-signal-amber")}
          <span className="font-semibold text-signal-amber">{String(d.tool)}</span>
          <Json value={d.input} />
        </div>
      );
    case "tool_result":
      return (
        <div className={`${base} border-signal-green/40`}>
          {time}
          {tag("← ok", "text-signal-green")}
          <span className="text-console-text/80">
            {String(d.tool)} · {String(d.durationMs)}ms
          </span>
          <Json value={d.output} />
        </div>
      );
    case "tool_error":
      return (
        <div className={`${base} border-signal-red/50`}>
          {time}
          {tag("← error", "text-signal-red")}
          <span className="text-signal-red/90">{String(d.tool)}</span>
          <Json value={d.output} />
        </div>
      );
    case "guard_block":
      return (
        <div className={`${base} border-signal-red bg-signal-red/5`}>
          {time}
          {tag("guard", "text-signal-red")}
          <span className="font-semibold text-signal-red">
            policy engine refused {String(d.tool)} ({String(d.reason)})
          </span>
          <Json value={d.failed} />
        </div>
      );
    case "retry":
      return (
        <div className={`${base} border-signal-amber/60`}>
          {time}
          {tag("retry", "text-signal-amber")}
          <span className="text-console-text/80">
            attempt {String(d.attempt)} after {String(d.delayMs)}ms - {String(d.error)}
          </span>
        </div>
      );
    case "decision": {
      const decision = String(d.decision);
      const rail =
        decision === "approved"
          ? "border-signal-green"
          : decision === "denied"
            ? "border-signal-red"
            : "border-signal-amber";
      return (
        <div className={`${base} ${rail}`}>
          {time}
          {tag("decision", "text-console-text")}
          <span
            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${DECISION_STYLE[decision] ?? ""}`}
          >
            {decision}
          </span>
          <span className="ml-2 text-console-text/80">{String(d.detail ?? "")}</span>
        </div>
      );
    }
    case "error":
      return (
        <div className={`${base} border-signal-red bg-signal-red/10`}>
          {time}
          {tag("fatal", "text-signal-red")}
          <span className="text-signal-red">{String(d.error)}</span>
        </div>
      );
    case "turn_end":
      return (
        <div className={`${base} border-console-line text-console-dim`}>
          {time}
          {tag("turn end", "text-console-dim")}stop: {String(d.stopReason)} · tokens{" "}
          {JSON.stringify(d.usage)}
        </div>
      );
    default:
      return (
        <div className={`${base} border-console-line text-console-dim`}>
          {time}
          {event.type}
        </div>
      );
  }
}

export default function AdminPage() {
  const [payload, setPayload] = useState<AdminPayload | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [paused, setPaused] = useState(false);
  const traceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      if (paused) return;
      try {
        const res = await fetch("/api/admin/sessions", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as AdminPayload;
        if (!cancelled) {
          setPayload(data);
          setSelectedId((prev) => prev ?? data.sessions[0]?.id ?? null);
        }
      } catch {
        /* server restarting - keep polling */
      }
    };
    tick();
    const interval = setInterval(tick, 1500);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [paused]);

  const selected = payload?.sessions.find((s) => s.id === selectedId) ?? null;

  useEffect(() => {
    if (autoScroll && traceRef.current) {
      traceRef.current.scrollTop = traceRef.current.scrollHeight;
    }
  }, [selected?.events.length, autoScroll]);

  const stats = payload?.stats;

  return (
    <div data-surface="console" className="flex h-screen flex-col bg-console font-mono text-sm text-console-text">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-console-line px-5 py-3">
        <div className="flex items-baseline gap-3">
          <span className="font-display text-lg tracking-tight text-white">
            Holdline
          </span>
          <span className="hidden text-[11px] uppercase tracking-[0.25em] text-console-dim sm:inline">
            agent reasoning console
          </span>
          <span className="flex items-center gap-1.5 text-[11px] text-signal-green">
            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-signal-green" />
            live
          </span>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setPaused((v) => !v)}
            className="rounded border border-console-line px-2.5 py-1 text-[11px] text-console-dim transition hover:text-console-text"
          >
            {paused ? "resume polling" : "pause polling"}
          </button>
          <Link
            href="/"
            className="rounded bg-console-panel px-2.5 py-1 text-[11px] text-console-text transition hover:bg-console-line"
          >
            ← customer chat
          </Link>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-px border-b border-console-line bg-console-line sm:grid-cols-3 md:grid-cols-5">
        {[
          { label: "sessions", value: stats?.sessions ?? 0, color: "text-white" },
          { label: "approved", value: stats?.approved ?? 0, color: "text-signal-green" },
          { label: "denied", value: stats?.denied ?? 0, color: "text-signal-red" },
          { label: "escalated", value: stats?.escalated ?? 0, color: "text-signal-amber" },
          { label: "tool calls", value: stats?.toolCalls ?? 0, color: "text-signal-cyan" },
        ].map((s, i) => (
          <div
            key={s.label}
            className={`bg-console px-5 py-3 ${i === 4 ? "col-span-2 sm:col-span-2 md:col-span-1" : ""}`}
          >
            <p className={`text-2xl font-semibold tabular-nums ${s.color}`}>{s.value}</p>
            <p className="text-[10px] uppercase tracking-[0.2em] text-console-dim">
              {s.label}
            </p>
          </div>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className="console-scroll max-h-44 w-full shrink-0 overflow-y-auto border-b border-console-line md:max-h-none md:w-72 md:border-b-0 md:border-r">
          {(payload?.sessions ?? []).length === 0 && (
            <p className="p-5 text-[12px] leading-relaxed text-console-dim">
              No sessions yet. Open the{" "}
              <Link href="/" className="text-signal-cyan underline">
                customer chat
              </Link>{" "}
              and start a refund request - every reasoning step will appear here in
              real time.
            </p>
          )}
          {(payload?.sessions ?? []).map((s) => (
            <button
              key={s.id}
              onClick={() => setSelectedId(s.id)}
              className={`block w-full border-b border-console-line px-4 py-3 text-left transition ${
                s.id === selectedId ? "bg-console-panel" : "hover:bg-console-panel/50"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-console-text">{s.id}</span>
                {s.status === "responding" ? (
                  <span className="text-[10px] text-signal-cyan">responding…</span>
                ) : s.decision ? (
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${DECISION_STYLE[s.decision]}`}
                  >
                    {s.decision}
                  </span>
                ) : (
                  <span className="text-[10px] text-console-dim">open</span>
                )}
              </div>
              <p className="mt-1 truncate text-[11px] text-console-dim">
                {s.customerEmail ?? "unidentified customer"}
              </p>
              <p className="mt-0.5 text-[10px] text-console-dim/70">
                {timeOf(s.createdAt)} · {s.events.length} events · {s.toolCallCount} tool
                calls
              </p>
            </button>
          ))}
        </aside>

        <section className="flex min-w-0 flex-1 flex-col">
          {selected ? (
            <>
              <div className="flex items-center justify-between border-b border-console-line px-4 py-2">
                <div className="flex items-center gap-3 text-[11px] text-console-dim">
                  <span className="text-console-text">{selected.id}</span>
                  <span>{selected.customerEmail ?? "unidentified"}</span>
                  {selected.decision && (
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${DECISION_STYLE[selected.decision]}`}
                    >
                      {selected.decision}
                    </span>
                  )}
                  {selected.decisionDetail && (
                    <span className="truncate">{selected.decisionDetail}</span>
                  )}
                </div>
                <label className="flex shrink-0 items-center gap-1.5 text-[11px] text-console-dim">
                  <input
                    type="checkbox"
                    checked={autoScroll}
                    onChange={(e) => setAutoScroll(e.target.checked)}
                    style={{ accentColor: "var(--signal-green)" }}
                  />
                  follow
                </label>
              </div>
              <div ref={traceRef} className="console-scroll flex-1 overflow-y-auto px-4 py-3">
                {selected.events.map((event) => (
                  <EventRow key={event.id} event={event} />
                ))}
                {selected.status === "responding" && (
                  <div className="border-l-2 border-signal-cyan/40 py-2 pl-3 text-signal-cyan/80">
                    <span className="cursor-blink">▋</span> agent is working…
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="grid flex-1 place-items-center px-6 text-center text-console-dim">
              select a session to inspect its reasoning trace
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
