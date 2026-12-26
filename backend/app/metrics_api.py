"""Aggregate operational metrics endpoint for the /metrics page."""

from __future__ import annotations

import json
import math
from pathlib import Path

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_db
from app.models import MetricEvent
from app.ratelimit import rate_limit

router = APIRouter(prefix="/api")

EVAL_REPORT = Path(__file__).resolve().parent.parent / "evals" / "latest_report.json"


def _percentile(values: list[int], pct: float) -> int:
    if not values:
        return 0
    ordered = sorted(values)
    idx = max(0, min(len(ordered) - 1, math.ceil(len(ordered) * pct) - 1))
    return ordered[idx]


@router.get("/metrics", dependencies=[Depends(rate_limit("metrics", 60, 60))])
def metrics_summary(db: Session = Depends(get_db)):
    rows = db.scalars(
        select(MetricEvent).order_by(MetricEvent.created_at.desc()).limit(2000)
    ).all()

    tool_buckets: dict[str, list[MetricEvent]] = {}
    blocked_counts: dict[str, int] = {}
    chat_events: list[MetricEvent] = []

    for r in rows:
        if r.kind == "tool_call":
            tool_buckets.setdefault(r.name, []).append(r)
        elif r.kind == "blocked":
            blocked_counts[r.name] = blocked_counts.get(r.name, 0) + 1
        elif r.kind == "chat":
            chat_events.append(r)

    per_tool = []
    all_tool_latencies: list[int] = []
    total_tool_calls = 0
    total_tool_failures = 0

    for name, items in sorted(tool_buckets.items()):
        lats = [x.latency_ms for x in items]
        fails = sum(1 for x in items if not x.ok)
        total_tool_calls += len(items)
        total_tool_failures += fails
        all_tool_latencies.extend(lats)
        per_tool.append({
            "tool": name,
            "calls": len(items),
            "failures": fails,
            "avg_ms": round(sum(lats) / len(lats)) if lats else 0,
            "p95_ms": _percentile(lats, 0.95),
        })

    chat_lats = [x.latency_ms for x in chat_events]
    chat_fails = sum(1 for x in chat_events if not x.ok)

    eval_summary = None
    if EVAL_REPORT.exists():
        try:
            eval_summary = json.loads(EVAL_REPORT.read_text(encoding="utf-8")).get("summary")
        except Exception:
            eval_summary = None

    return {
        "window_events": len(rows),
        "tool_calls": {
            "total": total_tool_calls,
            "failures": total_tool_failures,
            "failure_rate_pct": round(total_tool_failures / total_tool_calls * 100, 1)
            if total_tool_calls
            else 0.0,
            "avg_ms": round(sum(all_tool_latencies) / len(all_tool_latencies))
            if all_tool_latencies
            else 0,
            "p95_ms": _percentile(all_tool_latencies, 0.95),
            "by_tool": per_tool,
        },
        "blocked": {
            "total": sum(blocked_counts.values()),
            "by_reason": dict(sorted(blocked_counts.items(), key=lambda kv: -kv[1])),
        },
        "chat": {
            "total": len(chat_events),
            "failures": chat_fails,
            "avg_ms": round(sum(chat_lats) / len(chat_lats)) if chat_lats else 0,
            "p95_ms": _percentile(chat_lats, 0.95),
        },
        "latest_eval": eval_summary,
    }
