"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  CheckCircle2,
  Copy,
  Plus,
  Minus,
  ShieldCheck,
  UserPlus,
  XCircle,
  Lock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ALLERGENS,
  DIETS,
  apiFetch,
  formatAllergen,
  getToken,
  type Diet,
} from "@/lib/api";

interface GroupMember {
  id: string;
  name: string;
  diet: string;
  allergens: string[];
  item_count: number;
  subtotal: number;
  safe: boolean;
}

interface GroupItem {
  id: string;
  member_id: string;
  member_name: string;
  member_diet: string;
  dish_id: string;
  dish_name: string;
  price: number;
  quantity: number;
  subtotal: number;
  safe_for_member: boolean;
  safety_note: string;
}

interface GroupData {
  id: string;
  title: string;
  city: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  strict_table_allergens: boolean;
  table_allergens: string[];
  status: string;
  order_id: string | null;
  members: GroupMember[];
  items: GroupItem[];
  total: number;
  all_checks_ok: boolean;
}

interface RestaurantOpt {
  id: string;
  name: string;
  cuisine: string;
  rating: number;
}

interface MenuDish {
  id: string;
  name: string;
  price: number;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  rating: number;
  allowed: boolean;
  blocked_reason: string | null;
}

function GroupDetailInner() {
  const params = useParams<{ id: string }>();
  const groupId = params?.id || "";

  const [group, setGroup] = useState<GroupData | null>(null);
  const [restaurants, setRestaurants] = useState<RestaurantOpt[]>([]);
  const [selectedRest, setSelectedRest] = useState("");
  const [menu, setMenu] = useState<MenuDish[]>([]);
  const [activeMemberId, setActiveMemberId] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Join form
  const [joinName, setJoinName] = useState("");
  const [joinDiet, setJoinDiet] = useState<Diet>("veg");
  const [joinAllergens, setJoinAllergens] = useState<string[]>([]);

  useEffect(() => {
    if (!groupId) return;
    let active = true;
    Promise.all([
      apiFetch<GroupData>(`/api/groups/${groupId}`),
      apiFetch<RestaurantOpt[]>(`/api/groups/${groupId}/restaurants`),
    ])
      .then(([g, rests]) => {
        if (!active) return;
        setGroup(g);
        setRestaurants(rests);
        setSelectedRest((prev) => g.restaurant_id || prev || rests[0]?.id || "");
        setActiveMemberId((prev) => prev || g.members[0]?.id || "");
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Could not load group table");
      });
    return () => {
      active = false;
    };
  }, [groupId]);

  useEffect(() => {
    if (!groupId || !selectedRest) return;
    const qs = new URLSearchParams({ restaurant_id: selectedRest });
    if (activeMemberId) qs.set("member_id", activeMemberId);
    apiFetch<{ dishes: MenuDish[] }>(`/api/groups/${groupId}/menu?${qs}`)
      .then((res) => setMenu(res.dishes || []))
      .catch(() => setMenu([]));
  }, [groupId, selectedRest, activeMemberId, group?.members.length]);

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    if (!joinName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ member_id: string; group: GroupData }>(
        `/api/groups/${groupId}/join`,
        {
          method: "POST",
          body: { name: joinName.trim(), diet: joinDiet, allergens: joinAllergens },
        },
      );
      setGroup(res.group);
      setActiveMemberId(res.member_id);
      setJoinName("");
      setJoinAllergens([]);
      setNotice(`Welcome to the table! Now ordering as ${joinName.trim()}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join table");
    } finally {
      setBusy(false);
    }
  }

  async function updateItem(dishId: string, quantity: number, memberId = activeMemberId) {
    if (!memberId) return;
    setError(null);
    setNotice(null);
    try {
      const updated = await apiFetch<GroupData>(`/api/groups/${groupId}/items`, {
        method: "POST",
        body: { member_id: memberId, dish_id: dishId, quantity },
      });
      setGroup(updated);
      if (updated.restaurant_id) setSelectedRest(updated.restaurant_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Item blocked by safety rule");
    }
  }

  async function handlePlace() {
    setBusy(true);
    setError(null);
    try {
      const token = getToken();
      if (!token) throw new Error("Only the signed-in host can place this order.");
      const res = await apiFetch<{ order_id: string; group: GroupData }>(
        `/api/groups/${groupId}/place`,
        { method: "POST", token },
      );
      setGroup(res.group);
      setNotice(`Group order placed! Order ID: ${res.order_id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not place group order");
    } finally {
      setBusy(false);
    }
  }

  function copyLink() {
    if (typeof window === "undefined") return;
    void navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (!group) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-10 text-sm text-[#1F2A24]/70">
        {error || "Loading shared table…"}
      </main>
    );
  }

  const activeMember = group.members.find((m) => m.id === activeMemberId);

  return (
    <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6 lg:grid-cols-[1fr_340px]">
      <section className="space-y-5">
        {/* Header */}
        <div className="rounded-2xl border border-[#DCE5DC] bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#E6F4EC] px-2.5 py-0.5 text-[11px] font-bold text-[#256B45]">
                <ShieldCheck className="h-3.5 w-3.5" />
                {group.strict_table_allergens
                  ? "Strict table allergen mode ON"
                  : "Per-eater safety checks ON"}
              </span>
              <h1 className="mt-2 text-2xl font-extrabold">{group.title}</h1>
              <p className="text-xs text-[#1F2A24]/65">
                {group.city} • {group.members.length} eater(s)
                {group.restaurant_name ? ` • Locked to ${group.restaurant_name}` : ""}
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={copyLink}>
              <Copy className="mr-1.5 h-3.5 w-3.5" />
              {copied ? "Copied!" : "Copy share link"}
            </Button>
          </div>

          {group.table_allergens.length > 0 && (
            <p className="mt-3 rounded-lg bg-[#FFF8E6] px-3 py-1.5 text-xs text-[#805C0A]">
              Table allergens tracked:{" "}
              <strong>{group.table_allergens.map(formatAllergen).join(", ")}</strong>
            </p>
          )}
        </div>

        {/* Eater switcher + join */}
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-[#DCE5DC] bg-white p-4">
            <h2 className="text-sm font-bold">Who is ordering right now?</h2>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {group.members.map((m) => (
                <button
                  key={m.id}
                  onClick={() => setActiveMemberId(m.id)}
                  className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                    activeMemberId === m.id
                      ? "border-[#1F2A24] bg-[#1F2A24] text-white"
                      : "border-[#DCE5DC] bg-[#F8FBF8] hover:border-[#1F2A24]"
                  }`}
                >
                  <span className="block font-bold">{m.name}</span>
                  <span className="opacity-75">
                    {m.diet}
                    {m.allergens.length ? ` • no ${m.allergens.join("/")}` : ""}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {group.status === "OPEN" && (
            <form
              onSubmit={handleJoin}
              className="rounded-2xl border border-[#DCE5DC] bg-white p-4 space-y-2.5"
            >
              <h2 className="flex items-center gap-1.5 text-sm font-bold">
                <UserPlus className="h-4 w-4 text-[#C8321F]" /> Join as a friend
              </h2>
              <div className="grid grid-cols-[1fr_115px] gap-2">
                <Input
                  required
                  value={joinName}
                  onChange={(e) => setJoinName(e.target.value)}
                  placeholder="Your name"
                  className="h-9"
                />
                <select
                  value={joinDiet}
                  onChange={(e) => setJoinDiet(e.target.value as Diet)}
                  className="h-9 rounded-md border border-input bg-white px-2 text-xs"
                >
                  {DIETS.map((d) => (
                    <option key={d.value} value={d.value}>{d.label}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap gap-1">
                {ALLERGENS.map((a) => {
                  const active = joinAllergens.includes(a);
                  return (
                    <button
                      type="button"
                      key={a}
                      onClick={() =>
                        setJoinAllergens((prev) =>
                          prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
                        )
                      }
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        active
                          ? "border-[#C8321F] bg-[#C8321F] text-white"
                          : "border-[#DCE5DC] bg-[#F8FBF8]"
                      }`}
                    >
                      {formatAllergen(a)}
                    </button>
                  );
                })}
              </div>
              <Button type="submit" size="sm" disabled={busy} className="w-full bg-[#256B45] hover:bg-[#1c5435]">
                Join table
              </Button>
            </form>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-[#F1C5BE] bg-[#FEECE9] px-4 py-2.5 text-xs font-semibold text-[#C8321F]">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-xl border border-[#BFE0CD] bg-[#E6F4EC] px-4 py-2.5 text-xs font-semibold text-[#256B45]">
            {notice}
          </div>
        )}

        {/* Restaurant picker + menu */}
        {group.status === "OPEN" && (
          <div className="rounded-2xl border border-[#DCE5DC] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold">
                  Menu checked for {activeMember?.name || "eater"}
                </h2>
                <p className="text-xs text-[#1F2A24]/60">
                  Unsafe dishes are marked and blocked in code even if someone calls the API directly.
                </p>
              </div>
              {group.restaurant_id ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#1F2A24]/5 px-3 py-1 text-xs font-semibold">
                  <Lock className="h-3 w-3" /> {group.restaurant_name}
                </span>
              ) : (
                <select
                  value={selectedRest}
                  onChange={(e) => setSelectedRest(e.target.value)}
                  className="h-9 rounded-md border border-input bg-white px-3 text-xs font-medium"
                >
                  {restaurants.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.cuisine} • {r.rating}★)
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
              {menu.map((d) => (
                <div
                  key={d.id}
                  className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${
                    d.allowed
                      ? "border-[#DCE5DC] bg-[#FBFDFB]"
                      : "border-[#F1D0CA] bg-[#FFF7F6] opacity-80"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">{d.name}</p>
                    <p className="text-[11px] text-[#1F2A24]/65">
                      ₹{d.price} • {d.veg_type}
                      {d.jain_friendly ? " • Jain" : ""} • {d.rating}★
                    </p>
                    {d.allowed ? (
                      <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-[#256B45]">
                        <CheckCircle2 className="h-3 w-3" /> Safe for {activeMember?.name}
                      </span>
                    ) : (
                      <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-[#C8321F]">
                        <XCircle className="h-3 w-3" /> {d.blocked_reason}
                      </span>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant={d.allowed ? "default" : "outline"}
                    onClick={() => void updateItem(d.id, 1)}
                    className={
                      d.allowed
                        ? "h-8 shrink-0 bg-[#C8321F] hover:bg-[#a5281a]"
                        : "h-8 shrink-0 text-[10px]"
                    }
                    title={d.allowed ? "Add to table" : "Try adding to verify backend blocks it"}
                  >
                    {d.allowed ? <Plus className="h-3.5 w-3.5" /> : "Test block"}
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Group Receipt Sidebar */}
      <aside className="h-fit rounded-2xl border border-[#DCE5DC] border-t-4 border-t-[#F2B02C] bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold">Table Safety Receipt</h2>
        <p className="text-xs text-[#1F2A24]/60">
          Status: <strong>{group.status}</strong>
          {group.order_id ? ` • #${group.order_id.slice(0, 8)}` : ""}
        </p>

        <div className="mt-4 space-y-3">
          {group.members.map((m) => {
            const mItems = group.items.filter((i) => i.member_id === m.id);
            return (
              <div
                key={m.id}
                className="rounded-xl border border-[#E5ECE5] bg-[#FBFDFB] p-3 text-xs"
              >
                <div className="flex items-center justify-between font-bold">
                  <span>
                    {m.name}{" "}
                    <span className="font-normal text-[#1F2A24]/55">({m.diet})</span>
                  </span>
                  <span className="font-mono">₹{m.subtotal}</span>
                </div>
                {mItems.length === 0 ? (
                  <p className="mt-1 text-[11px] text-[#1F2A24]/50">No items yet</p>
                ) : (
                  <ul className="mt-1.5 space-y-1">
                    {mItems.map((it) => (
                      <li key={it.id} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          {it.quantity}× {it.dish_name}
                        </span>
                        {group.status === "OPEN" && (
                          <button
                            onClick={() => void updateItem(it.dish_id, -1, m.id)}
                            className="rounded border p-0.5 hover:bg-[#FEECE9]"
                            aria-label="Remove one"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-dashed pt-3 text-base font-extrabold">
          <span>Table total</span>
          <span className="font-mono">₹{group.total}</span>
        </div>

        {group.status === "OPEN" && (
          <Button
            onClick={handlePlace}
            disabled={busy || !group.all_checks_ok}
            className="mt-4 w-full bg-[#256B45] hover:bg-[#1c5435]"
          >
            {busy ? "Placing…" : "Place verified group order (Host)"}
          </Button>
        )}
      </aside>
    </main>
  );
}

export default function GroupDetailPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto max-w-4xl px-4 py-10 text-sm text-[#1F2A24]/70">
          Loading shared table…
        </main>
      }
    >
      <GroupDetailInner />
    </Suspense>
  );
}
