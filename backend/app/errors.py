"""One JSON error shape for every failure: {"error": {code, message, request_id, details}}."""

import logging
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException
from starlette.middleware.base import RequestResponseEndpoint
from starlette.responses import Response

logger = logging.getLogger("leadflow")


def error_response(
    request: Request,
    status: int,
    code: str,
    message: str,
    details: list[dict[str, str]] | None = None,
) -> JSONResponse:
    body = {
        "code": code,
        "message": message,
        "request_id": request.state.request_id,
        "details": details or [],
    }
    return JSONResponse({"error": body}, status_code=status)


async def request_context(request: Request, call_next: RequestResponseEndpoint) -> Response:
    """Tag each request with a server-generated ID and contain unexpected errors."""
    request.state.request_id = uuid4().hex
    try:
        response = await call_next(request)
    except Exception:
        logger.exception("unhandled error request_id=%s", request.state.request_id)
        response = error_response(request, 500, "internal_error", "Something went wrong.")
    response.headers["X-Request-ID"] = request.state.request_id
    return response


async def handle_http_error(request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, HTTPException)
    code = {
        401: "unauthorized",
        403: "forbidden",
        404: "not_found",
        405: "method_not_allowed",
        409: "conflict",
        503: "service_unavailable",
    }.get(exc.status_code, "http_error")
    response = error_response(request, exc.status_code, code, str(exc.detail))
    response.headers.update(exc.headers or {})
    return response


async def handle_validation_error(request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)
    # Submitted values are left out so personal data is never echoed back.
    details = [
        {"field": ".".join(str(part) for part in err["loc"]), "message": err["msg"]}
        for err in exc.errors()
    ]
    return error_response(
        request, 422, "validation_error", "Check the highlighted fields.", details
    )


def install_error_handling(app: FastAPI) -> None:
    app.middleware("http")(request_context)
    app.add_exception_handler(HTTPException, handle_http_error)
    app.add_exception_handler(RequestValidationError, handle_validation_error)
