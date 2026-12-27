import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.agent import router as agent_router
from app.auth import router as auth_router
from app.catalog_api import router as catalog_router
from app.db import Base, engine
from app.demo_api import router as demo_router
from app.group_api import router as group_router
from app.mcp_server import mcp, mcp_app
from app.metrics_api import router as metrics_router
from app.oauth_api import router as oauth_router
from app.orders_api import router as orders_router
from app.services.orders import OrderError
import logging

logger = logging.getLogger("chaatbot")

Base.metadata.create_all(engine)


@asynccontextmanager
async def lifespan(app):
    async with mcp.session_manager.run():
        yield


app = FastAPI(title="Chaatbot", lifespan=lifespan)
app.include_router(catalog_router)
app.include_router(auth_router)
app.include_router(orders_router)
app.include_router(agent_router)
app.include_router(group_router)
app.include_router(demo_router)
app.include_router(metrics_router)
app.include_router(oauth_router)

origins_raw = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
allowed_origins = [o.strip().rstrip("/") for o in origins_raw.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.exception_handler(OrderError)
def order_error(request, exc):
    return JSONResponse({"error": str(exc)}, status_code=400)


@app.exception_handler(Exception)
def unexpected_error(request, exc):
    logger.error("Unhandled error on %s %s: %s", request.method, request.url.path, type(exc).__name__)
    return JSONResponse({"error": "Internal server error"}, status_code=500)


app.mount("/", mcp_app)
