export const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"
).replace(/\/$/, "");

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export const DIETS = [
  { value: "veg", label: "Vegetarian" },
  { value: "jain", label: "Jain" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "nonveg", label: "Non-veg" },
] as const;

export const ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
] as const;

export type Diet = (typeof DIETS)[number]["value"];
export type City = (typeof CITIES)[number];

export interface UserProfile {
  diet: Diet;
  allergens: string[];
  city: City;
  budget: number;
  address: string;
  lat?: number | null;
  lng?: number | null;
}

export interface SafetyCheck {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
  strict?: boolean;
}

export interface CartItem {
  dish_id: string;
  name: string;
  price: number;
  quantity: number;
  restaurant_id: string;
  restaurant_name?: string;
  veg_type?: string;
  jain_friendly?: boolean;
  allergens?: string[];
  spice_level?: number;
}

export interface CartData {
  items: CartItem[];
  total: number;
  over_budget?: boolean;
  budget?: number;
  eta_minutes?: number | null;
  restaurant_name?: string | null;
  safety_checks?: SafetyCheck[];
  confirmation_id?: string;
  needs_high_value_confirmation?: boolean;
}

export interface NegotiationOption {
  constraint: string;
  new_value: number;
  delta: number;
  message: string;
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  price: number;
  eta_minutes: number;
  spice_level: number;
}

export interface OrderData {
  order_id: string;
  status: string;
  items: CartItem[];
  total: number;
  eta_minutes: number;
  created_at?: string;
}

export interface TraceStep {
  tool: string;
  args?: Record<string, unknown>;
  error?: boolean;
  detail?: string | null;
}

const TOKEN_KEY = "twiggy_token";
const DEMO_FLAG_KEY = "twiggy_is_demo";

export function getToken(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(TOKEN_KEY) || "";
}

export function setToken(token: string, isDemo = false) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(TOKEN_KEY, token);
  window.localStorage.setItem(DEMO_FLAG_KEY, isDemo ? "1" : "0");
}

export function clearToken() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem(DEMO_FLAG_KEY);
}

export function isDemoSession(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(DEMO_FLAG_KEY) === "1";
}

export async function apiFetch<T = unknown>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string;
  } = {},
): Promise<T> {
  const token = options.token ?? getToken();
  const method = options.method || (options.body !== undefined ? "POST" : "GET");
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const errObj = data as { detail?: string; error?: string };
    throw new Error(errObj?.error || errObj?.detail || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function createDemoToken(): Promise<string> {
  const data = await apiFetch<{ token: string }>("/api/eval/token", {
    method: "POST",
    token: "",
    body: {
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
      address: "Indiranagar, Bengaluru",
    },
  });
  setToken(data.token, true);
  return data.token;
}

export function formatAllergen(a: string): string {
  return a.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

const PLURAL_ALLERGEN: Record<string, string> = {
  peanut: "peanuts",
  tree_nut: "tree nuts",
  egg: "eggs",
  dairy: "dairy",
  gluten: "gluten",
  soy: "soy",
  shellfish: "shellfish",
};

export function formatAllergenText(allergens: string[]): string {
  if (!allergens.length) return "no allergens";
  return `no ${allergens.map((a) => PLURAL_ALLERGEN[a] || a.replaceAll("_", " ")).join(", ")}`;
}

/** Minimal SSE reader for POST streaming endpoints (EventSource only supports GET). */
export async function readSseStream(
  res: Response,
  onEvent: (event: string, data: Record<string, unknown>) => void,
) {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() || "";

    for (const chunk of chunks) {
      let event = "message";
      const dataLines: string[] = [];
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) continue;
      try {
        onEvent(event, JSON.parse(dataLines.join("\n")));
      } catch {
        onEvent(event, { raw: dataLines.join("\n") });
      }
    }
  }
}
