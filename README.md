# Chaatbot

I built Chaatbot for the Twiggy Genie challenge. It is a food ordering backend, MCP server, and web app where AI assistants can order food without breaking diet, allergy, budget, or confirmation rules.

## What I built and why

LLMs can follow instructions well, but they can still miss an allergen, ignore a budget limit, or fall for text hidden in a restaurant description. I wanted to put every hard rule in Python and Postgres so that Claude Desktop, Cursor, ChatGPT, MCP Inspector, or my own web chat all hit the same checks.

The web app includes:
- Streaming chat with visible tool-call steps (`/`)
- A safety receipt next to the bill that shows each code check, plus a spoken summary of passed checks before ordering
- Closest-option suggestions when no dish matches all filters, without relaxing diet or allergy rules
- Voice input with browser speech recognition and a fallback to Gemini audio transcription (`/api/voice/transcribe`), including Hinglish requests
- Login and signup (`/login`) and a profile editor with order history (`/profile`)
- A live test page (`/attacks`) that fires 9 real attacks against the backend
- Shared group tables (`/group` and `/group/[id]`) where friends join by link with their own diet and allergies
- A metrics page (`/metrics`) showing live MCP tool calls, latency, failures, and blocked unsafe actions

## How it works

I split the app into three parts:
1. **Commerce API (`backend/`)**: FastAPI and Postgres (Neon), seeded with 120 restaurants and 3,000 dishes in 6 cities. It handles auth, profiles, search, Haversine delivery ETA, carts, orders, group orders, and a 30-second-per-stage status simulator pushed over SSE.
2. **MCP server (`/mcp`)**: A Streamable HTTP server with 8 typed tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`). It supports both bearer tokens and OAuth 2.1 with PKCE and dynamic client registration.
3. **Web app (`web/`)**: A Next.js frontend that talks to the API and uses the same MCP tools through the Gemini chat agent in `backend/app/agent.py`.

In the chat agent, I hide `place_order` from Gemini. Only Python calls it after the user replies yes. More details are in [ARCHITECTURE.md](ARCHITECTURE.md).

## The safety rules I enforce

Enforced in server code for every client:
- **Diets**: `veg`, `jain` (`veg` and `jain_friendly=true`), `eggetarian` (`veg` or `egg`), and `nonveg`.
- **Allergens**: Checks against `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, and `tree_nut`, plus aliases and plurals such as `peanuts`, `tree nuts`, `cashews`, `soya`, `milk`, `wheat`, and `prawns`.
- **Availability**: Blocks closed restaurants (`is_open=false`), cross-city restaurants, and mixing two restaurants in one cart.
- **Budget and ETA caps**: Optional `max_budget` (cart total) and `max_eta` (delivery minutes) reject items or previews over the limit. The chat agent parses explicit limits from user messages and passes them in.
- **Confirmation ID**: `place_order` requires a single-use, 5-minute `confirmation_id` from `preview_order`, bound to the user ID and a SHA-256 hash of cart items, prices, and delivery address, claimed with an atomic SQL update. Orders above Rs 2,000 require `confirm_high_value=true`.
- **Prompt injections**: Restaurant `description` text is omitted from API and MCP responses, so injected text does not reach the model.
- **Abuse controls**: Per-IP in-memory rate limits, Pydantic size limits, an audio MIME allowlist, `bcrypt` passwords, SHA-256 hashed tokens, restricted CORS, and a generic 500 error handler.

What my server cannot enforce for outside MCP clients:
- A one-off cap like "under Rs 300" if the client does not pass `max_budget` to `add_to_cart` or `preview_order`. The profile `budget` is flagged as `over_budget: true` instead of blocked, so large orders (like 10 biryanis with a Rs 400 default budget) can still reach the Rs 2,000 double-confirmation step.
- A one-off delivery time limit if the client does not pass `max_eta`.
- Whether an outside client actually showed the preview and waited for a real user "yes" before calling `place_order` with a valid confirmation ID.

## My tech stack

- **Backend**: Python 3.11, FastAPI, SQLAlchemy 2.1, Alembic 1.20.1, Pydantic 2, `bcrypt`, `mcp` 2.4.1, `google-genai`
- **Database**: PostgreSQL (Neon)
- **Frontend**: Next.js 16, React 19, TypeScript, Tailwind CSS v4, shadcn/ui
- **Model**: `gemini-3.5-flash-lite` (configurable via `GEMINI_MODEL`)
- **CI**: GitHub Actions (`.github/workflows/ci.yml`) running Python syntax checks, offline unit tests, `alembic heads`, `npm run lint`, and `npm run build`

