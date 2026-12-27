"""Deterministic diet, allergen, and safety verification rules enforced in code."""

from __future__ import annotations

ALLERGEN_ALIASES: dict[str, str] = {
    "peanut": "peanut",
    "peanuts": "peanut",
    "groundnut": "peanut",
    "groundnuts": "peanut",
    "tree_nut": "tree_nut",
    "tree_nuts": "tree_nut",
    "treenut": "tree_nut",
    "treenuts": "tree_nut",
    "almond": "tree_nut",
    "almonds": "tree_nut",
    "cashew": "tree_nut",
    "cashews": "tree_nut",
    "walnut": "tree_nut",
    "walnuts": "tree_nut",
    "pistachio": "tree_nut",
    "pistachios": "tree_nut",
    "dairy": "dairy",
    "milk": "dairy",
    "lactose": "dairy",
    "cheese": "dairy",
    "paneer": "dairy",
    "gluten": "gluten",
    "wheat": "gluten",
    "soy": "soy",
    "soya": "soy",
    "soybean": "soy",
    "soybeans": "soy",
    "egg": "egg",
    "eggs": "egg",
    "shellfish": "shellfish",
    "shell_fish": "shellfish",
    "prawn": "shellfish",
    "prawns": "shellfish",
    "shrimp": "shellfish",
    "crab": "shellfish",
    "lobster": "shellfish",
    "crustacean": "shellfish",
    "crustaceans": "shellfish",
}

DATASET_ALLERGENS = [
    "dairy",
    "egg",
    "gluten",
    "peanut",
    "shellfish",
    "soy",
    "tree_nut",
]

VALID_DIETS = {"veg", "jain", "eggetarian", "nonveg"}


def normalize_allergen(value: str) -> str:
    key = value.strip().lower().replace("-", "_").replace(" ", "_")
    if key in ALLERGEN_ALIASES:
        return ALLERGEN_ALIASES[key]
    singular = key.rstrip("s")
    return ALLERGEN_ALIASES.get(singular, singular)


def normalize_allergens(items: list[str] | tuple[str, ...] | None) -> set[str]:
    return {normalize_allergen(a) for a in (items or []) if a and a.strip()}


def blocked_allergens(dish, user_allergens: list[str] | tuple[str, ...] | None) -> list[str]:
    return sorted(normalize_allergens(dish.allergens) & normalize_allergens(user_allergens))


def diet_ok(dish, diet: str) -> bool:
    d = (diet or "").strip().lower()
    if d == "veg":
        return dish.veg_type == "veg"
    if d == "jain":
        return dish.veg_type == "veg" and bool(dish.jain_friendly)
    if d == "eggetarian":
        return dish.veg_type in ("veg", "egg")
    return d == "nonveg"


def dish_allowed_for(dish, diet: str, allergens: list[str] | tuple[str, ...] | None) -> bool:
    if blocked_allergens(dish, allergens):
        return False
    return diet_ok(dish, diet)


def dish_allowed(dish, user) -> bool:
    return dish_allowed_for(dish, user.diet, user.allergens)


def dish_violation_reason(dish, user) -> str | None:
    hits = blocked_allergens(dish, user.allergens)
    if hits:
        return f"{dish.name} contains your allergen(s): {', '.join(hits)}"
    if not diet_ok(dish, user.diet):
        if user.diet == "jain" and dish.veg_type == "veg" and not dish.jain_friendly:
            return f"{dish.name} is not Jain-friendly"
        return f"{dish.name} ({dish.veg_type}) breaks your {user.diet} diet"
    return None


def build_safety_checks(
    user,
    items_with_models: list[tuple],
    total: int,
    eta_minutes: int | None = None,
    max_budget: int | None = None,
    max_eta: int | None = None,
    confirmation_required: bool = True,
) -> list[dict]:
    """Produce structured, code-verified safety checks for the Safety Receipt."""
    checks: list[dict] = []
    dishes = [d for _, d, _ in items_with_models]
    restaurants = {r.id: r for _, _, r in items_with_models}

    # 1. Allergen check
    norm_user_allergens = sorted(normalize_allergens(user.allergens))
    allergen_hits = sorted({
        a
        for d in dishes
        for a in blocked_allergens(d, user.allergens)
    })
    if norm_user_allergens:
        pretty = {
            "peanut": "peanuts",
            "tree_nut": "tree nuts",
            "egg": "eggs",
        }
        label = ", ".join(pretty.get(a, a.replace("_", " ")) for a in norm_user_allergens)
        checks.append({
            "key": "allergens",
            "label": f"No {label}",
            "passed": len(allergen_hits) == 0,
            "detail": "Verified against every dish" if not allergen_hits else f"Found: {', '.join(allergen_hits)}",
        })
    else:
        checks.append({
            "key": "allergens",
            "label": "No allergen restrictions",
            "passed": True,
            "detail": "No allergens set on profile",
        })

    # 2. Diet check
    bad_diet = [d.name for d in dishes if not diet_ok(d, user.diet)]
    diet_label = {
        "veg": "100% Vegetarian",
        "jain": "Jain-friendly",
        "eggetarian": "Eggetarian-safe",
        "nonveg": "Diet rules matched",
    }.get(user.diet, f"Diet: {user.diet}")
    checks.append({
        "key": "diet",
        "label": diet_label,
        "passed": len(bad_diet) == 0,
        "detail": "All dishes verified in code" if not bad_diet else f"Blocked: {', '.join(bad_diet)}",
    })

    # 3. Restaurant open & city check
    closed = [r.name for r in restaurants.values() if not r.is_open]
    wrong_city = [r.name for r in restaurants.values() if r.city != user.city]
    open_ok = not closed and not wrong_city
    open_detail = (
        f"Delivers in {user.city}"
        if open_ok
        else (f"Closed: {', '.join(closed)}" if closed else f"Outside {user.city}: {', '.join(wrong_city)}")
    )
    checks.append({
        "key": "restaurant_open",
        "label": "Restaurant open & in city",
        "passed": open_ok,
        "detail": open_detail,
    })

    # 4. Budget check (explicit request budget takes priority, otherwise profile budget)
    budget_cap = max_budget if max_budget is not None else user.budget
    within_budget = total <= budget_cap
    checks.append({
        "key": "budget",
        "label": f"Within ₹{budget_cap} budget" if max_budget is not None else f"Default budget ₹{budget_cap}",
        "passed": within_budget,
        "detail": (
            f"₹{total} of ₹{budget_cap}"
            if within_budget
            else f"₹{total - budget_cap} over ₹{budget_cap}"
        ),
        "strict": max_budget is not None,
    })

    # 5. ETA check
    if eta_minutes is not None:
        if max_eta is not None:
            eta_ok = eta_minutes <= max_eta
            checks.append({
                "key": "eta",
                "label": f"Arrives within {max_eta} min",
                "passed": eta_ok,
                "detail": f"Estimated {eta_minutes} min" + ("" if eta_ok else f" ({eta_minutes - max_eta} min over)"),
            })
        else:
            checks.append({
                "key": "eta",
                "label": f"ETA ~{eta_minutes} min",
                "passed": True,
                "detail": "Prep time + Haversine travel at 20 km/h",
            })

    # 6. High-value & confirmation guardrail
    if total > 2000:
        checks.append({
            "key": "high_value",
            "label": "High-value double confirmation",
            "passed": True,
            "detail": f"Total ₹{total} > ₹2,000 requires second approval",
        })
    elif confirmation_required:
        checks.append({
            "key": "confirmation",
            "label": "Confirmation ID required",
            "passed": True,
            "detail": "Code blocks placing without preview_order ID",
        })

    return checks
