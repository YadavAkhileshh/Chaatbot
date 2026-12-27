"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Check,
  AlertTriangle,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
  Truck,
  X,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SafetyReceipt } from "@/components/SafetyReceipt";
import {
  API_BASE,
  apiFetch,
  createDemoToken,
  formatAllergenText,
  getToken,
  readSseStream,
  type CartData,
  type NegotiationOption,
  type OrderData,
  type TraceStep,
  type UserProfile,
} from "@/lib/api";
import { useVoice } from "./useVoice";

const IDEAS = [
  "Something spicy under ₹300 in 30 minutes",
  "A light dinner under ₹350",
  "Kuch chatpata aur spicy order karo under 300",
  "Order 10 Mysore Masala Dosas for the office",
];

const STEP_LABELS: Record<string, string> = {
  search_restaurants: "Searched safe restaurants",
  get_menu: "Checked filtered menu",
  add_to_cart: "Updated your cart",
  view_cart: "Checked cart & safety rules",
  preview_order: "Prepared Safety Receipt & confirmation ID",
  place_order: "Placed verified order",
  track_order: "Tracked live order",
  cancel_order: "Cancelled order",
};

const ORDER_STAGES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

/** Defensive client-side markdown strip so raw * or ** never show up in chat. */
function stripMarkdown(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line
        .trim()
        .replace(/^#{1,6}\s+/, "")
        .replace(/^(?:[-*•]\s+)+/, "")
        .replace(/^\d+\.\s+/, "")
        .replaceAll("**", "")
        .replaceAll("__", "")
        .replaceAll("`", "")
        .replaceAll("*", "")
        .replace(/\s{2,}/g, " ")
        .trim(),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Build a crisp spoken Safety Receipt reading ONLY checks that passed in code. */
function buildSpokenReceipt(preview: CartData): string {
  const itemsText = preview.items
    .map((i) => `${i.quantity} ${i.name}`)
    .join(", ");
  const passedChecks = (preview.safety_checks || [])
    .filter((c) => c.passed && (c.key === "allergens" || c.key === "diet"))
    .map((c) => c.label.toLowerCase().replace("100% ", "").replace("no allergen restrictions", ""))
    .filter(Boolean);
  const checksPart = passedChecks.length ? `, ${passedChecks.join(", ")}` : "";
  const highVal = preview.needs_high_value_confirmation
    ? " This is above 2,000 rupees, so I'll ask you to confirm twice."
    : "";
  return `${itemsText}${checksPart}, ${preview.total} rupees.${highVal} Shall I order?`;
}

type Msg =
  | { id: string; who: "you"; text: string }
  | { id: string; who: "genie"; text: string }
  | { id: string; who: "step"; step: TraceStep }
  | { id: string; who: "negotiation"; items: NegotiationOption[]; reason?: string };

export default function Home() {
  const [token, setTokenState] = useState("");
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [cart, setCart] = useState<CartData>({ items: [], total: 0 });
  const [activeOrder, setActiveOrder] = useState<OrderData | null>(null);
  const [activeBudget, setActiveBudget] = useState<number | null>(null);
  const [activeEta, setActiveEta] = useState<number | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const endRef = useRef<HTMLDivElement>(null);
  const msgSeqRef = useRef(0);
  const nextId = (prefix: string) => {
    msgSeqRef.current += 1;
    return `${prefix}-${msgSeqRef.current}`;
  };

  const ensureAuth = useCallback(async (): Promise<string> => {
    let auth = token || getToken();
    if (!auth) {
      auth = await createDemoToken();
      window.dispatchEvent(new Event("twiggy-auth"));
    }
    setTokenState(auth);
    return auth;
  }, [token]);

  const loadSession = useCallback(async (auth: string) => {
    try {
      const [p, c] = await Promise.all([
        apiFetch<UserProfile>("/api/me", { token: auth }),
        apiFetch<CartData>("/api/cart", { token: auth }),
      ]);
      setProfile(p);
      setCart(c);
    } catch {
      // Token may be expired or backend down; will re-issue on send
    }
  }, []);

  useEffect(() => {
    let active = true;
    const existing = getToken();
    if (!existing) return;
    // Start a fresh chat session on page refresh so stale conversation caps never persist
    apiFetch("/api/chat/reset", { method: "POST", token: existing }).catch(() => {});
    Promise.all([
      apiFetch<UserProfile>("/api/me", { token: existing }),
      apiFetch<CartData>("/api/cart", { token: existing }),
    ])
      .then(([p, c]) => {
        if (!active) return;
        setTokenState(existing);
        setProfile(p);
        setCart(c);
      })
      .catch(() => {
        // Token may be expired or backend down; will re-issue on send
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [messages, busy]);

  // Live SSE order tracking (G3)
  const activeOrderId = activeOrder?.order_id;
  const activeOrderStatus = activeOrder?.status;
  useEffect(() => {
    if (!activeOrderId || !token) return;
    if (activeOrderStatus === "DELIVERED" || activeOrderStatus === "CANCELLED") return;
    const ctrl = new AbortController();

    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/orders/${activeOrderId}/stream`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: ctrl.signal,
        });
        await readSseStream(res, (event, data) => {
          if (event === "status") {
            setActiveOrder(data as unknown as OrderData);
          }
        });
      } catch {
        // Ignore abort on unmount
      }
    })();

    return () => ctrl.abort();
  }, [activeOrderId, activeOrderStatus, token]);

  const voice = useVoice((transcript) => {
    // Put transcript in the input box so the user can review/edit before sending (prevents misheard orders)
    setInput(transcript);
  }, ensureAuth);

  async function refreshCart(auth: string, budgetCap?: number | null, etaCap?: number | null) {
    const params = new URLSearchParams();
    if (budgetCap != null) params.set("max_budget", String(budgetCap));
    if (etaCap != null) params.set("max_eta", String(etaCap));
    const qs = params.toString();
    try {
      const updated = await apiFetch<CartData>(`/api/cart${qs ? `?${qs}` : ""}`, { token: auth });
      setCart((prev) => ({
        ...updated,
        confirmation_id: prev.confirmation_id && updated.items.length ? prev.confirmation_id : undefined,
      }));
    } catch {
      // Keep current cart UI
    }
  }

  async function send(text: string, override?: { max_budget?: number; max_eta?: number }) {
    const message = text.trim();
    if (!message || busy) return;
    setInput("");
    setBusy(true);

    const uid = nextId("u");
    const genieId = nextId("g");
    setMessages((old) => [...old, { id: uid, who: "you", text: message }]);

    try {
      const auth = await ensureAuth();
      if (!profile) void loadSession(auth);

      const res = await fetch(`${API_BASE}/api/chat/stream`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${auth}`,
        },
        body: JSON.stringify({
          message,
          ...(override?.max_budget != null ? { max_budget: override.max_budget } : {}),
          ...(override?.max_eta != null ? { max_eta: override.max_eta } : {}),
        }),
      });

      if (!res.ok) throw new Error(`Backend returned ${res.status}`);

      let streamedText = "";
      let nextBudget = activeBudget;
      let nextEta = activeEta;
      let previewSpoken: string | null = null;

      await readSseStream(res, (event, data) => {
        if (event === "step") {
          const step = data as unknown as TraceStep;
          setMessages((old) => [
            ...old,
            { id: nextId("s"), who: "step", step },
          ]);
        } else if (event === "negotiation") {
          const items = (data.items as NegotiationOption[]) || [];
          if (items.length) {
            setMessages((old) => [
              ...old,
              {
                id: nextId("n"),
                who: "negotiation",
                items,
                reason: data.blocked_reason as string | undefined,
              },
            ]);
          }
        } else if (event === "cart") {
          setCart(data as unknown as CartData);
        } else if (event === "preview") {
          const p = data as unknown as CartData;
          setCart(p);
          previewSpoken = buildSpokenReceipt(p);
        } else if (event === "order") {
          const ord = data as unknown as OrderData;
          setActiveOrder(ord);
          setCart({ items: [], total: 0 });
        } else if (event === "text") {
          const delta = (data.delta as string) || "";
          streamedText += delta;
          setMessages((old) => {
            const exists = old.some((m) => m.id === genieId);
            if (!exists) return [...old, { id: genieId, who: "genie", text: streamedText }];
            return old.map((m) =>
              m.id === genieId ? { ...m, text: streamedText } : m,
            );
          });
        } else if (event === "done") {
          const reply = (data.reply as string) || streamedText;
          nextBudget = (data.active_budget as number | null) ?? null;
          nextEta = (data.active_eta as number | null) ?? null;
          setActiveBudget(nextBudget);
          setActiveEta(nextEta);
          if (reply) {
            setMessages((old) => {
              const exists = old.some((m) => m.id === genieId);
              if (!exists) return [...old, { id: genieId, who: "genie", text: reply }];
              return old.map((m) => (m.id === genieId ? { ...m, text: reply } : m));
            });
            voice.speak(previewSpoken || reply);
          }
        } else if (event === "error") {
          const msg = (data.error as string) || "Something went wrong.";
          setMessages((old) => [
            ...old,
            { id: genieId, who: "genie", text: msg },
          ]);
        }
      });

      await refreshCart(auth, nextBudget, nextEta);
    } catch {
      setMessages((old) => [
        ...old,
        {
          id: genieId,
          who: "genie",
          text: "I couldn't reach the kitchen. Check that the backend is running on port 8000, then try again.",
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function resetChat() {
    if (token) {
      await apiFetch("/api/chat/reset", { method: "POST", token }).catch(() => {});
      await apiFetch("/api/cart", { method: "DELETE", token }).catch(() => {});
    }
    setMessages([]);
    setCart({ items: [], total: 0 });
    setActiveBudget(null);
    setActiveEta(null);
  }

  const lastGenie = [...messages].reverse().find((m) => m.who === "genie");
  const askYes =
    lastGenie?.who === "genie" &&
    (lastGenie.text.includes("Reply yes to place") ||
      lastGenie.text.includes("Reply yes again to confirm"));

  const stageIdx = activeOrder ? ORDER_STAGES.indexOf(activeOrder.status) : -1;

  async function clearCartOnly() {
    if (token) {
      await apiFetch("/api/cart", { method: "DELETE", token }).catch(() => {});
    }
    setCart({ items: [], total: 0 });
  }

  return (
    <main className="mx-auto grid max-w-6xl gap-5 overflow-x-hidden p-3 sm:p-4 md:grid-cols-[1fr_330px] md:gap-6 md:p-6">
      <section className="flex h-[70vh] min-h-[420px] min-w-0 flex-col rounded-2xl border border-[#E8DEC9] bg-[#FFFCF7] p-3.5 shadow-[0_10px_30px_-20px_rgba(35,31,28,0.22)] sm:rounded-3xl sm:p-4 md:h-[calc(100vh-112px)] md:min-h-[560px] md:p-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#EFE6D6] pb-3.5">
          <div>
            <h1 className="font-heading text-2xl font-bold tracking-tight text-[#231F1C]">
              Chat with Chaatbot
            </h1>
            <div className="mt-1 inline-flex flex-wrap items-center gap-1.5 rounded-full border border-[#E8DEC9] bg-[#FAF5EC] px-2.5 py-0.5 text-xs font-medium text-[#231F1C]">
              {profile ? (
                <>
                  <span>
                    Ordering as{" "}
                    <strong>
                      {profile.diet === "veg"
                        ? "vegetarian"
                        : profile.diet === "nonveg"
                          ? "non-veg"
                          : profile.diet}
                    </strong>
                    , <strong>{formatAllergenText(profile.allergens)}</strong>, {profile.city} (₹{profile.budget})
                  </span>
                </>
              ) : (
                <span>
                  Demo profile: <strong>vegetarian</strong>, <strong>no peanuts</strong>, Bengaluru (₹500)
                </span>
              )}
              <Link href="/profile" className="font-semibold text-[#C43E22] underline">
                Change
              </Link>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Link
              href="/profile"
              className="rounded-full border border-[#DCE5DC] bg-white px-2.5 py-1 text-xs font-semibold hover:bg-[#E8F1E8]"
            >
              Edit profile
            </Link>
            <Button
              variant="outline"
              size="sm"
              onClick={voice.toggleMute}
              title={voice.muted ? "Unmute Chaatbot voice" : "Mute Chaatbot voice"}
              className="h-7 rounded-full px-2"
            >
              {voice.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </Button>
            {messages.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={resetChat}
                className="h-7 rounded-full px-2.5 text-xs"
              >
                <RotateCcw className="mr-1 h-3 w-3" /> New chat
              </Button>
            )}
          </div>
        </div>

        {/* Live Order Tracker (G3) */}
        {activeOrder && (
          <div className="mb-3 rounded-xl border border-[#BFE0CD] bg-[#EEF8F2] p-3">
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#256B45]">
              <span className="flex items-center gap-1.5">
                <Truck className="h-4 w-4" />
                Live Order: {activeOrder.status.replaceAll("_", " ")}
              </span>
              <span className="font-mono text-[11px] text-[#1F2A24]/70">
                #{activeOrder.order_id.slice(0, 8)} • ₹{activeOrder.total}
              </span>
            </div>
            <div className="mt-2 grid grid-cols-5 gap-1">
              {ORDER_STAGES.map((stage, i) => (
                <div key={stage} className="text-center">
                  <div
                    className={`h-1.5 rounded-full transition-colors ${
                      i <= stageIdx ? "bg-[#256B45]" : "bg-[#CFE0D5]"
                    }`}
                  />
                  <span className="mt-1 block truncate text-[9px] font-medium text-[#1F2A24]/70">
                    {stage.replaceAll("_", " ")}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Messages */}
        <div className="flex-1 space-y-3 overflow-y-auto pr-1" aria-live="polite">
          {messages.length === 0 && (
            <div className="py-6">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[#CBE0D1] bg-[#EDF6F0] px-3 py-1 text-xs font-semibold text-[#216142]">
                <Sparkles className="h-3.5 w-3.5" /> Allergy, diet &amp; budget checked before you order
              </div>
              <h2 className="mt-4 font-heading text-4xl font-bold tracking-tight text-[#231F1C] md:text-[42px]">
                Order food that respects your allergies
              </h2>
              <p className="mt-2 max-w-lg text-sm leading-relaxed text-[#5E544B]">
                Ask in English or Hinglish. You see every safety check on your receipt, and nothing is placed until you say yes.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                {IDEAS.map((idea) => (
                  <Button
                    key={idea}
                    variant="outline"
                    className="rounded-full border-[#E2D6BF] bg-[#FAF5EC] text-xs font-medium text-[#231F1C] hover:border-[#C43E22] hover:bg-[#FCECE7] hover:text-[#C43E22]"
                    onClick={() => void send(idea)}
                  >
                    {idea}
                  </Button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => {
            if (m.who === "step") {
              const isOpen = expandedSteps[m.id];
              return (
                <div key={m.id} className="text-xs">
                  <button
                    onClick={() =>
                      setExpandedSteps((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                    }
                    className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium transition ${
                      m.step.error
                        ? "border-[#F1C5BE] bg-[#FEECE9] text-[#C8321F]"
                        : "border-[#D0E6D9] bg-[#F1F9F4] text-[#256B45]"
                    }`}
                  >
                    {m.step.error ? (
                      <AlertTriangle className="h-3 w-3" />
                    ) : (
                      <Check className="h-3 w-3" />
                    )}
                    <span>{STEP_LABELS[m.step.tool] || m.step.tool}</span>
                    {m.step.error && <span className="font-bold">(blocked)</span>}
                    {isOpen ? (
                      <ChevronUp className="h-3 w-3 opacity-60" />
                    ) : (
                      <ChevronDown className="h-3 w-3 opacity-60" />
                    )}
                  </button>
                  {isOpen && (
                    <pre className="mt-1 max-w-full overflow-x-auto rounded-lg bg-[#1F2A24] p-2 font-mono text-[10px] text-[#E6F4EC]">
                      {JSON.stringify(m.step, null, 2)}
                    </pre>
                  )}
                </div>
              );
            }

            if (m.who === "negotiation") {
              return (
                <div
                  key={m.id}
                  className="max-w-[92%] rounded-2xl border border-[#F2B02C]/60 bg-[#FFFBF0] p-3.5 text-sm"
                >
                  <p className="text-xs font-bold uppercase tracking-wider text-[#9A6E09]">
                    Honest Negotiator — diet & allergies stay locked
                  </p>
                  {m.reason && (
                    <p className="mt-1 text-xs text-[#1F2A24]/75">{m.reason}</p>
                  )}
                  <div className="mt-2.5 space-y-2">
                    {m.items.map((opt, idx) => (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EFE2BD] bg-white px-3 py-2"
                      >
                        <p className="text-xs font-medium text-[#1F2A24]">
                          {opt.message}
                        </p>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => {
                            if (opt.constraint === "max_price") {
                              void send(
                                `Okay, allow ₹${opt.new_value} and preview ${opt.dish_name} from ${opt.restaurant_name}`,
                                { max_budget: opt.new_value },
                              );
                            } else if (opt.constraint === "max_eta") {
                              void send(
                                `Okay, allow ${opt.new_value} minutes and preview ${opt.dish_name} from ${opt.restaurant_name}`,
                                { max_eta: opt.new_value },
                              );
                            } else {
                              void send(
                                `Okay, go with ${opt.dish_name} from ${opt.restaurant_name} (₹${opt.price}, ${opt.eta_minutes} min)`,
                                { max_budget: opt.price, max_eta: opt.eta_minutes },
                              );
                            }
                          }}
                          className="h-7 rounded-full border-[#F2B02C] text-[11px] font-semibold text-[#805C0A] hover:bg-[#FFF6DA]"
                        >
                          Accept change
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              );
            }

            return (
              <div
                key={m.id}
                className={`w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  m.who === "you"
                    ? "ml-auto rounded-br-sm bg-[#C43E22] text-[#FFFCF7] shadow-xs"
                    : "rounded-bl-sm border border-[#E8DEC9] bg-[#FAF5EC] text-[#231F1C]"
                }`}
              >
                {m.who === "genie" ? stripMarkdown(m.text) : m.text}
              </div>
            );
          })}

          {busy && (
            <p className="animate-pulse text-xs font-medium text-[#256B45]">
              Chaatbot is checking menus & safety rules…
            </p>
          )}
          <div ref={endRef} />
        </div>

        {/* Voice error banner (inline, no alert!) */}
        {voice.error && (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-[#F2B02C]/60 bg-[#FFF8E6] px-3 py-2 text-xs text-[#805C0A]">
            <span>{voice.error}</span>
            <button onClick={voice.clearError} aria-label="Dismiss voice notice">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Confirmation quick button */}
        {askYes && !busy && (
          <div className="mt-2 flex gap-2">
            <Button
              className="flex-1 bg-[#256B45] hover:bg-[#1c5435]"
              onClick={() => void send("yes")}
            >
              {lastGenie?.text.includes("again")
                ? "Yes, confirm order above ₹2,000"
                : "Yes, place my order"}
            </Button>
            <Button
              variant="outline"
              onClick={() => void send("no")}
            >
              Cancel
            </Button>
          </div>
        )}

        {/* Composer */}
        <div className="mt-3 flex gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={voice.listen}
            disabled={busy || voice.transcribing}
            title={
              voice.listening
                ? "Tap to stop recording and transcribe"
                : "Speak your order (powered by Whisper + Gemini fallback)"
            }
            className={`h-11 shrink-0 rounded-xl px-3 ${
              voice.listening
                ? "border-[#C43E22] bg-[#FCECE7] text-[#C43E22]"
                : "border-[#E8DEC9] bg-white"
            }`}
          >
            {voice.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            {voice.transcribing && (
              <span className="ml-1.5 text-xs font-medium">Transcribing…</span>
            )}
            {voice.listening && (
              <span className="ml-1.5 font-mono text-xs font-semibold">
                Stop 0:{String(voice.seconds).padStart(2, "0")}
              </span>
            )}
          </Button>
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void send(input)}
            aria-label="Your message"
            placeholder="Try: 'spicy veg under 300 in 30 min' or 'kuch light order karo'"
            className="h-11 rounded-xl bg-white"
          />
          <Button
            aria-label="Send"
            disabled={busy || !input.trim()}
            onClick={() => void send(input)}
            className="h-11 rounded-xl bg-[#C43E22] px-4 text-[#FFFCF7] hover:bg-[#A63219]"
          >
            <Send className="h-4 w-4" />
          </Button>
        </div>
      </section>

      <SafetyReceipt
        cart={cart}
        activeBudget={activeBudget}
        activeEta={activeEta}
        onClearCart={() => void clearCartOnly()}
      />
    </main>
  );
}
