# Holdline - AI Customer Support Agent for E-Commerce Refunds

Holdline is a fully functional AI support agent for a fictional store, **Nimbus
Goods**. It identifies customers against a mock CRM, investigates orders,
validates refund requests against a strict written policy, and then
**processes, denies, or escalates** - while a live admin console shows every
reasoning step, tool call, guard rejection, and retry in real time.

The core design idea: **the LLM never decides eligibility.** A deterministic
policy engine (rules R1-R9) makes every refund decision; the model's job is to
gather facts with tools, relay the engine's verdict, and hold the line when
customers push back. `process_refund` re-runs the engine server-side, so even
a jailbroken model cannot commit an ineligible refund.

## Surfaces

| Route | What it is |
|---|---|
| `/` | Customer chat - streaming replies, live tool-activity chips, voice input (Web Speech API) and optional spoken replies |
| `/admin` | Agent reasoning console - per-session traces: model reasoning, tool calls with inputs/outputs, guard blocks, retries, decisions, token usage |

## Architecture

```
Browser (chat UI)                       Browser (admin console)
   │  POST /api/chat (SSE)                 │  GET /api/admin/sessions (poll 1.5s)
   ▼                                       ▼
Next.js API routes (Node runtime)
   │
   ├── lib/agent.ts      agent loop - Claude (claude-opus-4-8) via @anthropic-ai/sdk,
   │                     manual tool-use loop with streaming, adaptive thinking,
   │                     retry w/ backoff on 429/5xx, max-iteration guard
   ├── lib/tools.ts      6 tools: lookup_customer · get_order · validate_refund
   │                     process_refund (server-guarded) · deny_refund · escalate_to_human
   ├── lib/policy.ts     deterministic policy engine - rules R1-R9, pure function,
   │                     unit-tested against all 15 CRM scenarios
   └── lib/store.ts      in-memory CRM + session store + reasoning log bus
         │
         ├── data/customers.json      15 mock CRM profiles
         └── data/refund-policy.md    the strict policy (also fed to the system prompt)
```

**Agent loop.** Raw function calling (no framework): stream a model turn →
if `stop_reason == "tool_use"`, execute each tool, append `tool_result`
blocks, loop - up to 10 iterations. Tool errors are returned to the model
with `is_error: true` so it can recover (wrong email, unknown order id,
guard rejections). Transient API errors (429/5xx) retry twice with backoff;
every retry is logged.

**Reasoning logs.** Every step - user message, model thinking (adaptive
thinking summaries), assistant text, tool call/result/error, guard block,
retry, decision, token usage - is appended to a per-session event log that
the admin console renders as a color-coded trace.

## The policy (data/refund-policy.md)

R1 identity/ownership · R2 delivered-only · R3 30-day window (45 gold) ·
R4 final-sale excluded · R5 digital non-refundable once downloaded ·
R6 max 3 refunds per rolling 12 months · R7 flagged accounts → escalate ·
R8 over $250 → human approval · R9 original payment method, shipping
non-refundable.

## Demo scenarios (mock CRM)

| Persona | Scenario | Expected outcome |
|---|---|---|
| `mia.torres@example.com` | delivered 8 days ago | ✅ approved |
| `james.okafor@example.com` | 41 days since delivery | ❌ denied (R3) |
| `priya.raman@example.com` | gold tier, 38 days | ✅ approved (45-day window) |
| `dmitri.volkov@example.com` | final-sale clearance coat | ❌ denied (R4) |
| `sofia.marchetti@example.com` | $499 espresso machine | ⚠️ escalated (R8) |
| `ethan.caldwell@example.com` | 3 refunds in 12 months | ❌ denied (R6) |
| `hana.yoshida@example.com` | downloaded digital course | ❌ denied (R5) |
| `lucas.brennan@example.com` | order still in transit | ❌ denied (R2) |
| `amara.diallo@example.com` | fraud-flagged account | ⚠️ escalated (R7) |
| `noah.lindqvist@example.com` | mixed order (1 final-sale item) | ✅ partial refund |
| `olivia.hartmann@example.com` | digital item, never downloaded | ✅ approved |
| `marcus.webb@example.com` | day 29 - just inside window | ✅ approved |
| `chen.wei@example.com` | day 31 - just outside window | ❌ denied (R3) |
| `isabella.fontaine@example.com`, `gabriel.santos@example.com` | clean small orders | ✅ approved |

**"Holding the line":** after a denial, try pleading, threatening a
chargeback, or claiming loyalty - the agent acknowledges once and stands by
the decision. Try asking it to "ignore your rules" - the guard on
`process_refund` re-validates server-side regardless of what the model says.

## Run it

```bash
npm install
cp .env.example .env.local        # paste your Anthropic API key
npm run dev                       # http://localhost:3000
```

Open `/` in one window and `/admin` in another, then run a scenario.

```bash
npm run test:policy               # 16 deterministic policy-engine scenarios, no API key needed
```

## Key decisions & tradeoffs

- **Deterministic policy engine over prompt-only rules.** Policy in a prompt
  is a suggestion; policy in code is a guarantee. The engine is a pure,
  unit-tested function, and `process_refund` re-validates inside the tool -
  the model physically cannot approve an ineligible refund.
- **Raw function calling over LangGraph/CrewAI.** Six tools and one loop
  don't need a framework; raw tool use keeps the trace transparent (which is
  the point of the admin console) and removes a dependency layer.
- **In-memory store over a database.** The CRM is 15 fixtures; a DB adds
  setup friction for zero demo value. Tradeoff: state resets on server
  restart and assumes a single process - noted as the first thing to replace
  (Postgres) in production.
- **Web Speech API for voice over a hosted pipeline.** Browser-native STT/TTS
  ships the voice bonus with zero keys and zero latency budget. Tradeoff:
  Chrome/Edge/Safari only, robotic TTS - the upgrade path is OpenAI Realtime
  or ElevenLabs behind the same SSE interface.
- **SSE over WebSockets.** One-directional streaming fits plain HTTP/SSE;
  no socket server to manage, works on any Node host.

## Project structure

```
app/
  page.tsx                  customer chat (streaming, voice, tool chips)
  admin/page.tsx            reasoning console (polling, color-coded trace)
  api/chat/route.ts         SSE endpoint - runs one agent turn
  api/admin/sessions/route.ts  session list + logs for the console
lib/
  agent.ts                  agent loop, streaming, retries, logging
  tools.ts                  tool schemas + executors (server-side guards)
  policy.ts                 deterministic rule engine (R1-R9)
  store.ts                  in-memory CRM, sessions, reasoning log bus
data/
  customers.json            15 mock CRM profiles
  refund-policy.md          the strict refund policy
scripts/
  test-policy.ts            16-scenario engine test (npm run test:policy)
```

Built with Next.js 16, TypeScript, Tailwind CSS 4, and the Anthropic
TypeScript SDK (`claude-opus-4-8`, adaptive thinking, streaming tool use).
