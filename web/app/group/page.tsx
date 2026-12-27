"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Users, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CITIES, apiFetch, createDemoToken, getToken, type City } from "@/lib/api";

export default function GroupCreatePage() {
  const router = useRouter();
  const [title, setTitle] = useState("Friday Dinner Table");
  const [city, setCity] = useState<City>("Bengaluru");
  const [strictTable, setStrictTable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      let auth = getToken();
      if (!auth) {
        auth = await createDemoToken();
        window.dispatchEvent(new Event("twiggy-auth"));
      }
      const group = await apiFetch<{ id: string }>("/api/groups", {
        method: "POST",
        token: auth,
        body: {
          title,
          city,
          strict_table_allergens: strictTable,
        },
      });
      router.push(`/group/${group.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create table");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-xl px-4 py-10">
      <div className="rounded-3xl border border-[#DCE5DC] bg-white p-6 shadow-sm md:p-8">
        <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-[#E6F4EC] px-3 py-1 text-xs font-bold text-[#256B45]">
          <Users className="h-3.5 w-3.5" /> One table, many eaters
        </div>
        <h1 className="font-heading text-2xl font-bold text-[#231F1C]">
          Start a shared group order
        </h1>
        <p className="mt-1 text-sm text-[#1F2A24]/65">
          Share a link with friends. Each eater sets their own diet and allergies, and Chaatbot checks every single dish in code for the person eating it.
        </p>

        <form onSubmit={handleCreate} className="mt-6 space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold">Table name</label>
            <Input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Team lunch, hostel dinner…"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">Delivery city</label>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value as City)}
              className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#DCE5DC] bg-[#F8FBF8] p-3.5">
            <input
              type="checkbox"
              checked={strictTable}
              onChange={(e) => setStrictTable(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#256B45]"
            />
            <div className="text-xs">
              <span className="flex items-center gap-1 font-bold text-[#1F2A24]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#256B45]" />
                Strict shared-table allergen mode
              </span>
              <span className="mt-0.5 block text-[#1F2A24]/65">
                Block ANY dish containing ANYONE&apos;s allergen at the table (great for severe peanut/shellfish allergies).
              </span>
            </div>
          </label>

          {error && (
            <p className="rounded-xl bg-[#FEECE9] px-3 py-2 text-xs text-[#C8321F]">{error}</p>
          )}

          <Button
            type="submit"
            disabled={busy}
            className="w-full h-11 bg-[#C8321F] hover:bg-[#a5281a]"
          >
            {busy ? "Creating table…" : "Create table & get share link"}
          </Button>
        </form>
      </div>
    </main>
  );
}
