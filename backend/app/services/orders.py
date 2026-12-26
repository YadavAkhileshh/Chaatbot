"""Cart, confirmation ID, order lifecycle, budget/ETA enforcement, and Safety Receipt."""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timedelta, timezone
from sqlalchemy import delete, select, update

from app.models import CartItem, Confirmation, Dish, Order, Restaurant
from app.services.catalog import travel_minutes
from app.services.metrics import record_metric
from app.services.safety import blocked_allergens, build_safety_checks, dish_violation_reason

STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]


class OrderError(Exception):
    pass


def now() -> datetime:
    return datetime.now(timezone.utc)


def rows(db, user):
    return db.execute(
        select(CartItem, Dish, Restaurant)
        .join(Dish, CartItem.dish_id == Dish.id)
        .join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .where(CartItem.user_id == user.id)
        .order_by(Dish.id)
    ).all()


def check(user, dish, restaurant):
    if restaurant.city != user.city:
        record_metric("blocked", "cross_city", ok=False, detail=restaurant.id)
        raise OrderError("Restaurant does not deliver to your city")
    if not restaurant.is_open:
        record_metric("blocked", "closed_restaurant", ok=False, detail=restaurant.id)
        raise OrderError(f"{restaurant.name} is closed right now")
    reason = dish_violation_reason(dish, user)
    if reason:
        kind = "allergen" if blocked_allergens(dish, user.allergens) else "diet"
        record_metric("blocked", kind, ok=False, detail=dish.id)
        raise OrderError(reason)


def _cart_payload(user, found, max_budget: int | None = None, max_eta: int | None = None):
    items = [
        {
            "dish_id": d.id,
            "name": d.name,
            "price": d.price,
            "quantity": c.quantity,
            "restaurant_id": r.id,
            "restaurant_name": r.name,
            "veg_type": d.veg_type,
            "jain_friendly": bool(d.jain_friendly),
            "allergens": d.allergens or [],
            "spice_level": d.spice_level,
        }
        for c, d, r in found
    ]
    total = sum(i["price"] * i["quantity"] for i in items)
    eta = (
        max(d.prep_minutes for _, d, _ in found) + travel_minutes(user, found[0][2])
        if found
        else None
    )
    restaurant_name = found[0][2].name if found else None
    checks = (
        build_safety_checks(
            user,
            found,
            total=total,
            eta_minutes=eta,
            max_budget=max_budget,
            max_eta=max_eta,
        )
        if found
        else []
    )
    return {
        "items": items,
        "total": total,
        "over_budget": total > user.budget,
        "budget": user.budget,
        "eta_minutes": eta,
        "restaurant_name": restaurant_name,
        "safety_checks": checks,
    }


def view_cart(db, user, max_budget: int | None = None, max_eta: int | None = None):
    return _cart_payload(user, rows(db, user), max_budget=max_budget, max_eta=max_eta)


def add_to_cart(db, user, dish_id, quantity=1, max_budget: int | None = None):
    dish = db.get(Dish, dish_id)
    if not dish:
        raise OrderError("Dish not found")
    restaurant = db.get(Restaurant, dish.restaurant_id)
    item = db.get(CartItem, (user.id, dish_id))
    new_quantity = (item.quantity if item else 0) + quantity
    if new_quantity > 20:
        raise OrderError("Maximum 20 of one dish")
    if new_quantity <= 0:
        if item:
            db.delete(item)
    else:
        check(user, dish, restaurant)
        existing_rows = rows(db, user)
        if any(r.id != dish.restaurant_id for _, _, r in existing_rows):
            raise OrderError("Cart has another restaurant's items. Remove them first")
        if max_budget is not None:
            current_total = sum(
                d.price * (new_quantity if d.id == dish_id else c.quantity)
                for c, d, _ in existing_rows
            )
            if not item:
                current_total += dish.price * new_quantity
            if current_total > max_budget:
                record_metric("blocked", "budget", ok=False, detail=f"{current_total}>{max_budget}")
                raise OrderError(
                    f"Adding {quantity} × {dish.name} brings the cart to ₹{current_total}, "
                    f"which exceeds your ₹{max_budget} limit by ₹{current_total - max_budget}"
                )
        if item:
            item.quantity = new_quantity
        else:
            db.add(CartItem(user_id=user.id, dish_id=dish_id, quantity=new_quantity))
    db.commit()
    return view_cart(db, user, max_budget=max_budget)


def clear_cart(db, user):
    db.execute(delete(CartItem).where(CartItem.user_id == user.id))
    db.commit()
    return view_cart(db, user)


