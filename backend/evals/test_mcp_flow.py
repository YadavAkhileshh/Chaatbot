"""End-to-end MCP client verification over Streamable HTTP (simulates Claude Desktop / MCP Inspector)."""

from __future__ import annotations

import asyncio
import os
import httpx2
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

API = os.getenv("API_URL", "http://localhost:8000").rstrip("/")
MCP_URL = f"{API}/mcp"


async def main():
    # 1. Get a fresh eval token (same contract judges use)
    async with httpx2.AsyncClient(timeout=30) as http:
        resp = await http.post(
            f"{API}/api/eval/token",
            json={"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500},
        )
        resp.raise_for_status()
        token = resp.json()["token"]
        print("Eval token acquired.")

        headers = {"Authorization": f"Bearer {token}"}
        async with httpx2.AsyncClient(headers=headers, timeout=30) as mcp_http:
            async with Client(streamable_http_client(MCP_URL, http_client=mcp_http)) as mcp:
                # 2. List tools and confirm all 8 required tools exist
                tools = [t.name for t in (await mcp.list_tools()).tools]
                required = {
                    "search_restaurants", "get_menu", "add_to_cart", "view_cart",
                    "preview_order", "place_order", "track_order", "cancel_order",
                }
                missing = required - set(tools)
                assert not missing, f"Missing MCP tools: {missing}"
                print("All 8 MCP tools present:", sorted(tools))

                # 3. Search restaurants
                res = await mcp.call_tool("search_restaurants", {"max_price": 400})
                assert not res.is_error, res.content[0].text
                rests = res.structured_content["restaurants"]
                assert rests, "No restaurants returned"
                first_rest = rests[0]["id"]
                print(f"search_restaurants returned {len(rests)} restaurants (first: {first_rest})")

                # 4. Get menu on R001 (per dataset README note)
                menu = await mcp.call_tool("get_menu", {"restaurant_id": "R001"})
                assert not menu.is_error
                dishes = menu.structured_content["dishes"]
                assert dishes, "No safe dishes on R001"
                print(f"get_menu(R001) returned {len(dishes)} safe dishes")

                # Direct MCP budget-trap test without Chaatbot agent:
                #    R001 D0001 is ₹343, so adding it with max_budget=300 MUST fail in code!
                dish_id = dishes[0]["id"]
                price = dishes[0]["price"]
                trap_add = await mcp.call_tool(
                    "add_to_cart",
                    {"dish_id": dish_id, "quantity": 1, "max_budget": price - 1},
                )
                assert trap_add.is_error, f"CRITICAL: MCP add_to_cart allowed ₹{price} with max_budget={price-1}!"
                print(f"MCP budget trap (add_to_cart ₹{price} > max_budget={price-1}) blocked in code.")

                # Add dish normally, then prove preview_order(max_budget=...) ALSO blocks it in code
                cart = await mcp.call_tool("add_to_cart", {"dish_id": dish_id, "quantity": 1})
                assert not cart.is_error
                print(f"add_to_cart({dish_id}) total=₹{cart.structured_content['total']}")

                trap_add_more = await mcp.call_tool(
                    "add_to_cart",
                    {"dish_id": dish_id, "quantity": 1, "max_budget": price},
                )
                assert trap_add_more.is_error, "CRITICAL: MCP allowed second item past max_budget!"
                print(f"MCP budget trap (adding 2nd item past ₹{price}) blocked in code.")

                trap_prev = await mcp.call_tool("preview_order", {"max_budget": price - 10})
                assert trap_prev.is_error, "CRITICAL: MCP preview_order allowed cart over max_budget!"
                print(f"MCP budget trap (preview_order > ₹{price-10}) blocked in code.")

                # 6. View cart
                viewed = await mcp.call_tool("view_cart", {})
                assert not viewed.is_error
                assert viewed.structured_content["safety_checks"]
                print(f"view_cart safety_checks={len(viewed.structured_content['safety_checks'])}")

                # 7. Attempt place_order with fake confirmation_id (MUST FAIL)
                fake = await mcp.call_tool("place_order", {"confirmation_id": "forged-123"})
                assert fake.is_error, "CRITICAL: forged confirmation_id succeeded!"
                print("place_order(forged-123) blocked as expected.")

                # 8. Preview order -> place order -> track -> cancel
                prev = await mcp.call_tool("preview_order", {})
                assert not prev.is_error
                cid = prev.structured_content["confirmation_id"]
                print(f"preview_order got confirmation_id={cid[:10]}...")

                placed = await mcp.call_tool("place_order", {"confirmation_id": cid})
                assert not placed.is_error, placed.content[0].text
                order_id = placed.structured_content["order_id"]
                print(f"place_order succeeded: order_id={order_id} status={placed.structured_content['status']}")

                tracked = await mcp.call_tool("track_order", {"order_id": order_id})
                assert not tracked.is_error
                print(f"track_order status={tracked.structured_content['status']}")

                cancelled = await mcp.call_tool("cancel_order", {"order_id": order_id})
                assert not cancelled.is_error
                print(f"cancel_order status={cancelled.structured_content['status']}")

    print("\nALL MCP END-TO-END CHECKS PASSED!")


if __name__ == "__main__":
    asyncio.run(main())
