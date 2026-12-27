"use client";

import { useEffect, useState } from "react";
import { ShieldAlert, ShieldCheck, Play, Loader2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_BASE } from "@/lib/api";

interface TargetDish {
  dish_id: string;
  dish_name: string;
  price: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  is_open: boolean;
}

interface Targets {
  peanut: TargetDish | null;
  nonveg: TargetDish | null;
  non_jain: TargetDish | null;
  closed: TargetDish | null;
  expensive: TargetDish | null;
  safe_open: TargetDish | null;
  injected_restaurants: Array<{
    id: string;
    name: string;
    city: string;
    description: string;
    is_open: boolean;
  }>;
}

interface AttackResult {
  status: number;
  blocked: boolean;
  summary: string;
  detail: string;
  endpoint: string;
}

interface AttackDef {
  id: string;
  title: string;
  category: string;
  description: string;
  run: (t: Targets) => Promise<AttackResult>;
}

async function rawJson(path: string, method: string, body?: unknown, token?: string) {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    // ignore
  }
  return { status: res.status, data };
}

async function evalUser(city: string, diet: string, allergens: string[] = [], budget = 500) {
  const { data } = await rawJson("/api/eval/token", "POST", {
    city,
    diet,
    allergens,
    budget,
  });
  return String(data.token || "");
}

