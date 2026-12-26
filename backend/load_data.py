import json
from pathlib import Path
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session
from app.db import Base, engine
from app.models import Dish, Restaurant

DATA = Path(__file__).parent.parent / "data"

def read(name):
    path = next(DATA.rglob(name))
    return json.loads(path.read_text(encoding="utf-8"))

Base.metadata.create_all(engine)

with Session(engine) as session:
    for model, file in [(Restaurant, "restaurants.json"), (Dish, "dishes.json")]:
        session.execute(insert(model).on_conflict_do_nothing(), read(file))
    session.commit()

    print("Restaurants:", session.scalar(select(func.count()).select_from(Restaurant)))
    print("Dishes:", session.scalar(select(func.count()).select_from(Dish)))
    print("Allergens:", sorted({a for d in read("dishes.json") for a in d["allergens"]}))