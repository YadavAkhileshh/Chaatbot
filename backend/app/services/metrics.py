"""Lightweight operational metrics persisted in Postgres (never stores secrets)."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from sqlalchemy.orm import Session

from app.db import engine
from app.models import MetricEvent

logger = logging.getLogger("chaatbot.metrics")


def record_metric(
    kind: str,
    name: str,
    ok: bool = True,
    latency_ms: int = 0,
    detail: str | None = None,
) -> None:
    """Persist a single metric event. Errors are swallowed so business calls never fail."""
    try:
        with Session(engine) as db:
            db.add(
                MetricEvent(
                    kind=kind[:32],
                    name=name[:64],
                    ok=bool(ok),
                    latency_ms=max(0, int(latency_ms)),
                    detail=detail[:160] if detail else None,
                    created_at=datetime.now(timezone.utc),
                )
            )
            db.commit()
    except Exception as exc:
        logger.debug("Skipped metric write (%s)", type(exc).__name__)
