"""HTML login and consent endpoints for MCP OAuth 2.1 authorization."""

from __future__ import annotations

import html

import bcrypt
from fastapi import APIRouter, Depends, Form, Query
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_db
from app.models import User
from app.oauth_provider import get_pending_auth, issue_auth_code
from app.ratelimit import rate_limit

router = APIRouter()


def _render_page(req_id: str, client_name: str, error: str | None = None) -> str:
    safe_req = html.escape(req_id)
    safe_client = html.escape(client_name)
    err_block = (
        f'<p class="err">{html.escape(error)}</p>' if error else ""
    )
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Connect Chaatbot</title>
  <style>
    body {{ font-family: system-ui, -apple-system, sans-serif; background: #F3F7F2; color: #1F2A24; margin: 0; padding: 32px 16px; }}
    .card {{ max-width: 400px; margin: 0 auto; background: #fff; border: 1px solid #DCE5DC; border-radius: 20px; padding: 28px; }}
    h1 {{ margin: 0 0 8px; font-size: 22px; color: #C8321F; }}
    p {{ font-size: 14px; line-height: 1.5; margin: 0 0 16px; }}
    .perms {{ background: #F8FBF8; border: 1px solid #DCE5DC; border-radius: 12px; padding: 12px 14px; font-size: 13px; margin-bottom: 18px; }}
    .perms li {{ margin: 4px 0; }}
    label {{ display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; }}
    input {{ width: 100%; box-sizing: border-box; height: 40px; border: 1px solid #CBD5CB; border-radius: 10px; padding: 0 12px; margin-bottom: 14px; font-size: 14px; }}
    button {{ width: 100%; height: 42px; border: 0; border-radius: 10px; background: #256B45; color: #fff; font-weight: 700; font-size: 14px; cursor: pointer; }}
    button:hover {{ background: #1c5435; }}
    .err {{ background: #FEECE9; color: #C8321F; padding: 10px 12px; border-radius: 10px; font-size: 13px; font-weight: 600; }}
    .note {{ font-size: 12px; color: #526158; margin-top: 14px; }}
  </style>
</head>
<body>
  <main class="card">
    <h1>Chaatbot</h1>
    <p><strong>{safe_client}</strong> wants to connect to your Chaatbot account over MCP.</p>
    <div class="perms">
      <strong>This assistant will be able to:</strong>
      <ul>
        <li>Search safe restaurants and menus for your profile</li>
        <li>Update your cart and preview orders</li>
        <li>Place orders only with a valid confirmation ID</li>
      </ul>
    </div>
    {err_block}
    <form method="post" action="/oauth/login">
      <input type="hidden" name="req" value="{safe_req}" />
      <label for="email">Email</label>
      <input id="email" name="email" type="email" required autocomplete="email" />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" required minlength="8" autocomplete="current-password" />
      <button type="submit">Sign in and allow access</button>
    </form>
    <p class="note">Your diet, allergen, budget, and confirmation checks remain enforced by server code.</p>
  </main>
</body>
</html>"""


@router.get("/oauth/login", response_class=HTMLResponse, dependencies=[Depends(rate_limit("oauth_get", 30, 60))])
def oauth_login_form(req: str = Query(..., max_length=128)):
    pending = get_pending_auth(req)
    if not pending:
        return HTMLResponse(
            "<h1>Authorization request expired</h1><p>Close this tab and start connecting again.</p>",
            status_code=400,
        )
    return HTMLResponse(_render_page(req, pending["client_name"]))


@router.post("/oauth/login", dependencies=[Depends(rate_limit("oauth_post", 15, 60))])
def oauth_login_submit(
    req: str = Form(..., max_length=128),
    email: str = Form(..., max_length=254),
    password: str = Form(..., min_length=8, max_length=72),
    db: Session = Depends(get_db),
):
    pending = get_pending_auth(req)
    if not pending:
        return HTMLResponse(
            "<h1>Authorization request expired</h1><p>Close this tab and start connecting again.</p>",
            status_code=400,
        )
    user = db.scalar(select(User).where(User.email == email.strip().lower()))
    if not user or not bcrypt.checkpw(password.encode(), user.password_hash.encode()):
        return HTMLResponse(
            _render_page(req, pending["client_name"], error="Wrong email or password."),
            status_code=401,
        )
    redirect_url = issue_auth_code(req, user.id)
    return RedirectResponse(url=redirect_url, status_code=302)