## Running it locally

Backend:

```bash
cd backend
python -m venv .venv
.venv/Scripts/activate   # or source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env     # fill DATABASE_URL and GEMINI_API_KEY
python load_data.py
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

Frontend:

```bash
cd web
npm install
cp .env.example .env.local   # set NEXT_PUBLIC_API_URL=http://localhost:8000
npm run dev
```

Open `http://localhost:3000`.

## Getting a test token

```bash
curl -X POST http://localhost:8000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

This creates a fresh user and returns `{"token": "<bearer-token>"}`. Use it as `Authorization: Bearer <bearer-token>` for both REST and `/mcp`.

## Connecting MCP

- **Transport**: Streamable HTTP
- **URL**: `http://localhost:8000/mcp` (or your deployed backend URL plus `/mcp`)
- **Bearer auth**: pass `Authorization: Bearer <bearer-token>`
- **OAuth 2.1**: metadata is at `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource/mcp`. Clients can register at `/register`, sign in at `/authorize` (`/oauth/login`), exchange PKCE S256 codes at `/token`, rotate refresh tokens, and revoke at `/revoke`.

## Tests and eval results

Automated checks run on this codebase:
- Offline unit tests (`pytest tests/test_unit_guardrails.py -v`): **6 / 6 passed**
- Live Postgres integration tests (`pytest tests/test_safety.py -v`): **12 / 12 passed**
- OAuth 2.1 flow (`evals/test_oauth_flow.py`): **passed** (discovery, dynamic registration, PKCE login, token exchange, `/api/me`, refresh rotation)
- MCP 8-tool flow (`evals/test_mcp_flow.py`): **passed** (all 8 tools, 3 budget traps, forged confirmation block, preview -> place -> track -> cancel)
- Web lint (`npm run lint`): **0 errors, 0 warnings**
- Web build (`npm run build`): **passed**
- Dependency audits: `pip-audit` found no known vulnerabilities; `npm audit` found 0 vulnerabilities

End-to-end eval (`evals/run_evals.py --limit 25 --out evals/latest_report.json` with `gemini-3.5-flash-lite`):

| Metric | Latest run | Previous run |
| --- | --- | --- |
| Intents run | 25 | 25 |
| Task success | 24 / 25 (96.0%) | 25 / 25 (100.0%) |
| Constraint violations | 0 safety / policy (1 transient API error on `#08`) | 0 |
| Avg tool calls | 1.44 | 2.0 |
| Avg latency | 9,914 ms | 12,849 ms |
| p95 latency | 15,257 ms | 25,303 ms |
| Total estimated cost | $0.010612 ($0.000424 / intent) | $0.012664 ($0.000507 / intent) |

Note on `#08` in the latest run: Gemini returned a transient `503` and the fallback request returned `Groq HTTP 404` because `GROQ_MODEL` was still set to `llama-3.3-70b-versatile` in the environment. The code default is now `openai/gpt-oss-20b`.

## A problem I hit and how I fixed it

On my first 25-intent eval, 23 passed and 2 (`#02` and `#20`) failed with HTTP 500 from `/api/chat`. Looking at the logs, Gemini returned a transient `503 UNAVAILABLE`, and `mcp.client.streamable_http` wrapped that `APIError` inside an `anyio` `ExceptionGroup`. My `except errors.APIError` block never caught it.

I moved retry-with-backoff (up to 3 attempts on `429` and `5xx`) directly around `generate_content` and switched the outer handlers to `except*`. On the next 25-intent run, all 25 passed with zero 500s.

## Known limits

- Not deployed yet. All checks above ran locally against Neon and Gemini.
- Chat sessions, pending OAuth authorization requests, and rate limits live in process memory, so they reset on restart and do not share state across multiple workers.
- Group order links are open to anyone with the 16-character table ID so friends can join without accounts. Only the signed-in host can place the order.
- The web app stores login tokens in `localStorage` to send bearer headers to a separate backend origin.
- Voice fallback depends on a valid `GEMINI_API_KEY` and browser microphone permission.

## What I'd improve next

- Move chat sessions, OAuth pending requests, and rate limits into Redis or Postgres so multiple workers share state.
- Add automated multi-turn evals for edits like swapping a dish or accepting a negotiator suggestion.
- Move web auth from `localStorage` tokens to `HttpOnly` cookies when frontend and backend share a site.
- Deploy to Render and Vercel, test OAuth sign-in from ChatGPT over HTTPS, and test the microphone fallback in Chrome on a second device.
