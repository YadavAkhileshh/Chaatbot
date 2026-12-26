import hashlib, secrets, uuid
from datetime import datetime, timedelta, timezone
from typing import Literal

import bcrypt
from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import engine
from app.models import Token, User
from app.ratelimit import rate_limit
from app.services.safety import normalize_allergens

router = APIRouter()
bearer = HTTPBearer()

CITIES = {
    "Bengaluru": (12.9716, 77.5946), "Mumbai": (19.0760, 72.8777),
    "Delhi": (28.6139, 77.2090), "Hyderabad": (17.3850, 78.4867),
    "Chennai": (13.0827, 80.2707), "Pune": (18.5204, 73.8567),
}
City = Literal["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]

class Profile(BaseModel):
    diet: Literal["veg", "jain", "eggetarian", "nonveg"]
    allergens: list[str] = Field(default_factory=list, max_length=20)
    city: City
    budget: int = Field(500, gt=0, le=100_000)
    address: str = Field("City centre", min_length=1, max_length=200)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)

    @field_validator("allergens")
    @classmethod
    def check_allergens(cls, v):
        for item in v:
            if len(item) > 40:
                raise ValueError("Allergen name is too long")
        return v

class Login(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8)

    @field_validator("password")
    @classmethod
    def short_enough(cls, v):
        if len(v.encode()) > 72:
            raise ValueError("Password is too long")
        return v

class Signup(Login):
    profile: Profile

def get_db():
    with Session(engine) as db:
        yield db

def digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()

def issue_token(db: Session, user: User) -> str:
    token = secrets.token_urlsafe(32)
    expires = datetime.now(timezone.utc) + timedelta(days=30)
    db.add(Token(token_hash=digest(token), user_id=user.id, expires_at=expires))
    db.commit()
    return token

def apply_profile(user: User, p: Profile):
    lat, lng = CITIES[p.city]
    user.address, user.city, user.diet, user.budget = p.address, p.city, p.diet, p.budget
    user.allergens = sorted(normalize_allergens(p.allergens))
    user.lat = p.lat if p.lat is not None else lat
    user.lng = p.lng if p.lng is not None else lng

def create_user(db: Session, email: str, password: str, p: Profile) -> User:
    if db.scalar(select(User).where(User.email == email.lower())):
        raise HTTPException(409, "Email already registered")
    hashed = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()
    user = User(email=email.lower(), password_hash=hashed)
    apply_profile(user, p)
    db.add(user)
    db.commit()
    return user

def current_user(cred: HTTPAuthorizationCredentials = Depends(bearer),
                 db: Session = Depends(get_db)) -> User:
    row = db.get(Token, digest(cred.credentials))
    if not row or row.expires_at < datetime.now(timezone.utc):
        raise HTTPException(401, "Invalid or expired token")
    return db.get(User, row.user_id)

@router.post("/api/signup", dependencies=[Depends(rate_limit("signup", 10, 60))])
def signup(body: Signup, db: Session = Depends(get_db)):
    user = create_user(db, body.email, body.password, body.profile)
    return {"token": issue_token(db, user)}

@router.post("/api/login", dependencies=[Depends(rate_limit("login", 15, 60))])
def login(body: Login, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    if not user or not bcrypt.checkpw(body.password.encode(), user.password_hash.encode()):
        raise HTTPException(401, "Wrong email or password")
    return {"token": issue_token(db, user)}

@router.post("/api/eval/token", dependencies=[Depends(rate_limit("eval_token", 40, 60))])
def eval_token(profile: Profile, db: Session = Depends(get_db)):
    email = f"eval-{uuid.uuid4().hex}@example.com"
    user = create_user(db, email, secrets.token_urlsafe(16), profile)
    return {"token": issue_token(db, user)}

@router.get("/api/me", response_model=Profile)
def me(user: User = Depends(current_user)):
    return Profile.model_validate(user, from_attributes=True)

@router.put("/api/me/profile", response_model=Profile)
def update_me(body: Profile, user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    user = db.merge(user)
    apply_profile(user, body)
    db.commit()
    return Profile.model_validate(user, from_attributes=True)