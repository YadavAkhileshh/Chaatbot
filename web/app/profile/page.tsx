"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Package, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ALLERGENS,
  CITIES,
  DIETS,
  apiFetch,
  createDemoToken,
  formatAllergen,
  getToken,
  isDemoSession,
  type City,
  type Diet,
  type OrderData,
  type UserProfile,
} from "@/lib/api";

export default function ProfilePage() {
  const [token, setTokenState] = useState("");
  const [profile, setProfile] = useState<UserProfile>({
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget: 500,
    address: "Indiranagar, Bengaluru",
  });
  const [orders, setOrders] = useState<OrderData[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        let auth = getToken();
        if (!auth) {
          auth = await createDemoToken();
          window.dispatchEvent(new Event("twiggy-auth"));
        }
        setTokenState(auth);
        setDemoMode(isDemoSession());
        const [p, o] = await Promise.all([
          apiFetch<UserProfile>("/api/me", { token: auth }),
          apiFetch<{ orders: OrderData[] }>("/api/orders", { token: auth }),
        ]);
        setProfile(p);
        setOrders(o.orders || []);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load profile");
      }
    })();
  }, []);

  function toggleAllergen(a: string) {
    setSaved(false);
    setProfile((prev) => ({
      ...prev,
      allergens: prev.allergens.includes(a)
        ? prev.allergens.filter((x) => x !== a)
        : [...prev.allergens, a],
    }));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const updated = await apiFetch<UserProfile>("/api/me/profile", {
        method: "PUT",
        token,
        body: {
          diet: profile.diet,
          city: profile.city,
          budget: Number(profile.budget) || 500,
          address: profile.address,
          allergens: profile.allergens,
        },
      });
      setProfile(updated);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save profile");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto grid max-w-4xl gap-6 px-4 py-8 md:grid-cols-[1.2fr_0.8fr]">
      <section className="rounded-3xl border border-[#DCE5DC] bg-white p-6 shadow-sm">
        <div className="mb-3 flex items-center gap-2 text-[#256B45]">
          <ShieldCheck className="h-5 w-5" />
          <span className="text-xs font-bold uppercase tracking-wider">
            Locked safety profile
          </span>
        </div>
        <h1 className="font-heading text-2xl font-bold">Your dining preferences</h1>
        <p className="mt-1 text-sm text-[#1F2A24]/65">
          Every MCP tool call and Chaatbot request enforces these rules on the server before touching your cart.
        </p>
        {demoMode && (
          <p className="mt-3 rounded-xl border border-[#E8DEC9] bg-[#FFF8EB] px-3.5 py-2 text-xs text-[#6B4E12]">
            You are using a temporary guest session.{" "}
            <Link href="/login" className="font-semibold underline hover:text-[#C43E22]">
              Sign up for an account
            </Link>{" "}
            to keep your profile across devices and connect ChatGPT or Claude via OAuth.
          </p>
        )}

        <form onSubmit={handleSave} className="mt-6 space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold">City</label>
              <select
                value={profile.city}
                onChange={(e) => {
                  setSaved(false);
                  setProfile({ ...profile, city: e.target.value as City });
                }}
                className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">Diet</label>
              <select
                value={profile.diet}
                onChange={(e) => {
                  setSaved(false);
                  setProfile({ ...profile, diet: e.target.value as Diet });
                }}
                className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"
              >
                {DIETS.map((d) => (
                  <option key={d.value} value={d.value}>{d.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_140px]">
            <div>
              <label className="mb-1 block text-xs font-semibold">Delivery address</label>
              <Input
                value={profile.address}
                onChange={(e) => {
                  setSaved(false);
                  setProfile({ ...profile, address: e.target.value });
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">Default budget (₹)</label>
              <Input
                type="number"
                min={50}
                value={profile.budget}
                onChange={(e) => {
                  setSaved(false);
                  setProfile({ ...profile, budget: Number(e.target.value) });
                }}
              />
            </div>
          </div>

          <div>
            <label className="mb-2 block text-xs font-semibold">
              Blocked allergens (checked against every dish)
            </label>
            <div className="flex flex-wrap gap-2">
              {ALLERGENS.map((a) => {
                const active = profile.allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                      active
                        ? "border-[#C8321F] bg-[#C8321F] text-white"
                        : "border-[#DCE5DC] bg-[#F8FBF8] text-[#1F2A24]/80 hover:border-[#C8321F]"
                    }`}
                  >
                    {formatAllergen(a)}
                  </button>
                );
              })}
            </div>
          </div>

          {error && (
            <p className="rounded-xl bg-[#FEECE9] px-3 py-2 text-xs text-[#C8321F]">{error}</p>
          )}
          {saved && (
            <p className="flex items-center gap-1.5 rounded-xl bg-[#E6F4EC] px-3 py-2 text-xs font-semibold text-[#256B45]">
              <CheckCircle2 className="h-4 w-4" /> Profile saved and enforced immediately.
            </p>
          )}

          <div className="flex gap-2">
            <Button type="submit" disabled={saving} className="bg-[#256B45] hover:bg-[#1c5435]">
              {saving ? "Saving…" : "Save profile"}
            </Button>
            <Link
              href="/"
              className="inline-flex h-9 items-center rounded-md border border-[#DCE5DC] px-4 text-sm font-medium hover:bg-[#F1F5F1]"
            >
              Back to Chaatbot
            </Link>
          </div>
        </form>
      </section>

      <aside className="rounded-3xl border border-[#DCE5DC] bg-white p-6 shadow-sm">
        <div className="mb-3 flex items-center gap-2 text-[#1F2A24]">
          <Package className="h-5 w-5 text-[#C8321F]" />
          <h2 className="text-lg font-bold">Recent orders</h2>
        </div>
        {orders.length === 0 ? (
          <p className="text-sm text-[#1F2A24]/60">
            No orders yet. Once you order, Chaatbot remembers your usuals here.
          </p>
        ) : (
          <ul className="space-y-3">
            {orders.map((o) => (
              <li
                key={o.order_id}
                className="rounded-xl border border-[#E6ECE6] bg-[#FBFDFB] p-3 text-xs"
              >
                <div className="flex items-center justify-between font-bold">
                  <span className="text-[#256B45]">{o.status.replaceAll("_", " ")}</span>
                  <span className="font-mono">₹{o.total}</span>
                </div>
                <p className="mt-1 text-[#1F2A24]/75">
                  {o.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}
                </p>
                <p className="mt-1 font-mono text-[10px] text-[#1F2A24]/50">
                  #{o.order_id.slice(0, 10)} • ETA {o.eta_minutes}m
                </p>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </main>
  );
}
