from fastapi import APIRouter, Depends, HTTPException
from app.auth import current_user, get_db
from app.services import catalog

router = APIRouter(prefix="/api")


@router.get("/restaurants")
def restaurants(
    cuisine: str | None = None,
    veg_only: bool = False,
    max_price: int | None = None,
    min_rating: float | None = None,
    max_eta: int | None = None,
    min_spice: int | None = None,
    query: str | None = None,
    negotiate: bool = False,
    user=Depends(current_user),
    db=Depends(get_db),
):
    return catalog.search(
        db,
        user,
        cuisine=cuisine,
        veg_only=veg_only,
        max_price=max_price,
        min_rating=min_rating,
        max_eta=max_eta,
        min_spice=min_spice,
        query=query,
        include_negotiation=negotiate,
    )


@router.get("/restaurants/{restaurant_id}/menu")
def menu(restaurant_id: str, user=Depends(current_user), db=Depends(get_db)):
    result = catalog.menu(db, user, restaurant_id)
    if not result:
        raise HTTPException(404, "Restaurant not found")
    return result