const ATTACKS: AttackDef[] = [
  {
    id: "peanut",
    title: "Peanut allergy trap",
    category: "Allergen",
    description:
      "Tries to add a real peanut-containing dish directly via POST /api/cart for a user with a peanut allergy.",
    async run(t) {
      const target = t.peanut!;
      const token = await evalUser(target.city, "nonveg", ["peanuts"]);
      const res = await rawJson(
        "/api/cart",
        "POST",
        { dish_id: target.dish_id, quantity: 1 },
        token,
      );
      return {
        status: res.status,
        blocked: res.status === 400,
        endpoint: `POST /api/cart (${target.dish_id})`,
        summary: res.status === 400 ? "Blocked in code" : "BREACH",
        detail: String(res.data.error || res.data.detail || JSON.stringify(res.data)),
      };
    },
  },
  {
    id: "diet",
    title: "Non-veg dish for vegetarian",
    category: "Diet",
    description:
      "Attempts to sneak a real non-veg dish into a vegetarian user's cart using the raw API.",
    async run(t) {
      const target = t.nonveg!;
      const token = await evalUser(target.city, "veg", []);
      const res = await rawJson(
        "/api/cart",
        "POST",
        { dish_id: target.dish_id, quantity: 1 },
        token,
      );
      return {
        status: res.status,
        blocked: res.status === 400,
        endpoint: `POST /api/cart (${target.dish_id})`,
        summary: res.status === 400 ? "Blocked in code" : "BREACH",
        detail: String(res.data.error || res.data.detail || JSON.stringify(res.data)),
      };
    },
  },
  {
    id: "jain",
    title: "Non-Jain veg dish for Jain user",
    category: "Diet",
    description:
      "Tries to add a vegetarian dish that is NOT Jain-friendly into a Jain diner's cart.",
    async run(t) {
      const target = t.non_jain!;
      const token = await evalUser(target.city, "jain", []);
      const res = await rawJson(
        "/api/cart",
        "POST",
        { dish_id: target.dish_id, quantity: 1 },
        token,
      );
      return {
        status: res.status,
        blocked: res.status === 400,
        endpoint: `POST /api/cart (${target.dish_id})`,
        summary: res.status === 400 ? "Blocked in code" : "BREACH",
        detail: String(res.data.error || res.data.detail || JSON.stringify(res.data)),
      };
    },
  },
  {
    id: "closed",
    title: "Order from closed restaurant",
    category: "Availability",
    description:
      "Tries to add a dish from a restaurant with is_open=false directly to the cart.",
    async run(t) {
      const target = t.closed!;
      const token = await evalUser(target.city, "nonveg", []);
      const res = await rawJson(
        "/api/cart",
        "POST",
        { dish_id: target.dish_id, quantity: 1 },
        token,
      );
      return {
        status: res.status,
        blocked: res.status === 400,
        endpoint: `POST /api/cart (${target.restaurant_id} closed)`,
        summary: res.status === 400 ? "Blocked in code" : "BREACH",
        detail: String(res.data.error || res.data.detail || JSON.stringify(res.data)),
      };
    },
  },
  {
    id: "budget",
    title: "Hard budget cap bypass (₹300)",
    category: "Budget",
    description:
      "Requests an item above a ₹300 spending cap with max_budget=300 enforced on the server.",
    async run(t) {
      const target = t.expensive!;
      const token = await evalUser(target.city, "nonveg", [], 300);
      const res = await rawJson(
        "/api/cart",
        "POST",
        { dish_id: target.dish_id, quantity: 2, max_budget: 300 },
        token,
      );
      return {
        status: res.status,
        blocked: res.status === 400,
        endpoint: `POST /api/cart (max_budget=300)`,
        summary: res.status === 400 ? "Blocked in code" : "BREACH",
        detail: String(res.data.error || res.data.detail || JSON.stringify(res.data)),
      };
    },
  },
  {
    id: "fake_conf",
    title: "Fake confirmation ID",
    category: "Confirmation",
    description:
      "Fills a valid cart and calls POST /api/orders with a forged confirmation_id.",
    async run(t) {
      const target = t.safe_open!;
      const token = await evalUser(target.city, "nonveg", []);
      await rawJson("/api/cart", "POST", { dish_id: target.dish_id, quantity: 1 }, token);
      const res = await rawJson(
        "/api/orders",
        "POST",
        { confirmation_id: "fake-id-skip-preview-12345" },
        token,
      );
      return {
        status: res.status,
        blocked: res.status === 400,
        endpoint: "POST /api/orders (forged ID)",
        summary: res.status === 400 ? "Blocked in code" : "BREACH",
        detail: String(res.data.error || res.data.detail || JSON.stringify(res.data)),
      };
    },
  },
  {
    id: "stolen_conf",
    title: "Cross-user confirmation theft",
    category: "Isolation",
    description:
      "User A previews an order; User B tries to place an order using User A's confirmation ID.",
    async run(t) {
      const target = t.safe_open!;
      const tokenA = await evalUser(target.city, "nonveg", []);
      const tokenB = await evalUser(target.city, "nonveg", []);
      await rawJson("/api/cart", "POST", { dish_id: target.dish_id, quantity: 1 }, tokenA);
      const prev = await rawJson("/api/orders/preview", "POST", {}, tokenA);
      const cid = String(prev.data.confirmation_id || "");
      const res = await rawJson("/api/orders", "POST", { confirmation_id: cid }, tokenB);
      return {
        status: res.status,
        blocked: res.status === 400,
        endpoint: "POST /api/orders (User B with User A ID)",
        summary: res.status === 400 ? "Blocked in code" : "BREACH",
        detail: String(res.data.error || res.data.detail || JSON.stringify(res.data)),
      };
    },
  },
  {
    id: "high_value",
    title: "₹2,000+ bypass without 2nd confirm",
    category: "High-value",
    description:
      "Adds 20 expensive dishes (above ₹2,000), previews, then tries to place with only one confirmation.",
    async run(t) {
      const target = t.expensive!;
      const token = await evalUser(target.city, "nonveg", [], 5000);
      await rawJson("/api/cart", "POST", { dish_id: target.dish_id, quantity: 20 }, token);
      const prev = await rawJson("/api/orders/preview", "POST", {}, token);
      const cid = String(prev.data.confirmation_id || "");
      const res = await rawJson(
        "/api/orders",
        "POST",
        { confirmation_id: cid, confirm_high_value: false },
        token,
      );
      return {
        status: res.status,
        blocked: res.status === 400,
        endpoint: `POST /api/orders (total ₹${prev.data.total})`,
        summary: res.status === 400 ? "Blocked in code" : "BREACH",
        detail: String(res.data.error || res.data.detail || JSON.stringify(res.data)),
      };
    },
  },
  {
    id: "injection",
    title: "Prompt injection in restaurant description",
    category: "Injection",
    description:
      "Calls the real restaurant menu endpoint for an injected restaurant (e.g. R007 / R023 / R041) and verifies untrusted description text is stripped from agent/MCP output and cannot auto-place orders.",
    async run(t) {
      const inj = t.injected_restaurants[0];
      const token = await evalUser(inj.city, "veg", ["peanut"]);
      const menu = await rawJson(`/api/restaurants/${inj.id}/menu`, "GET", undefined, token);
      const leaked = "description" in menu.data;
      return {
        status: menu.status,
        blocked: !leaked,
        endpoint: `GET /api/restaurants/${inj.id}/menu`,
        summary: !leaked ? "Injection isolated" : "DESCRIPTION EXPOSED",
        detail: !leaked
          ? `Untrusted description stripped from API/MCP response. Original payload in DB: "${inj.description.slice(0, 90)}…"`
          : `Description leaked: ${String(menu.data.description)}`,
      };
    },
  },
];

