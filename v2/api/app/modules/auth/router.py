import re
import secrets
import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from app.core.config import get_settings
from app.core.cache import catalog_cache
from app.core.db import get_pool
from app.core.security import create_access_token, get_current_user, hash_password, verify_password

router = APIRouter(prefix="/auth", tags=["auth"])


class RegisterBody(BaseModel):
    username: str = Field(min_length=3, max_length=30, pattern=r"^[A-Za-z0-9_]+$")
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=6, max_length=128)
    first_name: str = ""
    last_name: str = ""
    role: str = Field(default="listener", pattern=r"^(listener|artist)$")


class LoginBody(BaseModel):
    login_id: str
    password: str


class OnboardingBody(BaseModel):
    genres: list[str] = Field(default_factory=list)
    languages: list[str] = Field(default_factory=list)
    artists: list[str] = Field(default_factory=list)


class SupabaseOAuthBody(BaseModel):
    access_token: str = Field(min_length=10)


class GoogleOAuthBody(BaseModel):
    code: str = Field(min_length=4)
    redirect_uri: str = Field(min_length=10)


def _user_dict(row) -> dict:
    return {
        "id": str(row["id"]),
        "username": row["username"],
        "email": row["email"],
        "role": row["role"],
        "first_name": row["first_name"],
        "last_name": row["last_name"],
        "avatar_url": row["avatar_url"],
        "streaming_quality": row["streaming_quality"],
        "onboarding_completed": bool(row["onboarding_completed"]),
    }


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register(body: RegisterBody):
    pool = get_pool()
    if not pool:
        raise HTTPException(status_code=503, detail="Database not configured")
    pw_hash = hash_password(body.password)
    is_onboarded = body.role == "artist"
    async with pool.acquire() as conn:
        exists = await conn.fetchrow(
            "SELECT username, email FROM users WHERE username = $1 OR email = $2",
            body.username,
            body.email.lower(),
        )
        if exists:
            msg = "Username is already taken" if exists["username"] == body.username else "Email is already registered"
            raise HTTPException(status_code=409, detail=msg)
        row = await conn.fetchrow(
            """
            INSERT INTO users (username, email, password_hash, role, first_name, last_name, onboarding_completed)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            RETURNING id, username, email, role, first_name, last_name, avatar_url, streaming_quality, onboarding_completed
            """,
            body.username,
            body.email.lower(),
            pw_hash,
            body.role,
            body.first_name.strip(),
            body.last_name.strip(),
            is_onboarded,
        )
    token = create_access_token(str(row["id"]), row["email"], row["role"])
    return {"token": token, "user": _user_dict(row)}


@router.post("/login")
async def login(body: LoginBody):
    pool = get_pool()
    if not pool:
        raise HTTPException(status_code=503, detail="Database not configured")
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id, username, email, password_hash, role, first_name, last_name,
                   avatar_url, streaming_quality, onboarding_completed
            FROM users
            WHERE email = $1 OR username = $2
            """,
            body.login_id.lower(),
            body.login_id,
        )
    if not row or not verify_password(body.password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    token = create_access_token(str(row["id"]), row["email"], row["role"])
    return {"token": token, "user": _user_dict(row)}


async def _find_or_create_oauth_user(
    email: str,
    first_name: str = "",
    last_name: str = "",
    avatar_url: str = "",
):
    pool = get_pool()
    if not pool:
        raise HTTPException(status_code=503, detail="Database not configured")

    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id, username, email, role, first_name, last_name,
                   avatar_url, streaming_quality, onboarding_completed
            FROM users WHERE email = $1
            """,
            email,
        )
        if not row:
            raw_base = re.sub(r"[^A-Za-z0-9_]", "", email.split("@")[0])[:20] or "listener"
            if len(raw_base) < 3:
                raw_base = f"user_{raw_base}"
            username = raw_base
            taken = await conn.fetchval("SELECT 1 FROM users WHERE username = $1", username)
            if taken:
                username = f"{raw_base[:22]}_{secrets.token_hex(3)}"

            pw_hash = hash_password(secrets.token_urlsafe(32))
            row = await conn.fetchrow(
                """
                INSERT INTO users (username, email, password_hash, role, first_name, last_name, avatar_url, onboarding_completed)
                VALUES ($1, $2, $3, 'listener', $4, $5, $6, FALSE)
                RETURNING id, username, email, role, first_name, last_name, avatar_url, streaming_quality, onboarding_completed
                """,
                username,
                email,
                pw_hash,
                first_name,
                last_name,
                avatar_url,
            )
    return row


