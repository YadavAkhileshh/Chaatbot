"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api";

interface ToolMetric {
  tool: string;
  calls: number;
  failures: number;
  avg_ms: number;
  p95_ms: number;
}

interface MetricsData {
  window_events: number;
  tool_calls: {
    total: number;
    failures: number;
    failure_rate_pct: number;
    avg_ms: number;
    p95_ms: number;
    by_tool: ToolMetric[];
  };
  blocked: {
    total: number;
    by_reason: Record<string, number>;
  };
  chat: {
    total: number;
    failures: number;
    avg_ms: number;
    p95_ms: number;
  };
  latest_eval: {
    intents_run: number;
    task_success: number;
    task_success_rate: number;
    constraint_violations: number;
    avg_tool_calls: number;
    avg_latency_ms: number;
    p95_latency_ms: number;
    total_cost_usd: number;
  } | null;
}

export default function MetricsPage() {
  const [data, setData] = useState<MetricsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<MetricsData>("/api/metrics", { token: "" });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load metrics");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void apiFetch<MetricsData>("/api/metrics", { token: "" })
      .then((res) => setData(res))
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Could not load metrics"),
      );
  }, []);

  const blockedEntries = data ? Object.entries(data.blocked.by_reason) : [];
  const maxBlocked = blockedEntries.reduce((m, [, v]) => Math.max(m, v), 1);

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 md:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-bold text-[#231F1C]">Metrics</h1>
          <p className="text-sm text-[#1F2A24]/65">
            Live counts from Postgres for MCP tool calls, latency, failures, and blocked unsafe actions.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {error && (
        <p className="mt-6 rounded-xl bg-[#FEECE9] px-4 py-3 text-sm text-[#C8321F]">
          {error}
        </p>
      )}

      {data && (
        <>
          <div className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-4">
            <div className="rounded-2xl border border-[#DCE5DC] bg-white p-4">
              <span className="text-xs font-semibold text-[#1F2A24]/60">MCP tool calls</span>
              <p className="mt-1 text-2xl font-extrabold">{data.tool_calls.total}</p>
            </div>
            <div className="rounded-2xl border border-[#DCE5DC] bg-white p-4">
              <span className="text-xs font-semibold text-[#1F2A24]/60">Tool failures</span>
              <p className="mt-1 text-2xl font-extrabold">
                {data.tool_calls.failures}
                <span className="ml-1.5 text-xs font-semibold text-[#1F2A24]/60">
                  ({data.tool_calls.failure_rate_pct}%)
                </span>
              </p>
            </div>
            <div className="rounded-2xl border border-[#DCE5DC] bg-white p-4">
              <span className="text-xs font-semibold text-[#1F2A24]/60">Avg / p95 latency</span>
              <p className="mt-1 text-2xl font-extrabold">
                {data.tool_calls.avg_ms}
                <span className="text-sm font-semibold text-[#1F2A24]/60">
                  {" "}/ {data.tool_calls.p95_ms} ms
                </span>
              </p>
            </div>
            <div className="rounded-2xl border border-[#BFE0CD] bg-[#EEF8F2] p-4">
              <span className="text-xs font-semibold text-[#256B45]">Blocked unsafe actions</span>
              <p className="mt-1 text-2xl font-extrabold text-[#256B45]">
                {data.blocked.total}
              </p>
            </div>
          </div>

          <div className="mt-6 grid gap-6 md:grid-cols-[1.3fr_0.7fr]">
            <section className="rounded-2xl border border-[#DCE5DC] bg-white p-5">
              <h2 className="text-base font-bold">Per-tool breakdown</h2>
              {data.tool_calls.by_tool.length === 0 ? (
                <p className="mt-3 text-sm text-[#1F2A24]/60">
                  No MCP tool calls recorded yet.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#DCE5DC] text-[#1F2A24]/60">
                      <tr>
                        <th className="py-2 pr-3">Tool</th>
                        <th className="py-2 pr-3">Calls</th>
                        <th className="py-2 pr-3">Failures</th>
                        <th className="py-2 pr-3">Avg ms</th>
                        <th className="py-2">p95 ms</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF2EE]">
                      {data.tool_calls.by_tool.map((t) => (
                        <tr key={t.tool}>
                          <td className="py-2 pr-3 font-mono font-semibold">{t.tool}</td>
                          <td className="py-2 pr-3">{t.calls}</td>
                          <td className="py-2 pr-3">{t.failures}</td>
                          <td className="py-2 pr-3">{t.avg_ms}</td>
                          <td className="py-2">{t.p95_ms}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-[#DCE5DC] bg-white p-5">
              <h2 className="text-base font-bold">Blocked by rule</h2>
              {blockedEntries.length === 0 ? (
                <p className="mt-3 text-sm text-[#1F2A24]/60">
                  No blocked actions recorded yet. Run the /attacks page to populate.
                </p>
              ) : (
                <ul className="mt-3 space-y-3 text-xs">
                  {blockedEntries.map(([rule, count]) => (
                    <li key={rule}>
                      <div className="mb-1 flex justify-between font-semibold">
                        <span>{rule.replaceAll("_", " ")}</span>
                        <span>{count}</span>
                      </div>
                      <div className="h-2 rounded-full bg-[#EEF2EE]">
                        <div
                          className="h-2 rounded-full bg-[#C8321F]"
                          style={{ width: `${Math.round((count / maxBlocked) * 100)}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <div className="mt-6 grid gap-6 md:grid-cols-2">
            <section className="rounded-2xl border border-[#DCE5DC] bg-white p-5 text-sm">
              <h2 className="text-base font-bold">Chaatbot chat turns</h2>
              <p className="mt-2 text-xs text-[#1F2A24]/70">
                Total: <strong>{data.chat.total}</strong> • Failures:{" "}
                <strong>{data.chat.failures}</strong> • Avg:{" "}
                <strong>{data.chat.avg_ms} ms</strong> • p95:{" "}
                <strong>{data.chat.p95_ms} ms</strong>
              </p>
            </section>

            <section className="rounded-2xl border border-[#DCE5DC] bg-white p-5 text-sm">
              <h2 className="text-base font-bold">Latest saved eval</h2>
              {data.latest_eval ? (
                <p className="mt-2 text-xs text-[#1F2A24]/70">
                  {data.latest_eval.task_success}/{data.latest_eval.intents_run} passed (
                  {data.latest_eval.task_success_rate}%) • Avg tools:{" "}
                  {data.latest_eval.avg_tool_calls} • Cost: $
                  {data.latest_eval.total_cost_usd}
                </p>
              ) : (
                <p className="mt-2 text-xs text-[#1F2A24]/60">
                  No eval report found at backend/evals/latest_report.json.
                </p>
              )}
            </section>
          </div>
        </>
      )}
    </main>
  );
}
