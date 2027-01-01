"""Runtime settings, read from LEADFLOW_* environment variables."""

from typing import Literal

from pydantic import PositiveInt, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="LEADFLOW_", env_file=".env", extra="ignore")

    environment: Literal["development", "test", "production"] = "development"
    cors_origins: list[str] = ["http://localhost:3000"]

    # Supabase access-token verification. Set the shared secret (HS256 projects) or the JWKS URL
    # (projects with asymmetric signing keys). With neither, protected routes answer 503.
    supabase_jwt_secret: SecretStr | None = None
    supabase_jwks_url: str | None = None
    jwt_audience: str = "authenticated"
    jwt_issuer: str | None = None

    # Postgres connection string for the API's own queries (the Supabase pooler URL works).
    # Queries run as the signed-in user so row-level security applies. Unset: 503 on data routes.
    database_url: SecretStr | None = None

    # Abuse protection. Limits are per client address and per API process.
    max_body_bytes: PositiveInt = 65_536
    max_import_bytes: PositiveInt = 1_048_576  # CSV lead import only
    public_requests_per_minute: PositiveInt = 120
    public_submissions_per_10_minutes: PositiveInt = 10

    @field_validator("cors_origins")
    @classmethod
    def reject_wildcard(cls, origins: list[str]) -> list[str]:
        if "*" in origins:
            raise ValueError("list explicit origins; '*' is not allowed")
        return origins