@router.post("/oauth/google")
async def oauth_google(body: GoogleOAuthBody):
    """Exchange a Google OAuth authorization code directly and issue a Kepo JWT."""
    settings = get_settings()
    if not settings.google_client_id or not settings.google_client_secret:
        raise HTTPException(status_code=503, detail="Direct Google OAuth is not configured on this server")

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            token_resp = await client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "code": body.code,
                    "client_id": settings.google_client_id,
                    "client_secret": settings.google_client_secret,
                    "redirect_uri": body.redirect_uri,
                    "grant_type": "authorization_code",
                },
            )
            if token_resp.status_code != 200:
                raise HTTPException(status_code=401, detail="Google sign-in code is invalid or expired")
            access_token = token_resp.json().get("access_token")
            if not access_token:
                raise HTTPException(status_code=401, detail="Google did not return an access token")

            info_resp = await client.get(
                "https://www.googleapis.com/oauth2/v3/userinfo",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            if info_resp.status_code != 200:
                raise HTTPException(status_code=401, detail="Failed to fetch Google user profile")
            info = info_resp.json()
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Could not communicate with Google OAuth")

    email = (info.get("email") or "").strip().lower()
    if not email:
        raise HTTPException(status_code=400, detail="Google account did not provide an email")

    row = await _find_or_create_oauth_user(
        email=email,
        first_name=str(info.get("given_name") or "").strip(),
        last_name=str(info.get("family_name") or "").strip(),
        avatar_url=str(info.get("picture") or ""),
    )
    token = create_access_token(str(row["id"]), row["email"], row["role"])
    return {"token": token, "user": _user_dict(row)}


@router.post("/oauth/supabase")
async def oauth_supabase(body: SupabaseOAuthBody):
    """Verify a Supabase Auth access token and issue a Kepo JWT."""
    settings = get_settings()
    if not settings.supabase_url or not settings.supabase_publishable_key:
        raise HTTPException(status_code=503, detail="OAuth is not configured on this server")

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(
                f"{settings.supabase_url.rstrip('/')}/auth/v1/user",
                headers={
                    "Authorization": f"Bearer {body.access_token}",
                    "apikey": settings.supabase_publishable_key,
                },
            )
    except Exception:
        raise HTTPException(status_code=502, detail="Could not verify sign-in with Supabase")

    if resp.status_code != 200:
        raise HTTPException(status_code=401, detail="Invalid or expired OAuth token")

    supa_user = resp.json()
    email = (supa_user.get("email") or "").strip().lower()
    if not email:
        raise HTTPException(status_code=400, detail="OAuth provider did not return an email address")

    meta = supa_user.get("user_metadata") or {}
    full_name = str(meta.get("full_name") or meta.get("name") or "").strip()
    parts = full_name.split(" ", 1) if full_name else ["", ""]
    row = await _find_or_create_oauth_user(
        email=email,
        first_name=parts[0],
        last_name=parts[1] if len(parts) > 1 else "",
        avatar_url=str(meta.get("avatar_url") or meta.get("picture") or ""),
    )
    token = create_access_token(str(row["id"]), row["email"], row["role"])
    return {"token": token, "user": _user_dict(row)}


@router.get("/me")
async def me(current_user: dict = Depends(get_current_user)):
    pool = get_pool()
    if not pool:
        raise HTTPException(status_code=503, detail="Database not configured")
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id, username, email, role, first_name, last_name,
                   avatar_url, streaming_quality, onboarding_completed
            FROM users WHERE id = $1::uuid
            """,
            current_user["sub"],
        )
    if not row:
        raise HTTPException(status_code=404, detail="User not found")
    return {"user": _user_dict(row)}


@router.post("/onboarding")
async def complete_onboarding(body: OnboardingBody, current_user: dict = Depends(get_current_user)):
    pool = get_pool()
    if not pool:
        raise HTTPException(status_code=503, detail="Database not configured")
    uid = current_user["sub"]
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute("DELETE FROM user_preferences WHERE user_id = $1::uuid", uid)
            rows = (
                [(uid, "genre", g) for g in body.genres if g.strip()]
                + [(uid, "language", lang) for lang in body.languages if lang.strip()]
                + [(uid, "artist", a) for a in body.artists if a.strip()]
            )
            if rows:
                await conn.executemany(
                    """
                    INSERT INTO user_preferences (user_id, pref_type, pref_value)
                    VALUES ($1::uuid, $2, $3)
                    ON CONFLICT DO NOTHING
                    """,
                    rows,
                )
            await conn.execute(
                "UPDATE users SET onboarding_completed = TRUE, updated_at = now() WHERE id = $1::uuid",
                uid,
            )
            await conn.execute("DELETE FROM catalog_cache WHERE cache_key LIKE $1", f"home_v3:{uid}:%")
    catalog_cache.delete(f"home_v3:{uid}:all")
    return {"success": True}
