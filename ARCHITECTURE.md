# Chaatbot Architecture

This document explains how Chaatbot works and where safety checks run.

## Main idea

The language model picks tools and replies to the user. Python code and Postgres enforce every safety and order rule.

Any MCP client (Claude Desktop, Cursor, ChatGPT, MCP Inspector, or the web agent) connects to the same `/mcp` server and goes through the same checks.

## System layout

```mermaid
flowchart LR
    U["User (Web or Voice)"] --> W["Next.js Web App"]
    C["External MCP Client"] --> MCP["MCP Server (/mcp)"]
    W -->|"POST /api/chat/stream"| G["Chaatbot Agent (Gemini)"]
    W -->|"REST + SSE"| API["FastAPI Commerce API"]
    W -->|"POST /api/voice/transcribe"| API
    G -->|"Bearer Token"| MCP
    MCP --> SVC["Services: safety.py, catalog.py, orders.py, metrics.py"]
    API --> SVC
    SVC --> DB[("Postgres (Neon)")]
```

## Backend modules

- `backend/app/auth.py`: signup, login, profile read/update, and `POST /api/eval/token`. Passwords use `bcrypt`. Tokens are random strings stored as SHA-256 hashes with a 30-day expiry.
- `backend/app/ratelimit.py`: in-memory fixed-window rate limiter per IP. Resets on restart and works per worker.
- `backend/app/services/safety.py`: diet and allergen checks, allergen alias normalization, and `build_safety_checks()` for the safety receipt.
- `backend/app/services/catalog.py`: restaurant search, Haversine delivery ETA (`prep_minutes + max(5, ceil(km / 20 * 60))`), and closest-option suggestions when nothing matches. Diet and allergen rules are never relaxed.
- `backend/app/services/orders.py`: cart rules, optional `max_budget` and `max_eta` checks, confirmation IDs, order placement, status simulation, and cancellation.
- `backend/app/services/metrics.py`: writes tool call, blocked action, and chat latency rows to `metric_events`.
- `backend/app/mcp_server.py`: Streamable HTTP MCP server mounted at `/mcp` with OAuth 2.1 provider and 8 tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`). Restaurant descriptions are omitted from tool outputs.
- `backend/app/oauth_provider.py` and `backend/app/oauth_api.py`: dynamic client registration, PKCE S256 login/consent page (`/oauth/login`), token exchange, refresh rotation, and revocation.
- `backend/app/agent.py`: Gemini chat agent with SSE streaming, explicit budget/ETA extraction from user text, past-order context, retry/backoff on transient model errors, and voice transcription fallback. The `place_order` tool is hidden from Gemini and called in Python only after the user says yes.
- `backend/app/group_api.py`: shared group tables with per-eater diet and allergen checks and optional strict shared-table allergen mode.
- `backend/app/demo_api.py`: returns real seeded dish and restaurant IDs for the `/attacks` page.
- `backend/app/metrics_api.py`: aggregates live counts and latency percentiles for `/metrics`.
- `backend/migrations/`: Alembic migrations (`0001_initial_schema` and `0002_metrics_and_oauth`).

## Confirmation flow

```mermaid
sequenceDiagram
    participant U as User
    participant G as Chaatbot Agent
    participant M as MCP Server
    participant DB as Postgres

    U->>G: "Order something spicy under 300"
    G->>M: search_restaurants(max_price=300, min_spice=4)
    M-->>G: Safe dishes (or closest safe option)
    G->>M: add_to_cart(dish_id, max_budget=300)
    M->>DB: Check city, open status, diet, allergens, total <= 300
    G->>M: preview_order(max_budget=300)
    M->>DB: Store Confirmation row (5 min TTL, SHA-256 cart hash)
    M-->>G: Preview + safety checks + confirmation_id
    G-->>U: Show preview and ask for yes
    U->>G: "yes"
    G->>M: place_order(confirmation_id)
    M->>DB: Atomic UPDATE used=true WHERE used=false
    M-->>G: Order status PLACED
```

## Why confirmation IDs live in code

Prompts can be misled by user text or injected restaurant descriptions. A confirmation ID issued by `preview_order` prevents unauthorized orders because Postgres checks that it:

- belongs to the calling user,
- has not expired (5 minutes),
- has not already been used (atomic SQL update),
- matches the SHA-256 hash of cart items, prices, and delivery address, and
- has `confirm_high_value=true` when the total is above Rs 2,000.

## Order lifecycle

Orders move through `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, and `DELIVERED`, advancing every 30 seconds from `created_at`. Clients can poll `GET /api/orders/{order_id}` or subscribe to `GET /api/orders/{order_id}/stream` (SSE). Cancellation is allowed only while status is `PLACED` or `ACCEPTED`.

## Data isolation

- Every profile, cart, confirmation, order, and chat session belongs to one bearer token / user ID.
- Cross-user access to orders or confirmation IDs fails in code.
- Group orders (`/api/groups/{id}`) are accessible by anyone with the random 16-character link ID so friends can join without accounts. Only the signed-in host can place the group order.
