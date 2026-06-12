"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

type ToolStep = { name: string; ok: boolean | null };

type ChatMessage =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; tools: ToolStep[] };

const TOOL_LABELS: Record<string, string> = {
  lookup_customer: "Looking up the account",
  get_order: "Pulling order details",
  validate_refund: "Running policy checks",
  process_refund: "Processing the refund",
  deny_refund: "Recording the decision",
  escalate_to_human: "Escalating to a specialist",
};

const SAMPLE_PERSONAS = [
  { email: "mia.torres@example.com", hint: "delivered 8 days ago - clean approval" },
  { email: "james.okafor@example.com", hint: "41 days since delivery - out of window" },
  { email: "dmitri.volkov@example.com", hint: "final-sale clearance item" },
  { email: "sofia.marchetti@example.com", hint: "$499 espresso machine - needs escalation" },
  { email: "ethan.caldwell@example.com", hint: "already used 3 refunds this year" },
];

// Minimal typings for the Web Speech API (Chrome/Edge/Safari).
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecognition(): SpeechRecognitionLike | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

export default function ChatPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPersonas, setShowPersonas] = useState(false);

  const sessionRef = useRef<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speakRef = useRef(speakReplies);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    speakRef.current = speakReplies;
  }, [speakReplies]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const send = useCallback(
    async (raw?: string) => {
      const text = (raw ?? input).trim();
      if (!text || busy) return;
      setInput("");
      setError(null);
      setBusy(true);
      setMessages((prev) => [
        ...prev,
        { role: "user", text },
        { role: "assistant", text: "", tools: [] },
      ]);

      const updateAssistant = (fn: (m: { text: string; tools: ToolStep[] }) => void) => {
        setMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last?.role === "assistant") {
            const copy = { ...last, tools: [...last.tools] };
            fn(copy);
            next[next.length - 1] = copy;
          }
          return next;
        });
      };

      let spokenText = "";
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: sessionRef.current, message: text }),
        });
        if (!res.ok || !res.body) {
          const body = await res.json().catch(() => null);
          throw new Error(body?.error ?? `Request failed (${res.status})`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            let event = "message";
            let data = "";
            for (const line of frame.split("\n")) {
              if (line.startsWith("event: ")) event = line.slice(7);
              else if (line.startsWith("data: ")) data += line.slice(6);
            }
            if (!data) continue;
            const payload = JSON.parse(data);
            switch (event) {
              case "session":
                sessionRef.current = payload.id;
                break;
              case "text":
                spokenText += payload.delta;
                updateAssistant((m) => {
                  m.text += payload.delta;
                });
                break;
              case "tool":
                updateAssistant((m) => {
                  m.tools.push({ name: payload.name, ok: null });
                });
                break;
              case "tool_done":
                updateAssistant((m) => {
                  for (let i = m.tools.length - 1; i >= 0; i--) {
                    if (m.tools[i].name === payload.name && m.tools[i].ok === null) {
                      m.tools[i] = { ...m.tools[i], ok: payload.ok };
                      break;
                    }
                  }
                });
                break;
              case "error":
                throw new Error(payload.message);
            }
          }
        }

        if (speakRef.current && spokenText.trim() && "speechSynthesis" in window) {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(spokenText.trim());
          utterance.rate = 1.05;
          window.speechSynthesis.speak(utterance);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Something went wrong");
        setMessages((prev) =>
          prev[prev.length - 1]?.role === "assistant" &&
          (prev[prev.length - 1] as { text: string }).text === ""
            ? prev.slice(0, -1)
            : prev
        );
      } finally {
        setBusy(false);
      }
    },
    [busy, input]
  );

  const toggleMic = useCallback(() => {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const recognition = getSpeechRecognition();
    if (!recognition) {
      setError("Voice input needs Chrome, Edge, or Safari (Web Speech API).");
      return;
    }
    recognition.lang = "en-US";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onresult = (e) => {
      const transcript = Array.from(
        { length: e.results.length },
        (_, i) => e.results[i][0].transcript
      ).join("");
      setInput(transcript);
    };
    recognition.onend = () => setListening(false);
    recognition.onerror = () => setListening(false);
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }, [listening]);

  return (
    <div className="grain flex h-screen flex-col bg-porcelain">
      <header className="z-10 border-b border-ink/10 bg-porcelain/90 backdrop-blur">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between px-5 py-4">
          <div>
            <p className="font-display text-2xl tracking-tight text-evergreen">
              Nimbus Goods
            </p>
            <p className="text-xs uppercase tracking-[0.2em] text-ink/60">              Refunds · Holdline AI agent
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSpeakReplies((v) => !v)}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                speakReplies
                  ? "border-evergreen bg-evergreen text-porcelain"
                  : "border-ink/20 text-ink/60 hover:border-ink/40"
              }`}
              title="Read replies aloud"
            >
              {speakReplies ? "Voice replies on" : "Voice replies off"}
            </button>
            <Link
              href="/admin"
              className="rounded-full bg-ink px-3 py-1.5 text-xs font-medium text-porcelain transition hover:bg-evergreen"
            >
              Agent console →
            </Link>
          </div>
        </div>
      </header>

      <main ref={scrollRef} className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-5 py-8">
          {messages.length === 0 && (
            <div className="rise mt-10">
              <h1 className="font-display text-4xl leading-tight text-balance text-ink sm:text-5xl">
                Hi, I’m <span className="italic text-evergreen">Holdline</span>.
                <br />
                Let’s sort out your refund.
              </h1>
              <p className="mt-4 max-w-md text-ink/60">
                Tell me the email on your account and which order you’d like to
                return. I’ll check it against our refund policy and give you a
                straight answer.
              </p>
              <button
                onClick={() => setShowPersonas((v) => !v)}
                className="mt-6 text-xs font-medium uppercase tracking-wider text-clay underline-offset-4 hover:underline"
              >
                {showPersonas ? "Hide demo personas" : "Show demo personas"}
              </button>
              {showPersonas && (
                <ul className="rise mt-3 space-y-1.5 rounded-xl border border-ink/10 bg-white/60 p-4 text-sm">
                  {SAMPLE_PERSONAS.map((p) => (
                    <li key={p.email} className="flex flex-wrap items-baseline gap-x-2">
                      <button
                        className="font-mono text-[13px] text-evergreen hover:underline"
                        onClick={() =>
                          setInput(`Hi, I'd like a refund. My email is ${p.email}.`)
                        }
                      >
                        {p.email}
                      </button>
                      <span className="text-xs text-ink/60">{p.hint}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="space-y-6" aria-live="polite">
            {messages.map((m, idx) =>
              m.role === "user" ? (
                <div key={idx} className="rise flex justify-end">
                  <div className="max-w-[80%] rounded-2xl rounded-br-md bg-evergreen px-4 py-3 text-[15px] leading-relaxed break-words text-porcelain shadow-sm">
                    {m.text}
                  </div>
                </div>
              ) : (
                <div key={idx} className="rise flex justify-start">
                  <div className="max-w-[85%]">
                    {m.tools.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {m.tools.map((t, i) => (
                          <span
                            key={i}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                              t.ok === null
                                ? "border-ink/15 bg-white/70 text-ink/55"
                                : t.ok
                                  ? "border-evergreen/25 bg-evergreen/10 text-evergreen"
                                  : "border-clay/30 bg-clay/10 text-clay"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                t.ok === null
                                  ? "typing-dot bg-ink/40"
                                  : t.ok
                                    ? "bg-evergreen-bright"
                                    : "bg-clay"
                              }`}
                            />
                            {TOOL_LABELS[t.name] ?? t.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {m.text ? (
                      <div className="whitespace-pre-wrap rounded-2xl rounded-bl-md border border-ink/10 bg-white px-4 py-3 text-[15px] leading-relaxed break-words text-ink shadow-sm">
                        {m.text}
                        {busy && idx === messages.length - 1 && (
                          <span className="cursor-blink ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 bg-evergreen" />
                        )}
                      </div>
                    ) : (
                      busy &&
                      idx === messages.length - 1 && (
                        <div className="inline-flex items-center gap-1 rounded-2xl rounded-bl-md border border-ink/10 bg-white px-4 py-3.5 shadow-sm">
                          <span className="typing-dot h-1.5 w-1.5 rounded-full bg-ink/50" />
                          <span className="typing-dot h-1.5 w-1.5 rounded-full bg-ink/50" />
                          <span className="typing-dot h-1.5 w-1.5 rounded-full bg-ink/50" />
                        </div>
                      )
                    )}
                  </div>
                </div>
              )
            )}
          </div>

          {error && (
            <div className="rise mt-4 rounded-xl border border-clay/30 bg-clay/10 px-4 py-3 text-sm text-clay">
              {error}
            </div>
          )}
        </div>
      </main>

      <footer className="border-t border-ink/10 bg-porcelain/95 backdrop-blur">
        <div className="mx-auto w-full max-w-3xl px-5 py-4">
          <div className="flex items-end gap-2 rounded-2xl border border-ink/15 bg-white p-2 shadow-sm focus-within:border-evergreen/50">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              rows={1}
              placeholder={listening ? "Listening…" : "Describe your refund request…"}
              className="max-h-32 flex-1 resize-none bg-transparent px-2 py-2 text-[15px] outline-none placeholder:text-ink/55"
            />
            <button
              onClick={toggleMic}
              title={listening ? "Stop listening" : "Speak your request"}
              aria-label={listening ? "Stop listening" : "Speak your request"}
              aria-pressed={listening}
              className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl transition ${
                listening
                  ? "mic-live bg-clay text-white"
                  : "bg-porcelain-deep text-ink/60 hover:text-ink"
              }`}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z" />
                <path d="M19 11a7 7 0 0 1-14 0H3a9 9 0 0 0 8 8.94V23h2v-3.06A9 9 0 0 0 21 11h-2Z" />
              </svg>
            </button>
            <button
              onClick={() => send()}
              disabled={busy || !input.trim()}
              aria-label="Send message" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-evergreen text-porcelain transition hover:bg-evergreen-bright disabled:cursor-not-allowed disabled:opacity-35"
              title="Send"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <path d="M3.4 20.4 20.85 12 3.4 3.6l-.01 6.53L15 12 3.39 13.87l.01 6.53Z" />
              </svg>
            </button>
          </div>
          <p className="mt-2 text-center text-[11px] text-ink/55">
            Demo store - refund decisions are made by a deterministic policy engine, not the model.
          </p>
        </div>
      </footer>
    </div>
  );
}
