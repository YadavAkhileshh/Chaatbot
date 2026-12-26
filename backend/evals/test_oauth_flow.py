"""End-to-end test for MCP OAuth 2.1 + PKCE + Dynamic Client Registration + token refresh."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import os
import secrets
import uuid
from urllib.parse import parse_qs, urlparse

import httpx2

API = os.getenv("API_URL", "http://127.0.0.1:8000").rstrip("/")


def pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


async def main():
    async with httpx2.AsyncClient(timeout=30, follow_redirects=False) as http:
        # 1. Discovery metadata endpoints
        prm = await http.get(f"{API}/.well-known/oauth-protected-resource/mcp")
        assert prm.status_code == 200, f"PRM failed: {prm.status_code} {prm.text}"
        print("Protected resource metadata OK:", prm.json().get("resource"))

        asm = await http.get(f"{API}/.well-known/oauth-authorization-server")
        assert asm.status_code == 200, f"ASM failed: {asm.status_code} {asm.text}"
        meta = asm.json()
        print("Auth server metadata OK:", meta["authorization_endpoint"], meta["token_endpoint"])

        # 2. Dynamic Client Registration
        reg = await http.post(
            meta["registration_endpoint"],
            json={
                "client_name": "ChatGPT Test Client",
                "redirect_uris": ["http://localhost:9999/callback"],
                "grant_types": ["authorization_code", "refresh_token"],
                "response_types": ["code"],
                "token_endpoint_auth_method": "none",
            },
        )
        assert reg.status_code == 201, f"DCR failed: {reg.status_code} {reg.text}"
        client = reg.json()
        client_id = client["client_id"]
        print("Dynamic client registered:", client_id)

        # 3. Create a real user via /api/signup
        email = f"oauth-{uuid.uuid4().hex[:8]}@example.com"
        password = "test-password-123"
        su = await http.post(
            f"{API}/api/signup",
            json={
                "email": email,
                "password": password,
                "profile": {"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500},
            },
        )
        assert su.status_code == 200, su.text

        # 4. Start /authorize with PKCE S256
        verifier, challenge = pkce_pair()
        state = secrets.token_urlsafe(12)
        authz = await http.get(
            meta["authorization_endpoint"],
            params={
                "response_type": "code",
                "client_id": client_id,
                "redirect_uri": "http://localhost:9999/callback",
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "state": state,
                "resource": f"{API}/mcp",
            },
        )
        assert authz.status_code in (302, 303), f"Authorize failed: {authz.status_code} {authz.text}"
        login_url = authz.headers["location"]
        req_id = parse_qs(urlparse(login_url).query)["req"][0]
        print("Redirected to login page with req_id.")

        # 5. Fetch login HTML & submit credentials
        page = await http.get(login_url)
        assert page.status_code == 200 and "ChatGPT Test Client" in page.text

        submit = await http.post(
            f"{API}/oauth/login",
            data={"req": req_id, "email": email, "password": password},
        )
        assert submit.status_code == 302, f"Login submit failed: {submit.status_code} {submit.text}"
        cb = urlparse(submit.headers["location"])
        cb_qs = parse_qs(cb.query)
        assert cb_qs["state"][0] == state
        code = cb_qs["code"][0]
        print("Authorization code issued.")

        # 6. Exchange authorization code + PKCE verifier for access + refresh tokens
        tok = await http.post(
            meta["token_endpoint"],
            data={
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": "http://localhost:9999/callback",
                "client_id": client_id,
                "code_verifier": verifier,
                "resource": f"{API}/mcp",
            },
        )
        assert tok.status_code == 200, f"Token exchange failed: {tok.status_code} {tok.text}"
        tokens = tok.json()
        access_token = tokens["access_token"]
        refresh_token = tokens["refresh_token"]
        print("OAuth access + refresh token issued.")

        # 7. Verify the OAuth access token works against /api/me
        me = await http.get(f"{API}/api/me", headers={"Authorization": f"Bearer {access_token}"})
        assert me.status_code == 200 and me.json()["diet"] == "veg"
        print("OAuth access token verified on /api/me.")

        # 8. Refresh token rotation
        ref = await http.post(
            meta["token_endpoint"],
            data={
                "grant_type": "refresh_token",
                "refresh_token": refresh_token,
                "client_id": client_id,
                "resource": f"{API}/mcp",
            },
        )
        assert ref.status_code == 200, f"Refresh failed: {ref.status_code} {ref.text}"
        print("Refresh token rotation OK.")

    print("\nALL MCP OAUTH 2.1 CHECKS PASSED!")


if __name__ == "__main__":
    asyncio.run(main())
