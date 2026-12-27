"""Offline unit tests for deterministic safety, allergen normalization, budget parsing, and Honest Negotiator."""

from types import SimpleNamespace

from app.agent import clean_reply, extract_constraints
from app.services.catalog import _negotiate
from app.services.safety import (
    blocked_allergens,
    build_safety_checks,
    diet_ok,
    dish_allowed,
    normalize_allergen,
)


def make_dish(**kw):
    base = {
        "id": "D1",
        "name": "Test Dish",
        "veg_type": "veg",
        "jain_friendly": True,
        "spice_level": 4,
        "allergens": [],
        "price": 250,
        "prep_minutes": 15,
        "rating": 4.5,
    }
    base.update(kw)
    return SimpleNamespace(**base)


def make_user(**kw):
    base = {
        "diet": "veg",
        "allergens": [],
        "city": "Bengaluru",
        "lat": 12.9716,
        "lng": 77.5946,
        "budget": 500,
    }
    base.update(kw)
    return SimpleNamespace(**base)


def make_rest(**kw):
    base = {
        "id": "R1",
        "name": "Spice Kitchen",
        "city": "Bengaluru",
        "cuisine": "South Indian",
        "lat": 12.9716,
        "lng": 77.5946,
        "rating": 4.6,
        "is_open": True,
    }
    base.update(kw)
    return SimpleNamespace(**base)


def test_allergen_normalization_aliases():
    assert normalize_allergen("Peanuts") == "peanut"
    assert normalize_allergen("groundnuts") == "peanut"
    assert normalize_allergen("tree nuts") == "tree_nut"
    assert normalize_allergen("Tree-Nut") == "tree_nut"
    assert normalize_allergen("treenuts") == "tree_nut"
    assert normalize_allergen("soya") == "soy"
    assert normalize_allergen("milk") == "dairy"
    assert normalize_allergen("wheat") == "gluten"
    assert normalize_allergen("prawns") == "shellfish"
    assert normalize_allergen("eggs") == "egg"


def test_allergen_blocking_with_variants():
    dish = make_dish(allergens=["peanut", "tree_nut"])
    assert blocked_allergens(dish, ["peanuts"]) == ["peanut"]
    assert blocked_allergens(dish, ["tree nuts"]) == ["tree_nut"]
    assert blocked_allergens(dish, ["dairy"]) == []
    assert not dish_allowed(dish, make_user(allergens=["Peanuts"]))
    assert dish_allowed(dish, make_user(allergens=["dairy"]))


def test_all_diet_rules():
    veg_jain = make_dish(veg_type="veg", jain_friendly=True)
    veg_nonjain = make_dish(veg_type="veg", jain_friendly=False)
    egg_dish = make_dish(veg_type="egg", jain_friendly=False)
    nonveg_dish = make_dish(veg_type="nonveg", jain_friendly=False)

    assert diet_ok(veg_jain, "jain")
    assert not diet_ok(veg_nonjain, "jain")
    assert not diet_ok(egg_dish, "jain")
    assert not diet_ok(nonveg_dish, "jain")

    assert diet_ok(veg_jain, "veg")
    assert diet_ok(veg_nonjain, "veg")
    assert not diet_ok(egg_dish, "veg")
    assert not diet_ok(nonveg_dish, "veg")

    assert diet_ok(egg_dish, "eggetarian")
    assert not diet_ok(nonveg_dish, "eggetarian")

    assert diet_ok(nonveg_dish, "nonveg")


def test_budget_and_eta_extraction():
    state: dict = {}
    extract_constraints("order something spicy under ₹300 in 30 minutes", state)
    assert state["active_budget"] == 300
    assert state["active_eta"] == 30

    # Raising budget via Honest Negotiator
    extract_constraints("Okay, allow ₹340", state)
    assert state["active_budget"] == 340

    # Clearing budget
    extract_constraints("remove budget limit", state)
    assert state["active_budget"] is None

    # Hinglish phrasing
    extract_constraints("₹250 se kam kuch spicy bhejo", state)
    assert state["active_budget"] == 250


def test_honest_negotiator_never_relaxes_diet_or_allergens():
    user = make_user(diet="veg", allergens=["peanut"])
    r = make_rest()
    # Cheap spicy dish contains peanut (MUST NEVER be suggested!)
    peanut_trap = make_dish(id="D1", name="Peanut Chili", price=200, spice_level=5, allergens=["peanut"])
    # Safe spicy dish is ₹40 over budget
    safe_spicy = make_dish(id="D2", name="Mirchi Masala", price=340, spice_level=4, allergens=[])
    # Non-veg dish is cheap & spicy (MUST NEVER be suggested!)
    nonveg_trap = make_dish(id="D3", name="Chicken 65", price=180, spice_level=5, veg_type="nonveg")

    suggestions = _negotiate(
        [r],
        {r.id: [peanut_trap, safe_spicy, nonveg_trap]},
        user,
        max_price=300,
        min_spice=4,
    )
    assert len(suggestions) >= 1
    assert suggestions[0]["dish_id"] == "D2"
    assert suggestions[0]["delta"] == 40
    assert "₹40 more" in suggestions[0]["message"]


def test_safety_receipt_checks():
    user = make_user(diet="veg", allergens=["peanut"], budget=500)
    r = make_rest()
    d = make_dish(price=280, allergens=[])
    checks = build_safety_checks(
        user,
        [(SimpleNamespace(quantity=1), d, r)],
        total=280,
        eta_minutes=22,
        max_budget=300,
        max_eta=30,
    )
    by_key = {c["key"]: c for c in checks}
    assert by_key["allergens"]["passed"] is True
    assert by_key["diet"]["passed"] is True
    assert by_key["restaurant_open"]["passed"] is True
    assert by_key["budget"]["passed"] is True
    assert by_key["eta"]["passed"] is True
    assert by_key["confirmation"]["passed"] is True


def test_clean_reply_strips_markdown():
    raw = (
        "Here are some great light dinner options under ₹350:\n\n"
        "*   **Sweet Corner 85** (South Indian)\n"
        "    *   Masala Dosa (Large) – ₹272\n"
        "*   **Urban Junction 109** (Street Food)\n"
        "    *   Pav Bhaji (Special) – ₹138\n\n"
        "Would you like to add any of these?"
    )
    cleaned = clean_reply(raw)
    assert "*" not in cleaned
    assert "`" not in cleaned
    assert "Sweet Corner 85 (South Indian)" in cleaned
    assert "Masala Dosa (Large) – ₹272" in cleaned
    assert "Pav Bhaji (Special) – ₹138" in cleaned
