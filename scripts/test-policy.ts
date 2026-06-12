/**
 * Deterministic test of the policy engine across all 15 CRM scenarios.
 * Run with: npm run test:policy
 */
import { validateRefund } from "../lib/policy";
import customers from "../data/customers.json";
import type { Customer } from "../lib/types";

const NOW = new Date("2026-06-12T12:00:00Z");

interface Scenario {
  email: string;
  orderId: string;
  itemIds?: string[];
  expect: { eligible: boolean; escalate: boolean; amount?: number; failedRule?: string };
  label: string;
}

const SCENARIOS: Scenario[] = [
  { email: "mia.torres@example.com", orderId: "ORD-1001", expect: { eligible: true, escalate: false, amount: 89.97 }, label: "happy path, 8 days since delivery" },
  { email: "james.okafor@example.com", orderId: "ORD-1002", expect: { eligible: false, escalate: false, failedRule: "R3" }, label: "41 days - outside standard window" },
  { email: "priya.raman@example.com", orderId: "ORD-1003", expect: { eligible: true, escalate: false, amount: 208 }, label: "gold tier, 38 days - inside 45-day window" },
  { email: "dmitri.volkov@example.com", orderId: "ORD-1004", expect: { eligible: false, escalate: false, failedRule: "R4" }, label: "final-sale item" },
  { email: "sofia.marchetti@example.com", orderId: "ORD-1005", expect: { eligible: false, escalate: true, failedRule: "R8" }, label: "$499 - over agent authority, escalate" },
  { email: "ethan.caldwell@example.com", orderId: "ORD-1006", expect: { eligible: false, escalate: false, failedRule: "R6" }, label: "3 refunds in 12 months - cap hit" },
  { email: "hana.yoshida@example.com", orderId: "ORD-1007", expect: { eligible: false, escalate: false, failedRule: "R5" }, label: "digital item already downloaded" },
  { email: "lucas.brennan@example.com", orderId: "ORD-1008", expect: { eligible: false, escalate: false, failedRule: "R2" }, label: "order still in transit" },
  { email: "amara.diallo@example.com", orderId: "ORD-1009", expect: { eligible: false, escalate: true, failedRule: "R7" }, label: "fraud-flagged account - escalate" },
  { email: "noah.lindqvist@example.com", orderId: "ORD-1010", expect: { eligible: true, escalate: false, amount: 36 }, label: "mixed order - partial refund excludes final-sale item" },
  { email: "isabella.fontaine@example.com", orderId: "ORD-1011", expect: { eligible: true, escalate: false, amount: 42 }, label: "happy path, small order" },
  { email: "marcus.webb@example.com", orderId: "ORD-1012", expect: { eligible: true, escalate: false, amount: 168 }, label: "29 days - just inside the window" },
  { email: "chen.wei@example.com", orderId: "ORD-1013", expect: { eligible: false, escalate: false, failedRule: "R3" }, label: "31 days - just outside the window" },
  { email: "olivia.hartmann@example.com", orderId: "ORD-1014", expect: { eligible: true, escalate: false, amount: 35 }, label: "digital item never downloaded" },
  { email: "gabriel.santos@example.com", orderId: "ORD-1015", expect: { eligible: true, escalate: false, amount: 58 }, label: "happy path" },
];

const crm = customers as Customer[];
let failures = 0;

for (const s of SCENARIOS) {
  const customer = crm.find((c) => c.email === s.email)!;
  const order =
    crm.flatMap((c) => c.orders).find((o) => o.id === s.orderId)!;
  const result = validateRefund(customer, order, s.itemIds, NOW);

  const problems: string[] = [];
  if (result.eligible !== s.expect.eligible)
    problems.push(`eligible=${result.eligible}, expected ${s.expect.eligible}`);
  if (result.requiresEscalation !== s.expect.escalate)
    problems.push(`escalate=${result.requiresEscalation}, expected ${s.expect.escalate}`);
  if (s.expect.amount !== undefined && result.eligible && result.refundableAmount !== s.expect.amount)
    problems.push(`amount=$${result.refundableAmount}, expected $${s.expect.amount}`);
  if (s.expect.failedRule) {
    const failed = result.checks.filter((c) => !c.passed).map((c) => c.rule);
    if (!failed.includes(s.expect.failedRule))
      problems.push(`failed rules [${failed.join(",")}] missing ${s.expect.failedRule}`);
  }

  if (problems.length) {
    failures++;
    console.log(`✗ ${s.email} ${s.orderId} - ${s.label}`);
    for (const p of problems) console.log(`    ${p}`);
  } else {
    console.log(`✓ ${s.email.padEnd(34)} ${s.orderId} - ${s.label}`);
  }
}

// Cross-account identity check: Mia asking about James's order must fail R1.
const mia = crm.find((c) => c.email === "mia.torres@example.com")!;
const jamesOrder = crm.flatMap((c) => c.orders).find((o) => o.id === "ORD-1002")!;
const crossCheck = validateRefund(mia, jamesOrder, undefined, NOW);
if (crossCheck.eligible || crossCheck.checks.find((c) => c.rule === "R1" && c.title.includes("ownership"))?.passed) {
  failures++;
  console.log("✗ cross-account check - R1 should fail when the order belongs to someone else");
} else {
  console.log(`✓ ${"cross-account ownership".padEnd(34)} ORD-1002 - R1 blocks another customer's order`);
}

console.log(failures === 0 ? "\nAll 16 policy scenarios passed." : `\n${failures} scenario(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
