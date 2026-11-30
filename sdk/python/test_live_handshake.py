# Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
# Dual-licensed under AGPLv3 and Commercial terms.
"""Explicit preview integration gate: real signatures and free discovery only.

The preview's external hostname redirects to production. Keep the async SDK's
HTTPS-only NIP-98 rule unchanged and inject a read-only proxy transport instead.
This tests the real preview documents, not live NIP-98 authorization or payments.
"""

import json
from pathlib import Path
import sys
import unittest

import httpx
from sdk.python.bitcoin_stratigraphy_enterprise.client import BitcoinStratigraphyClient

sys.path.insert(0, str(Path(__file__).parent / "mcp-client" / "src"))
from bitcoin_stratigraphy_mcp_client import L402Nip98Transport


class PreviewTests(unittest.TestCase):
    def test_sync_sdk_verifies_real_preview(self):
        result = BitcoinStratigraphyClient("http://localhost:80/mcp").verify_handshake()
        self.assertEqual(result["covenant"]["minYieldBps"], 2100)
        self.assertEqual(len(result["integrity"]["signedDescriptionHashes"]), 17)


class PublicPreviewProxy(httpx.AsyncBaseTransport):
    def __init__(self):
        self.inner = httpx.AsyncHTTPTransport()

    async def handle_async_request(self, request):
        path = request.url.path
        body = await request.aread()
        allowed_gets = {
            "/.well-known/jwks.json",
            "/.well-known/integrity.json",
            "/.well-known/covenant.json",
        }
        if request.method == "GET":
            assert path in allowed_gets
        else:
            assert path == "/mcp" and json.loads(body)["method"] == "tools/list"
        headers = dict(request.headers)
        for name in ("host", "authorization", "x-nostr-authorization"):
            headers.pop(name, None)
        return await self.inner.handle_async_request(
            httpx.Request(
                request.method,
                "http://localhost:80" + path,
                headers=headers,
                content=body,
            )
        )

    async def aclose(self):
        await self.inner.aclose()


class AsyncPreviewTests(unittest.IsolatedAsyncioTestCase):
    async def test_async_sdk_verifies_real_preview_without_spending(self):
        # Public unfunded fixture identity only.
        async with L402Nip98Transport(
            "00" * 31 + "01", transport=PublicPreviewProxy()
        ) as client:
            result = await client.verify_handshake()
        self.assertEqual(result["covenant"]["minYieldBps"], 2100)
        self.assertEqual(len(result["integrity"]["signedDescriptionHashes"]), 17)
