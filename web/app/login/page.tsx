"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ALLERGENS,
  CITIES,
  DIETS,
  apiFetch,
  createDemoToken,
  formatAllergen,
  setToken,
  type City,
  type Diet,
} from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [diet, setDiet] = useState<Diet>("veg");
  const [city, setCity] = useState<City>("Bengaluru");
  const [budget, setBudget] = useState(500);
  const [address, setAddress] = useState("Indiranagar, Bengaluru");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(a: string) {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "login") {
        const res = await apiFetch<{ token: string }>("/api/login", {
          method: "POST",
          token: "",
          body: { email, password },
        });
        setToken(res.token, false);
      } else {
        const res = await apiFetch<{ token: string }>("/api/signup", {
          method: "POST",
          token: "",
          body: {
            email,
            password,
            profile: { diet, city, budget: Number(budget) || 500, address, allergens },
          },
        });
        setToken(res.token, false);
      }
      window.dispatchEvent(new Event("twiggy-auth"));
      router.push("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleDemo() {
    setError(null);
    setBusy(true);
    try {
      await createDemoToken();
      window.dispatchEvent(new Event("twiggy-auth"));
      router.push("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start demo");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <div className="rounded-3xl border border-[#DCE5DC] bg-white p-6 shadow-sm md:p-8">
        <div className="mb-5 flex items-center gap-2 text-[#256B45]">
          <ShieldCheck className="h-5 w-5" />
          <span className="text-xs font-bold uppercase tracking-wider">
            Per-user isolated cart & safety rules
          </span>
        </div>

        <h1 className="font-heading text-2xl font-bold text-[#231F1C]">
          {mode === "login" ? "Welcome back" : "Create your dining profile"}
        </h1>
        <p className="mt-1 text-sm text-[#1F2A24]/65">
          {mode === "login"
            ? "Sign in to load your diet, allergies, budget, and past orders."
            : "Every AI order is strictly checked against this profile in code."}
        </p>

        <div className="mt-5 grid grid-cols-2 rounded-xl bg-[#F1F5F1] p-1">
          <button
            type="button"
            onClick={() => setMode("login")}
            className={`rounded-lg py-1.5 text-sm font-semibold transition ${
              mode === "login" ? "bg-white text-[#1F2A24] shadow-xs" : "text-[#1F2A24]/60"
            }`}
          >
            Log in
          </button>
          <button
            type="button"
            onClick={() => setMode("signup")}
            className={`rounded-lg py-1.5 text-sm font-semibold transition ${
              mode === "signup" ? "bg-white text-[#1F2A24] shadow-xs" : "text-[#1F2A24]/60"
            }`}
          >
            Sign up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold">Email</label>
            <Input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold">Password (min 8 chars)</label>
            <Input
              required
              type="password"
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </div>

          {mode === "signup" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold">City</label>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value as City)}
                    className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Diet</label>
                  <select
                    value={diet}
                    onChange={(e) => setDiet(e.target.value as Diet)}
                    className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm"
                  >
                    {DIETS.map((d) => (
                      <option key={d.value} value={d.value}>{d.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-[1fr_110px] gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold">Delivery address</label>
                  <Input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Street / area"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Budget (₹)</label>
                  <Input
                    type="number"
                    min={50}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold">Allergens to block</label>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGENS.map((a) => {
                    const active = allergens.includes(a);
                    return (
                      <button
                        type="button"
                        key={a}
                        onClick={() => toggleAllergen(a)}
                        className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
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
            </>
          )}

          {error && (
            <p className="rounded-xl bg-[#FEECE9] px-3 py-2 text-xs font-medium text-[#C8321F]">
              {error}
            </p>
          )}

          <Button
            type="submit"
            disabled={busy}
            className="w-full bg-[#C8321F] hover:bg-[#a5281a]"
          >
            {busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}
          </Button>
        </form>

        <div className="mt-4 border-t border-dashed border-[#DCE5DC] pt-4 text-center">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={handleDemo}
            className="w-full"
          >
            Try instant demo diner (Veg, no Peanut)
          </Button>
        </div>
      </div>
    </main>
  );
}
