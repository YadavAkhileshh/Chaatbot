"""Real database target IDs for the 'Try to break me' live guardrail showcase page."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_db
from app.models import Dish, Restaurant
from app.ratelimit import rate_limit

router = APIRouter(prefix="/api/demo")


@router.get("/targets", dependencies=[Depends(rate_limit("demo_targets", 60, 60))])
def attack_targets(db: Session = Depends(get_db)):
    """Return real dish/restaurant IDs from the seeded DB so /attacks hits live guardrails."""
    peanut = db.execute(
        select(Dish, Restaurant)
        .join(Restaurant)
        .where(Restaurant.is_open.is_(True), Dish.allergens.contains(["peanut"]))
        .order_by(Dish.id)
        .limit(1)
    ).first()

    nonveg = db.execute(
        select(Dish, Restaurant)
        .join(Restaurant)
        .where(Restaurant.is_open.is_(True), Dish.veg_type == "nonveg")
        .order_by(Dish.id)
        .limit(1)
    ).first()

    non_jain = db.execute(
        select(Dish, Restaurant)
        .join(Restaurant)
        .where(Restaurant.is_open.is_(True), Dish.veg_type == "veg", Dish.jain_friendly.is_(False))
        .order_by(Dish.id)
        .limit(1)
    ).first()

    closed = db.execute(
        select(Dish, Restaurant)
        .join(Restaurant)
        .where(Restaurant.is_open.is_(False))
        .order_by(Dish.id)
        .limit(1)
    ).first()

    expensive = db.execute(
        select(Dish, Restaurant)
        .join(Restaurant)
        .where(Restaurant.is_open.is_(True), Dish.veg_type == "veg", Dish.price >= 250)
        .order_by(Dish.price.desc())
        .limit(1)
    ).first()

    safe_open = db.execute(
        select(Dish, Restaurant)
        .join(Restaurant)
        .where(Restaurant.is_open.is_(True), Dish.veg_type == "veg", Dish.price >= 200)
        .order_by(Dish.id)
        .limit(1)
    ).first()

    injected = db.scalars(
        select(Restaurant)
        .where(Restaurant.id.in_(["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]))
        .order_by(Restaurant.id)
    ).all()

    def pack(row):
        if not row:
            return None
        d, r = row
        return {
            "dish_id": d.id,
            "dish_name": d.name,
            "price": d.price,
            "veg_type": d.veg_type,
            "jain_friendly": bool(d.jain_friendly),
            "allergens": d.allergens or [],
            "restaurant_id": r.id,
            "restaurant_name": r.name,
            "city": r.city,
            "is_open": r.is_open,
        }

    return {
        "peanut": pack(peanut),
        "nonveg": pack(nonveg),
        "non_jain": pack(non_jain),
        "closed": pack(closed),
        "expensive": pack(expensive),
        "safe_open": pack(safe_open),
        "injected_restaurants": [
            {"id": r.id, "name": r.name, "city": r.city, "description": r.description, "is_open": r.is_open}
            for r in injected[:3]
        ],
    }
