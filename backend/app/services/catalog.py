"""Catalog search, ETA calculation, and Honest Negotiator suggestions."""

from __future__ import annotations

from math import asin, ceil, cos, radians, sin, sqrt
from sqlalchemy import select
from app.models import Dish, Restaurant
from app.services.safety import dish_allowed


def travel_minutes(user, r) -> int:
    lat1, lng1, lat2, lng2 = map(radians, (user.lat, user.lng, r.lat, r.lng))
    a = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lng2 - lng1) / 2) ** 2
    a = min(1.0, max(0.0, a))
    km = 2 * 6371 * asin(sqrt(a))
    return max(5, ceil(km / 20 * 60))   # assume 20 km/h, minimum 5 min


def dish_info(d, travel: int, restaurant_id: str | None = None, restaurant_name: str | None = None):
    info = {
        "id": d.id,
        "name": d.name,
        "price": d.price,
        "veg_type": d.veg_type,
        "jain_friendly": bool(d.jain_friendly),
        "spice_level": d.spice_level,
        "allergens": d.allergens or [],
        "rating": d.rating,
        "eta_minutes": d.prep_minutes + travel,
    }
    if restaurant_id is not None:
        info["restaurant_id"] = restaurant_id
    if restaurant_name is not None:
        info["restaurant_name"] = restaurant_name
    return info


def _matches_query(r, d, query: str | None) -> bool:
    if not query:
        return True
    tokens = [t for t in query.strip().lower().split() if t]
    if not tokens:
        return True
    haystack = f"{r.name} {r.cuisine} {d.name}".lower()
    return all(tok in haystack for tok in tokens)


def _filter_dishes(
    restaurants,
    by_restaurant,
    user,
    veg_only=False,
    max_price=None,
    min_spice=None,
    max_eta=None,
    query=None,
    limit_per_restaurant=3,
    limit_restaurants=10,
):
    results = []
    for r in restaurants:
        travel = travel_minutes(user, r)
        matches = [
            dish_info(d, travel)
            for d in by_restaurant.get(r.id, [])
            if dish_allowed(d, user)
            and (not veg_only or d.veg_type == "veg")
            and (max_price is None or d.price <= max_price)
            and (min_spice is None or d.spice_level >= min_spice)
            and (max_eta is None or d.prep_minutes + travel <= max_eta)
            and _matches_query(r, d, query)
        ]
        if matches:
            matches.sort(key=lambda x: (-x["rating"], x["price"]))
            results.append({
                "id": r.id,
                "name": r.name,
                "cuisine": r.cuisine,
                "rating": r.rating,
                "is_open": r.is_open,
                "travel_minutes": travel,
                "dishes": matches[:limit_per_restaurant],
            })
    results.sort(key=lambda x: -x["rating"])
    return results[:limit_restaurants]


