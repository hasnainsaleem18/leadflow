"""LeadFlow API application factory."""

from typing import Literal

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.auth import AuthUser, CurrentUser, build_verifier
from app.businesses import BusinessStore, install_business_errors, invites_router
from app.businesses import router as businesses_router
from app.config import Settings
from app.errors import install_error_handling
from app.forms import install_form_errors, public_router
from app.forms import router as forms_router
from app.imports import install_import_errors
from app.imports import router as imports_router
from app.leads import install_lead_errors
from app.leads import router as leads_router
from app.notes import router as notes_router
from app.protection import Limit, ProtectionMiddleware, RateLimiter
from app.public_cors import PublicCorsMiddleware
from app.stores import PostgresBusinessStore


class Health(BaseModel):
    status: Literal["ok"] = "ok"


def create_app(
    settings: Settings | None = None, business_store: BusinessStore | None = None
) -> FastAPI:
    settings = settings or Settings()
    docs_enabled = settings.environment != "production"
    app = FastAPI(
        title="LeadFlow API",
        version="0.1.0",
        docs_url="/docs" if docs_enabled else None,
        redoc_url=None,
        openapi_url="/openapi.json" if docs_enabled else None,
    )
    app.state.token_verifier = build_verifier(settings)
    if business_store is None and settings.database_url:
        business_store = PostgresBusinessStore(settings.database_url.get_secret_value())
    app.state.business_store = business_store
    # Added before error handling, so it runs inside it and its refusals get a request ID.
    app.add_middleware(
        ProtectionMiddleware,
        max_body_bytes=settings.max_body_bytes,
        max_import_bytes=settings.max_import_bytes,
        requests=RateLimiter(Limit(settings.public_requests_per_minute, 60)),
        submissions=RateLimiter(Limit(settings.public_submissions_per_10_minutes, 600)),
    )
    install_error_handling(app)
    install_business_errors(app)
    install_form_errors(app)
    install_lead_errors(app)
    install_import_errors(app)
    app.include_router(businesses_router)
    app.include_router(invites_router)
    app.include_router(forms_router)
    app.include_router(imports_router)  # before leads: '/leads/import' is not a lead id
    app.include_router(leads_router)
    app.include_router(notes_router)
    app.include_router(public_router)
    # Added last so it is outermost: error responses also carry CORS headers.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
        expose_headers=["X-Request-ID", "Retry-After"],
    )
    # Outermost: public capture routes answer to any origin, everything else keeps the list above.
    app.add_middleware(PublicCorsMiddleware)

    @app.get("/health", tags=["system"])
    def health() -> Health:
        return Health()

    @app.get("/me", tags=["auth"])
    def me(user: CurrentUser) -> AuthUser:
        return user

    return app


app = create_app()
