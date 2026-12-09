"""Verify Supabase access tokens and expose the signed-in user to routes.

Only the token's signature and claims are trusted; nothing from the request body or query is.
The accepted algorithms are fixed per key source, never taken from the token header, which
blocks "alg: none" and HS/RS key-confusion attacks.
"""

from typing import Annotated, Protocol
from uuid import UUID

import jwt
from fastapi import Depends, HTTPException, Request
from pydantic import BaseModel, ValidationError

from app.config import Settings

ASYMMETRIC_ALGORITHMS = ["ES256", "RS256", "EdDSA"]
SHARED_SECRET_ALGORITHMS = ["HS256"]


class AuthUser(BaseModel):
    """The verified identity behind a request."""

    id: UUID
    email: str | None = None


class AuthError(Exception):
    """The token is missing, malformed, expired or otherwise not acceptable."""


class AuthUnavailable(Exception):
    """Verification cannot happen right now (not configured, or key server unreachable)."""


class KeyResolver(Protocol):
    def key_for(self, token: str) -> tuple[object, list[str]]:
        """Return (verification key, allowed algorithms) for this token."""


class SharedSecretKey:
    def __init__(self, secret: str) -> None:
        self._secret = secret

    def key_for(self, token: str) -> tuple[object, list[str]]:
        return self._secret, SHARED_SECRET_ALGORITHMS


class JwksKey:
    def __init__(self, url: str) -> None:
        self._client = jwt.PyJWKClient(url, cache_keys=True, timeout=5)

    def key_for(self, token: str) -> tuple[object, list[str]]:
        try:
            return self._client.get_signing_key_from_jwt(token).key, ASYMMETRIC_ALGORITHMS
        except jwt.PyJWKClientConnectionError as exc:
            raise AuthUnavailable("key server unreachable") from exc
        except jwt.PyJWTError as exc:
            raise AuthError("no matching signing key") from exc


class TokenVerifier:
    def __init__(self, resolver: KeyResolver | None, audience: str, issuer: str | None) -> None:
        self._resolver = resolver
        self._audience = audience
        self._issuer = issuer

    def verify(self, token: str) -> AuthUser:
        if self._resolver is None:
            raise AuthUnavailable("token verification is not configured")
        key, algorithms = self._resolver.key_for(token)
        try:
            claims = jwt.decode(
                token,
                key,  # type: ignore[arg-type]
                algorithms=algorithms,
                audience=self._audience,
                issuer=self._issuer,
                options={"require": ["exp", "sub", "aud"], "verify_iss": self._issuer is not None},
                leeway=10,
            )
            return AuthUser(id=UUID(str(claims["sub"])), email=_email(claims))
        except (jwt.PyJWTError, ValueError, ValidationError) as exc:
            raise AuthError("invalid token") from exc


def _email(claims: dict[str, object]) -> str | None:
    email = claims.get("email")
    return email if isinstance(email, str) else None


def build_verifier(settings: Settings) -> TokenVerifier:
    resolver: KeyResolver | None = None
    if settings.supabase_jwks_url:
        resolver = JwksKey(settings.supabase_jwks_url)
    elif settings.supabase_jwt_secret:
        resolver = SharedSecretKey(settings.supabase_jwt_secret.get_secret_value())
    return TokenVerifier(resolver, settings.jwt_audience, settings.jwt_issuer)


def _unauthorized() -> HTTPException:
    return HTTPException(401, "Sign in to continue.", headers={"WWW-Authenticate": "Bearer"})


def get_current_user(request: Request) -> AuthUser:
    header = request.headers.get("Authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise _unauthorized()
    verifier: TokenVerifier = request.app.state.token_verifier
    try:
        return verifier.verify(token.strip())
    except AuthError:
        raise _unauthorized() from None
    except AuthUnavailable:
        raise HTTPException(503, "Sign-in is temporarily unavailable.") from None


CurrentUser = Annotated[AuthUser, Depends(get_current_user)]
