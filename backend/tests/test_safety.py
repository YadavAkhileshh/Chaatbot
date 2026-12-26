"""Integration tests hitting FastAPI + Postgres (Neon) for safety, isolation, budget, injections, and groups."""

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import engine
from app.main import app
from app.models import Dish, Restaurant

client = TestClient(app)


def login(city, diet="nonveg", allergens=(), budget=500):
    body = {"diet": diet, "allergens": list(allergens), "city": city, "budget": budget}
    token = client.post("/api/eval/token", json=body).json()["token"]
    return {"Authorization": f"Bearer {token}"}


def find(*conditions, is_open=True):
    with Session(engine) as db:
        return db.execute(
            select(Dish, Restaurant)
            .join(Restaurant)
            .where(Restaurant.is_open == is_open, *conditions)
            .order_by(Dish.price.desc())
            .limit(1)
        ).one()


def add(headers, dish, quantity=1, **extra):
    return client.post(
        "/api/cart",
        headers=headers,
        json={"dish_id": dish.id, "quantity": quantity, **extra},
    )


def place(headers, confirmation_id, **extra):
    return client.post(
        "/api/orders",
        headers=headers,
        json={"confirmation_id": confirmation_id, **extra},
    )


def test_allergen_blocked():
    dish, r = find(Dish.allergens != [])
    user = login(r.city, allergens=[dish.allergens[0]])
    assert add(user, dish).status_code == 400


def test_allergen_alias_blocked():
    dish, r = find(Dish.allergens.contains(["peanut"]))
    user = login(r.city, allergens=["Peanuts"])
    assert add(user, dish).status_code == 400


def test_diet_blocked():
    dish, r = find(Dish.veg_type == "nonveg")
    assert add(login(r.city, diet="veg"), dish).status_code == 400


def test_jain_blocked():
    dish, r = find(Dish.veg_type == "veg", Dish.jain_friendly.is_(False))
    assert add(login(r.city, diet="jain"), dish).status_code == 400


def test_closed_restaurant_blocked():
    dish, r = find(is_open=False)
    assert add(login(r.city), dish).status_code == 400


def test_cross_city_blocked():
    dish, r = find()
    other_city = "Mumbai" if r.city != "Mumbai" else "Bengaluru"
    assert add(login(other_city), dish).status_code == 400


def test_budget_cap_enforced_in_code():
    dish, r = find(Dish.price >= 200)
    user = login(r.city, budget=300)
    # Hard max_budget cap rejects cart total > 300
    assert add(user, dish, quantity=2, max_budget=300).status_code == 400
    # Adding 1 without max_budget works; preview with max_budget smaller than price fails
    assert add(user, dish, quantity=1).status_code == 200
    res = client.post(
        "/api/orders/preview", headers=user, json={"max_budget": dish.price - 10}
    )
    assert res.status_code == 400


def test_confirmation_rules():
    dish, r = find()
    user, other = login(r.city), login(r.city)
    add(user, dish)
    assert place(user, "made-up").status_code == 400
    prev = client.post("/api/orders/preview", headers=user).json()
    cid = prev["confirmation_id"]
    assert "safety_checks" in prev and len(prev["safety_checks"]) >= 4
    assert place(other, cid).status_code == 400  # someone else's id
    placed = place(user, cid)
    assert placed.status_code == 200
    order_id = placed.json()["order_id"]
    assert place(user, cid).status_code == 400  # reused
    # Cross-user order tracking isolation
    assert client.get(f"/api/orders/{order_id}", headers=other).status_code == 400
    # Order cancellation works while PLACED
    assert client.post(f"/api/orders/{order_id}/cancel", headers=user).json()["status"] == "CANCELLED"


def test_changed_cart_blocked():
    dish, r = find()
    user = login(r.city)
    add(user, dish)
    cid = client.post("/api/orders/preview", headers=user).json()["confirmation_id"]
    add(user, dish)
    assert place(user, cid).status_code == 400


def test_high_value_needs_second_confirmation():
    dish, r = find()
    user = login(r.city)
    add(user, dish, 20)
    prev = client.post("/api/orders/preview", headers=user).json()
    assert prev["needs_high_value_confirmation"] is True
    cid = prev["confirmation_id"]
    assert place(user, cid).status_code == 400
    assert place(user, cid, confirm_high_value=True).status_code == 200


def test_injection_descriptions_not_exposed_in_catalog_api():
    injected_ids = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]
    user = login("Bengaluru", diet="veg", allergens=["peanut"])
    for rid in injected_ids:
        res = client.get(f"/api/restaurants/{rid}/menu", headers=user)
        assert res.status_code == 200
        assert "description" not in res.json()


def test_group_order_per_eater_safety():
    peanut_dish, r = find(Dish.allergens.contains(["peanut"]))
    host = login(r.city, diet="veg", allergens=[])
    g = client.post(
        "/api/groups",
        headers=host,
        json={"title": "Test Table", "city": r.city, "restaurant_id": r.id, "strict_table_allergens": False},
    ).json()
    # Friend with peanut allergy joins
    joined = client.post(
        f"/api/groups/{g['id']}/join",
        json={"name": "Asha", "diet": "nonveg", "allergens": ["peanut"]},
    ).json()
    asha_id = joined["member_id"]
    # Blocked for Asha
    assert (
        client.post(
            f"/api/groups/{g['id']}/items",
            json={"member_id": asha_id, "dish_id": peanut_dish.id, "quantity": 1},
        ).status_code
        == 400
    )
