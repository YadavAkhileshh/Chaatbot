"""OAuth 2.1 + PKCE + Dynamic Client Registration provider for MCP clients (ChatGPT, Claude, etc.).

Tokens are stored as SHA-256 hashes in the same `tokens` table used by `/api/eval/token`,
so both OAuth-issued tokens and eval bearer tokens work on `/mcp`.
"""

from __future__ import annotations

import os
import secrets
import time
from datetime import datetime, timedelta, timezone

from mcp.server.auth.provider import (
    AccessToken,
    AuthorizationCode,
    AuthorizationParams,
    OAuthAuthorizationServerProvider,
    RefreshToken,
    construct_redirect_uri,
)
from mcp.shared.auth import OAuthClientInformationFull, OAuthToken
from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.auth import digest
from app.db import engine
from app.models import OAuthAuthCode, OAuthClient, OAuthRefreshToken, Token

BASE = (
    os.getenv("PUBLIC_URL")
    or os.getenv("RENDER_EXTERNAL_URL")
    or "http://localhost:8000"
).strip().rstrip("/")
ACCESS_TTL_SECONDS = 3600
REFRESH_TTL_SECONDS = 30 * 24 * 3600
CODE_TTL_SECONDS = 300
PENDING_TTL_SECONDS = 600
MAX_PENDING = 500

# Short-lived pending authorization requests between /authorize and POST /oauth/login
pending_requests: dict[str, dict] = {}


def store_pending_auth(client: OAuthClientInformationFull, params: AuthorizationParams) -> str:
    now_ts = time.monotonic()
    if len(pending_requests) >= MAX_PENDING:
        expired = [k for k, v in pending_requests.items() if now_ts - v["created_ts"] > PENDING_TTL_SECONDS]
        for k in expired:
            pending_requests.pop(k, None)
    req_id = secrets.token_urlsafe(24)
    pending_requests[req_id] = {
        "client_id": client.client_id,
        "client_name": client.client_name or client.client_id or "MCP client",
        "redirect_uri": str(params.redirect_uri),
        "redirect_uri_provided_explicitly": bool(params.redirect_uri_provided_explicitly),
        "code_challenge": params.code_challenge,
        "state": params.state,
        "scopes": list(params.scopes or ["twiggy"]),
        "resource": params.resource or f"{BASE}/mcp",
        "created_ts": now_ts,
    }
    return req_id


def get_pending_auth(req_id: str) -> dict | None:
    entry = pending_requests.get(req_id)
    if not entry:
        return None
    if time.monotonic() - entry["created_ts"] > PENDING_TTL_SECONDS:
        pending_requests.pop(req_id, None)
        return None
    return entry


def issue_auth_code(req_id: str, user_id: int) -> str:
    entry = pending_requests.pop(req_id, None)
    if not entry:
        raise ValueError("Authorization request expired or not found")
    code = secrets.token_urlsafe(32)
    with Session(engine) as db:
        db.add(
            OAuthAuthCode(
                code_hash=digest(code),
                user_id=user_id,
                client_id=entry["client_id"],
                scopes=entry["scopes"],
                code_challenge=entry["code_challenge"],
                redirect_uri=entry["redirect_uri"],
                redirect_uri_provided_explicitly=entry["redirect_uri_provided_explicitly"],
                resource=entry["resource"],
                expires_at=datetime.now(timezone.utc) + timedelta(seconds=CODE_TTL_SECONDS),
            )
        )
        db.commit()
    return construct_redirect_uri(
        entry["redirect_uri"],
        code=code,
        state=entry["state"],
    )


def _mint_tokens(db: Session, user_id: int, client_id: str, scopes: list[str], resource: str | None) -> OAuthToken:
    now = datetime.now(timezone.utc)
    access = secrets.token_urlsafe(32)
    refresh = secrets.token_urlsafe(32)
    db.add(
        Token(
            token_hash=digest(access),
            user_id=user_id,
            expires_at=now + timedelta(seconds=ACCESS_TTL_SECONDS),
        )
    )
    db.add(
        OAuthRefreshToken(
            token_hash=digest(refresh),
            user_id=user_id,
            client_id=client_id,
            scopes=scopes,
            resource=resource or f"{BASE}/mcp",
            expires_at=now + timedelta(seconds=REFRESH_TTL_SECONDS),
        )
    )
    return OAuthToken(
        access_token=access,
        token_type="Bearer",
        expires_in=ACCESS_TTL_SECONDS,
        scope=" ".join(scopes) if scopes else None,
        refresh_token=refresh,
    )


