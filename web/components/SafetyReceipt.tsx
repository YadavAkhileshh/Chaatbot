"use client";

import { CheckCircle2, Clock, ShieldCheck, XCircle, Lock, Trash2 } from "lucide-react";
import type { CartData } from "@/lib/api";

interface Props {
  cart: CartData;
  activeBudget?: number | null;
  activeEta?: number | null;
  onClearCart?: () => void;
}

export function SafetyReceipt({ cart, activeBudget, activeEta, onClearCart }: Props) {
  const checks = cart.safety_checks || [];
  const allPassed = checks.length > 0 && checks.every((c) => c.passed);

  return (
    <aside className="h-fit overflow-hidden rounded-2xl border border-[#E8DEC9] border-t-4 border-t-[#D9911E] bg-[#FFFCF7] shadow-[0_8px_24px_-16px_rgba(35,31,28,0.22)]">
      <div className="border-b border-dashed border-[#E2D4B8] bg-[#FFF8EB] px-5 py-4">
        <div className="flex items-center justify-between">
          <h2 className="font-heading text-xl font-bold tracking-tight text-[#231F1C]">
            Safety Receipt
          </h2>
          {cart.items.length > 0 && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                allPassed
                  ? "bg-[#E6F4EC] text-[#256B45]"
                  : "bg-[#FEECE9] text-[#C8321F]"
              }`}
            >
              <ShieldCheck className="h-3 w-3" />
              {allPassed ? "Verified" : "Check"}
            </span>
          )}
        </div>
        {cart.restaurant_name && (
          <p className="mt-0.5 text-xs text-[#1F2A24]/60">
            {cart.restaurant_name}
          </p>
        )}
        {(activeBudget != null || activeEta != null) && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {activeBudget != null && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#1F2A24]/5 px-2 py-0.5 text-[11px] font-semibold text-[#1F2A24]">
                <Lock className="h-2.5 w-2.5" /> Cap ₹{activeBudget}
              </span>
            )}
            {activeEta != null && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#1F2A24]/5 px-2 py-0.5 text-[11px] font-semibold text-[#1F2A24]">
                <Clock className="h-2.5 w-2.5" /> Max {activeEta} min
              </span>
            )}
          </div>
        )}
      </div>

      <div className="px-5 py-4">
        {cart.items.length === 0 ? (
          <p className="text-sm text-[#1F2A24]/60">
            Your cart is empty. Ask Chaatbot for a dish and every safety check will appear right here.
          </p>
        ) : (
          <>
            <div className="space-y-2">
              {cart.items.map((i) => (
                <div
                  key={i.dish_id}
                  className="flex items-start justify-between gap-3 text-sm"
                >
                  <div>
                    <span className="font-medium text-[#1F2A24]">
                      {i.quantity} × {i.name}
                    </span>
                    {i.spice_level != null && (
                      <span className="ml-1.5 text-[11px] text-[#1F2A24]/50">
                        {"🌶".repeat(Math.min(i.spice_level, 3))}
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 font-mono text-sm">
                    ₹{i.price * i.quantity}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-dashed border-[#DCE5DC] pt-3 text-base font-extrabold">
              <span>Total</span>
              <span className="font-mono">₹{cart.total}</span>
            </div>

            {cart.eta_minutes != null && (
              <p className="mt-1 flex items-center gap-1 text-xs text-[#1F2A24]/60">
                <Clock className="h-3 w-3" /> Estimated arrival ~{cart.eta_minutes} min
              </p>
            )}

            {checks.length > 0 && (
              <div className="mt-4 rounded-xl border border-[#DCE6DC] bg-[#F3F8F3] p-3.5">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.12em] text-[#216142]">
                  Guardrails checked by code
                </p>
                <ul className="space-y-1.5">
                  {checks.map((c) => (
                    <li key={c.key} className="flex items-start gap-2 text-xs">
                      {c.passed ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#256B45]" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#C8321F]" />
                      )}
                      <div>
                        <span
                          className={`font-semibold ${
                            c.passed ? "text-[#1F2A24]" : "text-[#C8321F]"
                          }`}
                        >
                          {c.label}
                        </span>
                        <span className="block text-[11px] text-[#1F2A24]/60">
                          {c.detail}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {cart.confirmation_id && (
              <p className="mt-3 truncate rounded-lg bg-[#FFF8E6] px-2.5 py-1.5 font-mono text-[10px] text-[#805C0A]">
                Preview ID: {cart.confirmation_id.slice(0, 12)}… (5 min TTL)
              </p>
            )}

            {onClearCart && (
              <button
                type="button"
                onClick={onClearCart}
                className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#E8DEC9] bg-[#FAF5EC] px-3 py-2 text-xs font-semibold text-[#5E544B] transition hover:border-[#C43E22] hover:bg-[#FCECE7] hover:text-[#C43E22]"
              >
                <Trash2 className="h-3.5 w-3.5" /> Clear cart
              </button>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
