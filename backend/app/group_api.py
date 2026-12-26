"""One table, many eaters: group ordering with per-person and optional whole-table safety checks."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import City, current_user, get_db
from app.models import Dish, GroupItem, GroupMember, GroupOrder, Order, Restaurant, User
from app.ratelimit import rate_limit
from app.services.catalog import travel_minutes
from app.services.safety import blocked_allergens, diet_ok, dish_allowed_for, normalize_allergens

router = APIRouter(prefix="/api/groups")

MAX_GROUP_MEMBERS = 20
MAX_GROUP_ITEMS = 50


class CreateGroupIn(BaseModel):
    title: str = Field("Dinner Table", min_length=1, max_length=80)
    city: City | None = None
    restaurant_id: str | None = Field(default=None, max_length=40)
    strict_table_allergens: bool = False


class JoinGroupIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    diet: Literal["veg", "jain", "eggetarian", "nonveg"]
    allergens: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("allergens")
    @classmethod
    def check_allergens(cls, v):
        for item in v:
            if len(item) > 40:
                raise ValueError("Allergen name is too long")
        return v


class AddGroupItemIn(BaseModel):
    member_id: str = Field(min_length=1, max_length=40)
    dish_id: str = Field(min_length=1, max_length=40)
    quantity: int = Field(1, ge=-10, le=10)


def _now():
    return datetime.now(timezone.utc)


def _group_payload(db: Session, group: GroupOrder):
    members = db.scalars(
        select(GroupMember).where(GroupMember.group_id == group.id).order_by(GroupMember.joined_at)
    ).all()
    items = db.execute(
        select(GroupItem, Dish, Restaurant, GroupMember)
        .join(Dish, GroupItem.dish_id == Dish.id)
        .join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .join(GroupMember, GroupItem.member_id == GroupMember.id)
        .where(GroupItem.group_id == group.id)
        .order_by(GroupMember.joined_at, Dish.id)
    ).all()

    restaurant = db.get(Restaurant, group.restaurant_id) if group.restaurant_id else None
    table_allergens = sorted({a for m in members for a in normalize_allergens(m.allergens)})

    item_list = []
    per_member: dict[str, list[dict]] = {m.id: [] for m in members}
    total = 0
    all_checks_ok = True

    for gi, d, r, m in items:
        hits = blocked_allergens(d, m.allergens)
        table_hits = blocked_allergens(d, table_allergens) if group.strict_table_allergens else []
        d_ok = diet_ok(d, m.diet)
        ok = (len(hits) == 0) and (len(table_hits) == 0) and d_ok and r.is_open
        if not ok:
            all_checks_ok = False
        subtotal = d.price * gi.quantity
        total += subtotal
        entry = {
            "id": gi.id,
            "member_id": m.id,
            "member_name": m.name,
            "member_diet": m.diet,
            "dish_id": d.id,
            "dish_name": d.name,
            "price": d.price,
            "quantity": gi.quantity,
            "subtotal": subtotal,
            "veg_type": d.veg_type,
            "jain_friendly": bool(d.jain_friendly),
            "allergens": d.allergens or [],
            "restaurant_id": r.id,
            "restaurant_name": r.name,
            "safe_for_member": ok,
            "safety_note": (
                "Verified safe"
                if ok
                else f"Blocked: {', '.join(hits or table_hits or [m.diet])}"
            ),
        }
        item_list.append(entry)
        per_member.setdefault(m.id, []).append(entry)

    member_summaries = []
    for m in members:
        m_items = per_member.get(m.id, [])
        m_total = sum(x["subtotal"] for x in m_items)
        member_summaries.append({
            "id": m.id,
            "name": m.name,
            "diet": m.diet,
            "allergens": m.allergens or [],
            "item_count": sum(x["quantity"] for x in m_items),
            "subtotal": m_total,
            "safe": all(x["safe_for_member"] for x in m_items),
        })

    return {
        "id": group.id,
        "title": group.title,
        "city": group.city,
        "restaurant_id": group.restaurant_id,
        "restaurant_name": restaurant.name if restaurant else None,
        "restaurant_is_open": restaurant.is_open if restaurant else None,
        "strict_table_allergens": group.strict_table_allergens,
        "table_allergens": table_allergens,
        "status": group.status,
        "order_id": group.order_id,
        "members": member_summaries,
        "items": item_list,
        "total": total,
        "all_checks_ok": all_checks_ok and len(item_list) > 0,
    }


@router.post("", dependencies=[Depends(rate_limit("group_create", 10, 60))])
def create_group(body: CreateGroupIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    city = body.city or user.city
    rest_id = body.restaurant_id
    if rest_id:
        r = db.get(Restaurant, rest_id)
        if not r or r.city != city:
            raise HTTPException(400, "Restaurant not found in this city")
        if not r.is_open:
            raise HTTPException(400, f"{r.name} is currently closed")

    gid = uuid.uuid4().hex[:16]
    group = GroupOrder(
        id=gid,
        host_user_id=user.id,
        title=body.title.strip(),
        city=city,
        restaurant_id=rest_id,
        strict_table_allergens=body.strict_table_allergens,
        status="OPEN",
        created_at=_now(),
    )
    db.add(group)
    db.flush()
    # Auto-add the host as the first eater using their profile
    db.add(
        GroupMember(
            id=uuid.uuid4().hex[:10],
            group_id=gid,
            name="Host",
            diet=user.diet,
            allergens=list(user.allergens or []),
            joined_at=_now(),
        )
    )
    db.commit()
    return _group_payload(db, group)


@router.get("/{group_id}")
def get_group(group_id: str, db: Session = Depends(get_db)):
    group = db.get(GroupOrder, group_id)
    if not group:
        raise HTTPException(404, "Group order not found")
    return _group_payload(db, group)


@router.get("/{group_id}/restaurants")
def group_restaurants(group_id: str, db: Session = Depends(get_db)):
    group = db.get(GroupOrder, group_id)
    if not group:
        raise HTTPException(404, "Group order not found")
    rows = db.scalars(
        select(Restaurant)
        .where(Restaurant.city == group.city, Restaurant.is_open.is_(True))
        .order_by(Restaurant.rating.desc())
        .limit(20)
    ).all()
    return [
        {"id": r.id, "name": r.name, "cuisine": r.cuisine, "rating": r.rating, "price_band": r.price_band}
        for r in rows
    ]


@router.post("/{group_id}/join", dependencies=[Depends(rate_limit("group_join", 30, 60))])
def join_group(group_id: str, body: JoinGroupIn, db: Session = Depends(get_db)):
    group = db.get(GroupOrder, group_id)
    if not group:
        raise HTTPException(404, "Group order not found")
    if group.status != "OPEN":
        raise HTTPException(400, "This group order is already placed")
    member_count = len(db.scalars(select(GroupMember.id).where(GroupMember.group_id == group_id)).all())
    if member_count >= MAX_GROUP_MEMBERS:
        raise HTTPException(400, f"Group table is full (max {MAX_GROUP_MEMBERS} diners)")
    member = GroupMember(
        id=uuid.uuid4().hex[:12],
        group_id=group_id,
        name=body.name.strip(),
        diet=body.diet,
        allergens=sorted(normalize_allergens(body.allergens)),
        joined_at=_now(),
    )
    db.add(member)
    db.commit()
    return {"member_id": member.id, "group": _group_payload(db, group)}


@router.get("/{group_id}/menu")
def group_menu(
    group_id: str,
    member_id: str | None = None,
    restaurant_id: str | None = None,
    db: Session = Depends(get_db),
):
    group = db.get(GroupOrder, group_id)
    if not group:
        raise HTTPException(404, "Group order not found")
    rid = restaurant_id or group.restaurant_id
    if not rid:
        return {"dishes": [], "restaurant": None}
    r = db.get(Restaurant, rid)
    if not r:
        raise HTTPException(404, "Restaurant not found")
    member = db.get(GroupMember, member_id) if member_id else None
    all_members = db.scalars(select(GroupMember).where(GroupMember.group_id == group_id)).all()
    table_allergens = sorted({a for m in all_members for a in normalize_allergens(m.allergens)})

    dishes = db.scalars(select(Dish).where(Dish.restaurant_id == rid).order_by(Dish.id)).all()
    out = []
    for d in dishes:
        allowed = True
        reason = None
        if member:
            if not dish_allowed_for(d, member.diet, member.allergens):
                allowed = False
                hits = blocked_allergens(d, member.allergens)
                reason = f"Contains {', '.join(hits)}" if hits else f"Not {member.diet}"
            elif group.strict_table_allergens and blocked_allergens(d, table_allergens):
                hits = blocked_allergens(d, table_allergens)
                allowed = False
                reason = f"Shared-table allergen: {', '.join(hits)}"
        out.append({
            "id": d.id,
            "name": d.name,
            "price": d.price,
            "veg_type": d.veg_type,
            "jain_friendly": bool(d.jain_friendly),
            "spice_level": d.spice_level,
            "allergens": d.allergens or [],
            "rating": d.rating,
            "allowed": allowed,
            "blocked_reason": reason,
        })
    return {
        "restaurant": {"id": r.id, "name": r.name, "cuisine": r.cuisine, "is_open": r.is_open, "rating": r.rating},
        "dishes": out,
    }


@router.post("/{group_id}/items", dependencies=[Depends(rate_limit("group_items", 60, 60))])
def add_group_item(group_id: str, body: AddGroupItemIn, db: Session = Depends(get_db)):
    group = db.get(GroupOrder, group_id)
    if not group:
        raise HTTPException(404, "Group order not found")
    if group.status != "OPEN":
        raise HTTPException(400, "This group order is already placed")
    member = db.get(GroupMember, body.member_id)
    if not member or member.group_id != group_id:
        raise HTTPException(404, "Member not found in this group")
    dish = db.get(Dish, body.dish_id)
    if not dish:
        raise HTTPException(404, "Dish not found")
    r = db.get(Restaurant, dish.restaurant_id)
    if not r or not r.is_open:
        raise HTTPException(400, "Restaurant is closed")
    if r.city != group.city:
        raise HTTPException(400, f"Restaurant does not deliver to {group.city}")

    existing = db.scalar(
        select(GroupItem).where(
            GroupItem.group_id == group_id,
            GroupItem.member_id == member.id,
            GroupItem.dish_id == dish.id,
        )
    )
    new_qty = (existing.quantity if existing else 0) + body.quantity

    if new_qty <= 0:
        if existing:
            db.delete(existing)
    else:
        if group.restaurant_id and group.restaurant_id != dish.restaurant_id:
            raise HTTPException(400, "Group order is locked to one restaurant")
        # Enforce eater's diet & allergies in code!
        hits = blocked_allergens(dish, member.allergens)
        if hits:
            raise HTTPException(
                400,
                f"Blocked for {member.name}: {dish.name} contains their allergen(s) ({', '.join(hits)})",
            )
        if not diet_ok(dish, member.diet):
            raise HTTPException(
                400,
                f"Blocked for {member.name}: {dish.name} breaks their {member.diet} diet",
            )
        if group.strict_table_allergens:
            all_members = db.scalars(select(GroupMember).where(GroupMember.group_id == group_id)).all()
            table_allergens = {a for m in all_members for a in normalize_allergens(m.allergens)}
            table_hits = blocked_allergens(dish, list(table_allergens))
            if table_hits:
                raise HTTPException(
                    400,
                    f"Blocked by strict shared-table mode: {dish.name} contains {', '.join(table_hits)}",
                )
        if not group.restaurant_id:
            group.restaurant_id = dish.restaurant_id
        if existing:
            existing.quantity = new_qty
        else:
            item_count = len(db.scalars(select(GroupItem.id).where(GroupItem.group_id == group_id)).all())
            if item_count >= MAX_GROUP_ITEMS:
                raise HTTPException(400, f"Group cart is full (max {MAX_GROUP_ITEMS} line items)")
            db.add(
                GroupItem(
                    id=uuid.uuid4().hex[:12],
                    group_id=group_id,
                    member_id=member.id,
                    dish_id=dish.id,
                    quantity=new_qty,
                )
            )
    db.commit()
    return _group_payload(db, group)


@router.post("/{group_id}/place")
def place_group_order(group_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    group = db.get(GroupOrder, group_id)
    if not group:
        raise HTTPException(404, "Group order not found")
    if group.host_user_id != user.id:
        raise HTTPException(403, "Only the host can place the group order")
    if group.status != "OPEN":
        raise HTTPException(400, "Group order already placed")
    payload = _group_payload(db, group)
    if not payload["items"]:
        raise HTTPException(400, "Group cart is empty")
    if not payload["all_checks_ok"]:
        raise HTTPException(400, "One or more items failed safety checks")

    r = db.get(Restaurant, group.restaurant_id)
    rows = db.execute(
        select(GroupItem, Dish).join(Dish, GroupItem.dish_id == Dish.id).where(GroupItem.group_id == group_id)
    ).all()
    eta = max(d.prep_minutes for _, d in rows) + travel_minutes(user, r)
    order_items = [
        {
            "dish_id": x["dish_id"],
            "name": f"{x['dish_name']} (for {x['member_name']})",
            "price": x["price"],
            "quantity": x["quantity"],
            "restaurant_id": x["restaurant_id"],
        }
        for x in payload["items"]
    ]
    order = Order(
        id=uuid.uuid4().hex,
        user_id=user.id,
        items=order_items,
        total=payload["total"],
        eta_minutes=eta,
        created_at=_now(),
    )
    db.add(order)
    group.status = "PLACED"
    group.order_id = order.id
    db.commit()
    return {"order_id": order.id, "group": _group_payload(db, group)}