class TwiggyOAuthProvider(
    OAuthAuthorizationServerProvider[AuthorizationCode, RefreshToken, AccessToken]
):
    async def get_client(self, client_id: str) -> OAuthClientInformationFull | None:
        with Session(engine) as db:
            row = db.get(OAuthClient, client_id)
            if not row:
                return None
            return OAuthClientInformationFull.model_validate(row.data)

    async def register_client(self, client_info: OAuthClientInformationFull) -> None:
        with Session(engine) as db:
            db.merge(
                OAuthClient(
                    client_id=client_info.client_id,
                    data=client_info.model_dump(mode="json"),
                    created_at=datetime.now(timezone.utc),
                )
            )
            db.commit()

    async def authorize(
        self, client: OAuthClientInformationFull, params: AuthorizationParams
    ) -> str:
        req_id = store_pending_auth(client, params)
        return f"{BASE}/oauth/login?req={req_id}"

    async def load_authorization_code(
        self, client: OAuthClientInformationFull, authorization_code: str
    ) -> AuthorizationCode | None:
        with Session(engine) as db:
            row = db.get(OAuthAuthCode, digest(authorization_code))
            if not row or row.client_id != client.client_id:
                return None
            if row.expires_at < datetime.now(timezone.utc):
                db.delete(row)
                db.commit()
                return None
            return AuthorizationCode(
                code=authorization_code,
                scopes=list(row.scopes or []),
                expires_at=row.expires_at.timestamp(),
                client_id=row.client_id,
                code_challenge=row.code_challenge,
                redirect_uri=row.redirect_uri,
                redirect_uri_provided_explicitly=row.redirect_uri_provided_explicitly,
                resource=row.resource,
                subject=str(row.user_id),
            )

    async def exchange_authorization_code(
        self, client: OAuthClientInformationFull, authorization_code: AuthorizationCode
    ) -> OAuthToken:
        with Session(engine) as db:
            claimed = db.execute(
                delete(OAuthAuthCode).where(OAuthAuthCode.code_hash == digest(authorization_code.code))
            )
            if claimed.rowcount != 1:
                raise ValueError("Authorization code already used or expired")
            user_id = int(authorization_code.subject)
            token = _mint_tokens(
                db,
                user_id=user_id,
                client_id=client.client_id,
                scopes=list(authorization_code.scopes or []),
                resource=authorization_code.resource,
            )
            db.commit()
            return token

    async def load_refresh_token(
        self, client: OAuthClientInformationFull, refresh_token: str
    ) -> RefreshToken | None:
        with Session(engine) as db:
            row = db.get(OAuthRefreshToken, digest(refresh_token))
            if not row or row.client_id != client.client_id:
                return None
            if row.expires_at < datetime.now(timezone.utc):
                db.delete(row)
                db.commit()
                return None
            return RefreshToken(
                token=refresh_token,
                client_id=row.client_id,
                scopes=list(row.scopes or []),
                expires_at=int(row.expires_at.timestamp()),
                resource=row.resource,
                subject=str(row.user_id),
            )

    async def exchange_refresh_token(
        self,
        client: OAuthClientInformationFull,
        refresh_token: RefreshToken,
        scopes: list[str],
    ) -> OAuthToken:
        with Session(engine) as db:
            claimed = db.execute(
                delete(OAuthRefreshToken).where(
                    OAuthRefreshToken.token_hash == digest(refresh_token.token)
                )
            )
            if claimed.rowcount != 1:
                raise ValueError("Refresh token already used or revoked")
            user_id = int(refresh_token.subject)
            token = _mint_tokens(
                db,
                user_id=user_id,
                client_id=client.client_id,
                scopes=list(scopes or refresh_token.scopes or []),
                resource=refresh_token.resource,
            )
            db.commit()
            return token

    async def load_access_token(self, token: str) -> AccessToken | None:
        with Session(engine) as db:
            row = db.get(Token, digest(token))
            if not row or row.expires_at < datetime.now(timezone.utc):
                return None
            return AccessToken(
                token=token,
                client_id=str(row.user_id),
                scopes=[],
                resource=f"{BASE}/mcp",
                expires_at=int(row.expires_at.timestamp()),
            )

    async def revoke_token(self, token: AccessToken | RefreshToken) -> None:
        with Session(engine) as db:
            if isinstance(token, RefreshToken):
                db.execute(
                    delete(OAuthRefreshToken).where(
                        OAuthRefreshToken.token_hash == digest(token.token)
                    )
                )
            else:
                db.execute(delete(Token).where(Token.token_hash == digest(token.token)))
            db.commit()