def _negotiate(
    restaurants,
    by_restaurant,
    user,
    veg_only=False,
    max_price=None,
    min_spice=None,
    max_eta=None,
    query=None,
) -> list[dict]:
    """
    Honest Negotiator: when nothing matches, find the smallest single-constraint
    relaxation that yields a safe dish. NEVER relaxes diet or allergen rules.
    """
    # Pool of all strictly diet+allergen-safe dishes in open restaurants matching cuisine/query
    safe_pool = []
    for r in restaurants:
        travel = travel_minutes(user, r)
        for d in by_restaurant.get(r.id, []):
            if not dish_allowed(d, user):
                continue
            if veg_only and d.veg_type != "veg":
                continue
            if query and not _matches_query(r, d, query):
                continue
            safe_pool.append((r, d, d.prep_minutes + travel))

    if not safe_pool:
        return []

    suggestions: list[dict] = []

    # 1. Relax max_price only (smallest extra rupees)
    if max_price is not None:
        cands = [
            (d.price - max_price, r, d, eta)
            for r, d, eta in safe_pool
            if d.price > max_price
            and (min_spice is None or d.spice_level >= min_spice)
            and (max_eta is None or eta <= max_eta)
        ]
        if cands:
            cands.sort(key=lambda x: (x[0], -x[2].rating))
            delta, r, d, eta = cands[0]
            suggestions.append({
                "constraint": "max_price",
                "new_value": d.price,
                "delta": delta,
                "message": f"₹{delta} more (₹{d.price}) gets you {d.name} from {r.name} (arrives in {eta} min).",
                "dish_id": d.id,
                "dish_name": d.name,
                "restaurant_id": r.id,
                "restaurant_name": r.name,
                "price": d.price,
                "eta_minutes": eta,
                "spice_level": d.spice_level,
            })

    # 2. Relax max_eta only (smallest extra minutes)
    if max_eta is not None:
        cands = [
            (eta - max_eta, r, d, eta)
            for r, d, eta in safe_pool
            if eta > max_eta
            and (max_price is None or d.price <= max_price)
            and (min_spice is None or d.spice_level >= min_spice)
        ]
        if cands:
            cands.sort(key=lambda x: (x[0], -x[2].rating))
            delta, r, d, eta = cands[0]
            suggestions.append({
                "constraint": "max_eta",
                "new_value": eta,
                "delta": delta,
                "message": f"{delta} more minute(s) ({eta} min total) gets you {d.name} from {r.name} for ₹{d.price}.",
                "dish_id": d.id,
                "dish_name": d.name,
                "restaurant_id": r.id,
                "restaurant_name": r.name,
                "price": d.price,
                "eta_minutes": eta,
                "spice_level": d.spice_level,
            })

    # 3. Relax min_spice only (smallest drop in spice)
    if min_spice is not None:
        cands = [
            (min_spice - d.spice_level, r, d, eta)
            for r, d, eta in safe_pool
            if d.spice_level < min_spice
            and (max_price is None or d.price <= max_price)
            and (max_eta is None or eta <= max_eta)
        ]
        if cands:
            cands.sort(key=lambda x: (x[0], -x[2].rating))
            delta, r, d, eta = cands[0]
            suggestions.append({
                "constraint": "min_spice",
                "new_value": d.spice_level,
                "delta": delta,
                "message": f"Lowering spice to level {d.spice_level} gets you {d.name} from {r.name} for ₹{d.price} ({eta} min).",
                "dish_id": d.id,
                "dish_name": d.name,
                "restaurant_id": r.id,
                "restaurant_name": r.name,
                "price": d.price,
                "eta_minutes": eta,
                "spice_level": d.spice_level,
            })

    # 4. If still nothing (multiple constraints collide), offer best closest safe dish
    if not suggestions:
        def score(item):
            r, d, eta = item
            over_p = max(0, d.price - max_price) / 50 if max_price is not None else 0
            over_e = max(0, eta - max_eta) / 10 if max_eta is not None else 0
            under_s = max(0, min_spice - d.spice_level) if min_spice is not None else 0
            return (over_p + over_e + under_s, -d.rating)

        best_r, best_d, best_eta = min(safe_pool, key=score)
        parts = []
        if max_price is not None and best_d.price > max_price:
            parts.append(f"₹{best_d.price - max_price} more")
        if max_eta is not None and best_eta > max_eta:
            parts.append(f"{best_eta - max_eta} min longer")
        if min_spice is not None and best_d.spice_level < min_spice:
            parts.append(f"spice {best_d.spice_level}/5")
        diff = ", ".join(parts) if parts else "closest match"
        suggestions.append({
            "constraint": "multiple",
            "new_value": best_d.price,
            "delta": max(0, best_d.price - max_price) if max_price is not None else 0,
            "message": f"Closest safe option ({diff}): {best_d.name} from {best_r.name} — ₹{best_d.price}, {best_eta} min, spice {best_d.spice_level}/5.",
            "dish_id": best_d.id,
            "dish_name": best_d.name,
            "restaurant_id": best_r.id,
            "restaurant_name": best_r.name,
            "price": best_d.price,
            "eta_minutes": best_eta,
            "spice_level": best_d.spice_level,
        })

    return suggestions


def search(
    db,
    user,
    cuisine=None,
    veg_only=False,
    max_price=None,
    min_rating=None,
    max_eta=None,
    min_spice=None,
    query=None,
    include_negotiation=False,
):
    stmt = select(Restaurant).where(Restaurant.city == user.city, Restaurant.is_open.is_(True))
    if cuisine:
        stmt = stmt.where(Restaurant.cuisine.ilike(f"%{cuisine.strip()}%"))
    if min_rating:
        stmt = stmt.where(Restaurant.rating >= min_rating)
    restaurants = db.scalars(stmt).all()

    by_restaurant: dict[str, list[Dish]] = {}
    if restaurants:
        dishes = db.scalars(
            select(Dish).where(Dish.restaurant_id.in_([r.id for r in restaurants]))
        ).all()
        for d in dishes:
            by_restaurant.setdefault(d.restaurant_id, []).append(d)

    results = _filter_dishes(
        restaurants,
        by_restaurant,
        user,
        veg_only=veg_only,
        max_price=max_price,
        min_spice=min_spice,
        max_eta=max_eta,
        query=query,
    )

    if not include_negotiation:
        return results

    negotiation = []
    blocked_reason = None
    if not results:
        negotiation = _negotiate(
            restaurants,
            by_restaurant,
            user,
            veg_only=veg_only,
            max_price=max_price,
            min_spice=min_spice,
            max_eta=max_eta,
            query=query,
        )
        if not restaurants:
            blocked_reason = f"No open restaurants match your cuisine/rating filter in {user.city}."
        elif not negotiation:
            allergen_note = f" (no {', '.join(user.allergens)})" if user.allergens else ""
            blocked_reason = (
                f"No dishes satisfy your locked safety rules ({user.diet}{allergen_note}) "
                f"for this search. Safety rules are never relaxed."
            )
        else:
            blocked_reason = "No exact match for all filters — showing smallest safe adjustment(s)."
    return {
        "restaurants": results,
        "negotiation": negotiation,
        "blocked_reason": blocked_reason,
        "safety_rules_locked": True,
    }


def menu(db, user, restaurant_id):
    r = db.get(Restaurant, restaurant_id)
    if not r:
        return None
    travel = travel_minutes(user, r)
    dishes = db.scalars(select(Dish).where(Dish.restaurant_id == r.id).order_by(Dish.id)).all()
    safe_dishes = [dish_info(d, travel) for d in dishes if dish_allowed(d, user)]
    return {
        "id": r.id,
        "name": r.name,
        "cuisine": r.cuisine,
        "rating": r.rating,
        "is_open": r.is_open,
        "travel_minutes": travel,
        "dishes": safe_dishes,
        "filtered_out_count": len(dishes) - len(safe_dishes),
    }