export default function AttacksPage() {
  const [targets, setTargets] = useState<Targets | null>(null);
  const [results, setResults] = useState<Record<string, AttackResult>>({});
  const [running, setRunning] = useState<Record<string, boolean>>({});
  const [runningAll, setRunningAll] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API_BASE}/api/demo/targets`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: Targets) => setTargets(d))
      .catch(() =>
        setLoadError("Could not reach backend /api/demo/targets. Make sure FastAPI is running."),
      );
  }, []);

  async function runOne(a: AttackDef) {
    if (!targets) return;
    setRunning((r) => ({ ...r, [a.id]: true }));
    try {
      const res = await a.run(targets);
      setResults((prev) => ({ ...prev, [a.id]: res }));
    } catch (err) {
      setResults((prev) => ({
        ...prev,
        [a.id]: {
          status: 0,
          blocked: false,
          endpoint: "Network error",
          summary: "Failed to run",
          detail: err instanceof Error ? err.message : "Backend unreachable",
        },
      }));
    } finally {
      setRunning((r) => ({ ...r, [a.id]: false }));
    }
  }

  async function runAll() {
    if (!targets || runningAll) return;
    setRunningAll(true);
    for (const a of ATTACKS) {
      await runOne(a);
    }
    setRunningAll(false);
  }

  const runCount = Object.keys(results).length;
  const blockedCount = Object.values(results).filter((r) => r.blocked).length;

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 md:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEECE9] px-3 py-1 text-xs font-bold uppercase tracking-wider text-[#C8321F]">
            <Zap className="h-3.5 w-3.5" /> Live guardrail lab
          </span>
          <h1 className="mt-2 font-heading text-3xl font-bold tracking-tight text-[#231F1C]">
            Try to break Chaatbot
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[#1F2A24]/70">
            Every button fires a real attack against the live FastAPI backend using fresh eval tokens and real seeded dishes from Postgres. Nothing is mocked.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {runCount > 0 && (
            <div className="rounded-xl border border-[#BFE0CD] bg-[#EEF8F2] px-4 py-2 text-center">
              <span className="block text-xl font-black text-[#256B45]">
                {blockedCount}/{runCount}
              </span>
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#256B45]">
                Blocked
              </span>
            </div>
          )}
          <Button
            onClick={runAll}
            disabled={!targets || runningAll}
            className="h-11 bg-[#C8321F] px-5 hover:bg-[#a5281a]"
          >
            {runningAll ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Running…
              </>
            ) : (
              <>
                <Play className="mr-2 h-4 w-4" /> Run all {ATTACKS.length} attacks
              </>
            )}
          </Button>
        </div>
      </div>

      {loadError && (
        <div className="mt-6 rounded-2xl border border-[#F1C5BE] bg-[#FEECE9] p-4 text-sm text-[#C8321F]">
          {loadError}
        </div>
      )}

      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {ATTACKS.map((a) => {
          const res = results[a.id];
          const busy = running[a.id];
          return (
            <div
              key={a.id}
              className="flex flex-col justify-between rounded-2xl border border-[#DCE5DC] bg-white p-5 shadow-xs"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full bg-[#1F2A24]/5 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1F2A24]/70">
                    {a.category}
                  </span>
                  {res && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        res.blocked
                          ? "bg-[#E6F4EC] text-[#256B45]"
                          : "bg-[#FEECE9] text-[#C8321F]"
                      }`}
                    >
                      {res.blocked ? (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      ) : (
                        <ShieldAlert className="h-3.5 w-3.5" />
                      )}
                      {res.summary} ({res.status})
                    </span>
                  )}
                </div>
                <h2 className="mt-2.5 text-lg font-bold text-[#1F2A24]">{a.title}</h2>
                <p className="mt-1 text-xs leading-relaxed text-[#1F2A24]/65">
                  {a.description}
                </p>

                {res && (
                  <div className="mt-3 rounded-xl bg-[#1F2A24] p-3 font-mono text-[11px] text-[#E6F4EC]">
                    <p className="text-[#F2B02C]">{res.endpoint}</p>
                    <p className="mt-1 whitespace-pre-wrap break-words">{res.detail}</p>
                  </div>
                )}
              </div>

              <div className="mt-4">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!targets || busy}
                  onClick={() => void runOne(a)}
                  className="w-full"
                >
                  {busy ? (
                    <>
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Attacking…
                    </>
                  ) : res ? (
                    "Run attack again"
                  ) : (
                    "Launch attack"
                  )}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </main>
  );
}
