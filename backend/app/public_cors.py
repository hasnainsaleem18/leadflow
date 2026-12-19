"""CORS for the public capture routes, which any website may call.

Only `/public/` routes: a business can post leads from its own page, or the hosted form can post
from the web app. Visitors send no cookies and no credentials are ever allowed, so letting any
origin in exposes nothing that a plain `curl` could not already reach. Every other route keeps
the explicit origin list (`LEADFLOW_CORS_ORIGINS`).

This sits outside the regular CORS middleware and replaces whatever it set on public routes, so
the response never carries two different `Access-Control-Allow-Origin` values.
"""

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

_PUBLIC_PREFIX = "/public/"
_ALLOWED_METHODS = "GET, POST, OPTIONS"
_EXPOSED = "X-Request-ID, Retry-After"


class PublicCorsMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not str(scope.get("path", "")).startswith(_PUBLIC_PREFIX):
            await self.app(scope, receive, send)
            return

        if scope["method"] == "OPTIONS" and _is_preflight(scope):
            # Answered here, with nothing to read from the request body or the database.
            await send(
                {
                    "type": "http.response.start",
                    "status": 204,
                    "headers": [
                        (b"access-control-allow-origin", b"*"),
                        (b"access-control-allow-methods", _ALLOWED_METHODS.encode()),
                        (b"access-control-allow-headers", b"Content-Type"),
                        (b"access-control-max-age", b"600"),
                        (b"content-length", b"0"),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": b""})
            return

        async def send_with_cors(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(raw=message["headers"])
                for name in [h for h in headers.keys() if h.startswith("access-control-")]:
                    del headers[name]
                headers["Access-Control-Allow-Origin"] = "*"
                headers["Access-Control-Expose-Headers"] = _EXPOSED
            await send(message)

        await self.app(scope, receive, send_with_cors)


def _is_preflight(scope: Scope) -> bool:
    names = {name.lower() for name, _ in scope.get("headers", [])}
    return b"origin" in names and b"access-control-request-method" in names
