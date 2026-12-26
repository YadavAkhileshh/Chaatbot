import asyncio
import json

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth import current_user, get_db
from app.db import engine
from app.models import User
from app.services import orders

router = APIRouter(prefix="/api")


class Add(BaseModel):
    dish_id: str = Field(min_length=1, max_length=40)
    quantity: int = Field(1, ge=-20, le=20)
    max_budget: int | None = Field(default=None, gt=0, le=100_000)


class PreviewIn(BaseModel):
    max_budget: int | None = Field(default=None, gt=0, le=100_000)
    max_eta: int | None = Field(default=None, gt=0, le=240)


class Place(BaseModel):
    confirmation_id: str = Field(min_length=1, max_length=100)
    confirm_high_value: bool = False


@router.get("/cart")
def view(
    max_budget: int | None = Query(default=None),
    max_eta: int | None = Query(default=None),
    user=Depends(current_user),
    db=Depends(get_db),
):
    return orders.view_cart(db, user, max_budget=max_budget, max_eta=max_eta)


@router.post("/cart")
def add(body: Add, user=Depends(current_user), db=Depends(get_db)):
    return orders.add_to_cart(db, user, body.dish_id, body.quantity, max_budget=body.max_budget)


@router.delete("/cart")
def clear(user=Depends(current_user), db=Depends(get_db)):
    return orders.clear_cart(db, user)


@router.post("/orders/preview")
def preview(
    body: PreviewIn | None = None,
    user=Depends(current_user),
    db=Depends(get_db),
):
    return orders.preview_order(
        db,
        user,
        max_budget=body.max_budget if body else None,
        max_eta=body.max_eta if body else None,
    )


@router.post("/orders")
def place(body: Place, user=Depends(current_user), db=Depends(get_db)):
    return orders.place_order(db, user, body.confirmation_id, body.confirm_high_value)


@router.get("/orders")
def list_my_orders(user=Depends(current_user), db=Depends(get_db)):
    return {"orders": orders.list_orders(db, user)}


@router.get("/orders/{order_id}")
def track(order_id: str, user=Depends(current_user), db=Depends(get_db)):
    return orders.track_order(db, user, order_id)


@router.get("/orders/{order_id}/stream")
async def track_stream(order_id: str, user=Depends(current_user)):
    """Stream order status changes live via Server-Sent Events (G3)."""
    user_id = user.id

    async def events():
        last_status = None
        for _ in range(90):
            with Session(engine) as db:
                u = db.get(User, user_id)
                try:
                    data = orders.track_order(db, u, order_id)
                except orders.OrderError as exc:
                    yield f"event: error\ndata: {json.dumps({'error': str(exc)})}\n\n"
                    return
            if data["status"] != last_status:
                last_status = data["status"]
                yield f"event: status\ndata: {json.dumps(data)}\n\n"
            if last_status in ("DELIVERED", "CANCELLED"):
                return
            await asyncio.sleep(3)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/orders/{order_id}/cancel")
def cancel(order_id: str, user=Depends(current_user), db=Depends(get_db)):
    return orders.cancel_order(db, user, order_id)