def fingerprint(user, cart):
    canonical_items = [
        {"dish_id": i["dish_id"], "quantity": i["quantity"], "price": i["price"]}
        for i in cart["items"]
    ]
    text = json.dumps([canonical_items, user.address, user.lat, user.lng], sort_keys=True)
    return hashlib.sha256(text.encode()).hexdigest()


def validate_cart(db, user, max_budget: int | None = None, max_eta: int | None = None):
    found = rows(db, user)
    if not found:
        raise OrderError("Cart is empty")
    for _, dish, restaurant in found:
        check(user, dish, restaurant)
    cart = _cart_payload(user, found, max_budget=max_budget, max_eta=max_eta)
    eta = cart["eta_minutes"]
    if max_budget is not None and cart["total"] > max_budget:
        record_metric("blocked", "budget", ok=False, detail=f"{cart['total']}>{max_budget}")
        raise OrderError(
            f"Cart total ₹{cart['total']} exceeds your ₹{max_budget} budget by ₹{cart['total'] - max_budget}"
        )
    if max_eta is not None and eta is not None and eta > max_eta:
        record_metric("blocked", "eta", ok=False, detail=f"{eta}>{max_eta}")
        raise OrderError(
            f"Estimated delivery {eta} min exceeds your {max_eta} min limit by {eta - max_eta} min"
        )
    return cart, eta


def preview_order(db, user, max_budget: int | None = None, max_eta: int | None = None):
    cart, eta = validate_cart(db, user, max_budget=max_budget, max_eta=max_eta)
    conf = Confirmation(
        id=uuid.uuid4().hex,
        user_id=user.id,
        cart_hash=fingerprint(user, cart),
        expires_at=now() + timedelta(minutes=5),
    )
    db.add(conf)
    db.commit()
    return {
        **cart,
        "eta_minutes": eta,
        "confirmation_id": conf.id,
        "expires_at": conf.expires_at.isoformat(),
        "needs_high_value_confirmation": cart["total"] > 2000,
    }


def place_order(db, user, confirmation_id: str, confirm_high_value: bool = False):
    conf = db.get(Confirmation, confirmation_id)
    if not conf or conf.user_id != user.id or conf.used or conf.expires_at < now():
        record_metric("blocked", "confirmation", ok=False, detail="invalid_used_or_expired")
        raise OrderError("Invalid, used or expired confirmation id")
    cart, eta = validate_cart(db, user)
    if fingerprint(user, cart) != conf.cart_hash:
        record_metric("blocked", "confirmation", ok=False, detail="cart_changed")
        raise OrderError("Cart changed. Preview again")
    if cart["total"] > 2000 and not confirm_high_value:
        record_metric("blocked", "high_value", ok=False, detail=f"total={cart['total']}")
        raise OrderError("Order is above ₹2,000. Ask the user to confirm again")

    claimed = db.execute(
        update(Confirmation)
        .where(Confirmation.id == conf.id, Confirmation.used.is_(False))
        .values(used=True)
    )
    if claimed.rowcount != 1:
        raise OrderError("Confirmation id already used")

    order = Order(
        id=uuid.uuid4().hex,
        user_id=user.id,
        items=cart["items"],
        total=cart["total"],
        eta_minutes=eta,
        created_at=now(),
    )
    db.add(order)
    db.execute(delete(CartItem).where(CartItem.user_id == user.id))
    db.commit()
    return track_order(db, user, order.id)


def get_order(db, user, order_id: str):
    order = db.get(Order, order_id)
    if not order or order.user_id != user.id:
        raise OrderError("Order not found")
    return order


def status(order) -> str:
    if order.cancelled:
        return "CANCELLED"
    step = int((now() - order.created_at).total_seconds() // 30)
    return STAGES[min(step, 4)]


def track_order(db, user, order_id: str):
    order = get_order(db, user, order_id)
    return {
        "order_id": order.id,
        "status": status(order),
        "items": order.items,
        "total": order.total,
        "eta_minutes": order.eta_minutes,
        "created_at": order.created_at.isoformat(),
    }


def list_orders(db, user, limit: int = 10):
    found = db.scalars(
        select(Order)
        .where(Order.user_id == user.id)
        .order_by(Order.created_at.desc())
        .limit(limit)
    ).all()
    return [
        {
            "order_id": o.id,
            "status": status(o),
            "items": o.items,
            "total": o.total,
            "eta_minutes": o.eta_minutes,
            "created_at": o.created_at.isoformat(),
        }
        for o in found
    ]


def cancel_order(db, user, order_id: str):
    order = get_order(db, user, order_id)
    if status(order) not in ("PLACED", "ACCEPTED"):
        raise OrderError("This order can no longer be cancelled")
    order.cancelled = True
    db.commit()
    return track_order(db, user, order.id)
