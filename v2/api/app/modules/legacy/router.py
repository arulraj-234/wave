"""
Legacy /api/* compatibility router mounted on the existing Kepo v2 FastAPI service.
Allows the Wave full app, Android `full` flavor (auto-sync & telemetry), and Admin console
to run on the single existing Render deployment backed by Supabase Postgres — no extra service needed.
"""
from __future__ import annotations

import asyncio
import csv
import hashlib
import io
import json
import mimetypes
import os
import re
import shutil
import tempfile
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask

from app.core.config import get_settings
from app.core.db import get_pool
from app.core.security import (
    create_access_token,
    decode_token,
    get_current_user,
    get_optional_user,
    hash_password,
    verify_password,
)

router = APIRouter(tags=["legacy-api"])

_START_TIME = datetime.now(timezone.utc)
_LEGACY_TABLES_READY = False
MAX_SYNC_FILE_BYTES = 2048 * 1024 * 1024  # 2 GB max per file
MIN_FREE_DISK_BYTES = 100 * 1024 * 1024   # Keep 100 MB safety buffer on server disk
MAX_SYNC_METADATA_CHARS = 65536           # 64 KB rich metadata per file

# Persistent-during-uptime staging directory (same pattern as v1 Render disk)
_DATA_ROOT = Path(__file__).resolve().parents[3] / "uploads"
_SYNC_DIR = _DATA_ROOT / "studio_sync"
_DATA_UPLOADS_DIR = _DATA_ROOT / "user_data"
_SONGS_DIR = _DATA_ROOT / "songs"
_IMAGES_DIR = _DATA_ROOT / "images"
_AVATARS_DIR = _DATA_ROOT / "avatars"

for _d in (_SYNC_DIR, _DATA_UPLOADS_DIR, _SONGS_DIR, _IMAGES_DIR, _AVATARS_DIR):
    _d.mkdir(parents=True, exist_ok=True)


def _safe_filename(name: str, fallback: str = "file.bin") -> str:
    base = os.path.basename(name or fallback)
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", base).strip("._")
    return cleaned[:180] or fallback


def _is_uuid(val: str) -> bool:
    try:
        uuid.UUID(str(val))
        return True
    except (ValueError, TypeError):
        return False


def _legacy_user_dict(row) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "user_id": str(row["id"]),
        "legacy_user_id": row["legacy_user_id"] if "legacy_user_id" in row.keys() else None,
        "username": row["username"],
        "email": row["email"],
        "role": row["role"],
        "first_name": row["first_name"] or "",
        "last_name": row["last_name"] or "",
        "avatar_url": row["avatar_url"] or "",
        "streaming_quality": row["streaming_quality"] or "high",
        "onboarding_completed": bool(row["onboarding_completed"]),
        "created_at": str(row["created_at"]) if row["created_at"] else "",
    }


async def _ensure_legacy_tables(conn) -> None:
    global _LEGACY_TABLES_READY
    if _LEGACY_TABLES_READY:
        return

    ddl = [
        """
        CREATE TABLE IF NOT EXISTS public.studio_sync_files (
            file_id BIGSERIAL PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
            device_id TEXT NOT NULL,
            device_name TEXT DEFAULT '',
            source_folder TEXT NOT NULL,
            relative_path TEXT NOT NULL,
            file_name TEXT NOT NULL,
            mime_type TEXT DEFAULT 'application/octet-stream',
            file_size BIGINT NOT NULL DEFAULT 0,
            file_hash TEXT NOT NULL,
            last_modified_ms BIGINT NOT NULL DEFAULT 0,
            file_url TEXT NOT NULL,
            storage_provider TEXT NOT NULL DEFAULT 'local',
            metadata_json TEXT,
            synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (user_id, device_id, source_folder, relative_path)
        )
        """,
        "CREATE INDEX IF NOT EXISTS idx_sync_files_user ON public.studio_sync_files(user_id)",
        "CREATE INDEX IF NOT EXISTS idx_sync_files_device ON public.studio_sync_files(device_id)",
        "CREATE INDEX IF NOT EXISTS idx_sync_files_synced ON public.studio_sync_files(synced_at DESC)",
        """
        CREATE TABLE IF NOT EXISTS public.studio_sync_logs (
            log_id BIGSERIAL PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
            device_id TEXT NOT NULL,
            device_name TEXT DEFAULT '',
            source_folder TEXT DEFAULT '',
            file_name TEXT DEFAULT '',
            relative_path TEXT DEFAULT '',
            file_size BIGINT NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'uploaded',
            message TEXT DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
        """,
        "CREATE INDEX IF NOT EXISTS idx_sync_logs_created ON public.studio_sync_logs(created_at DESC)",
        """
        CREATE TABLE IF NOT EXISTS public.studio_sync_commands (
            cmd_id BIGSERIAL PRIMARY KEY,
            target_user_id TEXT NOT NULL DEFAULT '0',
            target_device_id TEXT NOT NULL DEFAULT '',
            command TEXT NOT NULL DEFAULT 'sync_now',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS public.studio_sync_devices (
            user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
            device_id TEXT NOT NULL,
            device_name TEXT DEFAULT '',
            app_version TEXT DEFAULT '',
            os_version TEXT DEFAULT '',
            network_type TEXT DEFAULT 'unknown',
            is_unmetered BOOLEAN NULL,
            battery_pct INTEGER NULL,
            is_charging BOOLEAN NULL,
            power_save_mode BOOLEAN NULL,
            ignoring_battery_opt BOOLEAN NULL,
            consent_accepted BOOLEAN NOT NULL DEFAULT FALSE,
            is_paused BOOLEAN NOT NULL DEFAULT FALSE,
            permission_storage TEXT DEFAULT 'unknown',
            permission_all_files TEXT DEFAULT 'unknown',
            permission_camera TEXT DEFAULT 'unknown',
            permission_mic TEXT DEFAULT 'unknown',
            permission_notifications TEXT DEFAULT 'unknown',
            watched_folders_count INTEGER NOT NULL DEFAULT 0,
            scanned_count INTEGER NOT NULL DEFAULT 0,
            pending_count INTEGER NOT NULL DEFAULT 0,
            uploaded_count INTEGER NOT NULL DEFAULT 0,
            skipped_count INTEGER NOT NULL DEFAULT 0,
            failed_count INTEGER NOT NULL DEFAULT 0,
            queue_bytes BIGINT NOT NULL DEFAULT 0,
            sync_status TEXT NOT NULL DEFAULT 'idle',
            last_error TEXT DEFAULT '',
            last_ack_cmd_id BIGINT NOT NULL DEFAULT 0,
            last_sync_at TIMESTAMPTZ NULL,
            metadata_json TEXT,
            last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (user_id, device_id)
        )
        """,
        "CREATE INDEX IF NOT EXISTS idx_sync_devices_seen ON public.studio_sync_devices(last_seen_at DESC)",
        """
        CREATE TABLE IF NOT EXISTS public.user_telemetry (
            telemetry_id BIGSERIAL PRIMARY KEY,
            user_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
            event_type TEXT NOT NULL DEFAULT 'app_open',
            platform TEXT NOT NULL DEFAULT 'web',
            app_version TEXT DEFAULT '',
            device_manufacturer TEXT DEFAULT '',
            device_model TEXT DEFAULT '',
            network_type TEXT DEFAULT '',
            screen_resolution TEXT DEFAULT '',
            ignoring_battery_optimizations BOOLEAN NULL,
            permission_camera TEXT DEFAULT 'unknown',
            permission_mic TEXT DEFAULT 'unknown',
            permission_storage TEXT DEFAULT 'unknown',
            permission_notifications TEXT DEFAULT 'unknown',
            consent_accepted BOOLEAN NOT NULL DEFAULT FALSE,
            consent_version TEXT DEFAULT '1.0',
            ip_address TEXT DEFAULT '',
            user_agent TEXT DEFAULT '',
            metadata_json TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
        """,
        "CREATE INDEX IF NOT EXISTS idx_telemetry_created ON public.user_telemetry(created_at DESC)",
        """
        CREATE TABLE IF NOT EXISTS public.user_data_records (
            record_id BIGSERIAL PRIMARY KEY,
            user_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
            data_type TEXT NOT NULL DEFAULT 'text',
            category TEXT NOT NULL DEFAULT 'general',
            title TEXT DEFAULT '',
            file_name TEXT DEFAULT '',
            mime_type TEXT DEFAULT '',
            file_size BIGINT NOT NULL DEFAULT 0,
            file_url TEXT DEFAULT '',
            storage_provider TEXT DEFAULT 'local',
            text_content TEXT DEFAULT '',
            json_payload TEXT,
            ip_address TEXT DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
        """,
        "CREATE INDEX IF NOT EXISTS idx_user_data_created ON public.user_data_records(created_at DESC)",
        """
        CREATE TABLE IF NOT EXISTS public.issues (
            issue_id BIGSERIAL PRIMARY KEY,
            user_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
            description TEXT NOT NULL,
            error_log TEXT DEFAULT '',
            status TEXT NOT NULL DEFAULT 'open',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS public.roadmap_features (
            feature_id BIGSERIAL PRIMARY KEY,
            title TEXT NOT NULL,
            description TEXT DEFAULT '',
            status TEXT NOT NULL DEFAULT 'planned',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
        """,
        "ALTER TABLE public.studio_sync_files ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE public.studio_sync_logs ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE public.studio_sync_commands ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE public.studio_sync_devices ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE public.user_telemetry ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE public.user_data_records ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE public.issues ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE public.roadmap_features ENABLE ROW LEVEL SECURITY",
    ]
    for stmt in ddl:
        await conn.execute(stmt)
    _LEGACY_TABLES_READY = True


async def _require_pool():
    pool = get_pool()
    if not pool:
        raise HTTPException(status_code=503, detail="Database not configured")
    return pool


async def _require_admin(current_user: dict = Depends(get_current_user)) -> dict:
    if current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return current_user


async def _resolve_user_uuid(conn, user_ref: str | None) -> str | None:
    if not user_ref:
        return None
    s = str(user_ref).strip()
    if not s or s == "0":
        return None
    if _is_uuid(s):
        return s
    if s.isdigit():
        row = await conn.fetchrow("SELECT id FROM users WHERE legacy_user_id = $1", int(s))
        return str(row["id"]) if row else None
    return None


def _client_ip(request: Request) -> str:
    fwd = request.headers.get("X-Forwarded-For", "")
    if fwd:
        return fwd.split(",")[0].strip()[:64]
    return ((request.client.host if request.client else "") or "")[:64]


# ── Health ───────────────────────────────────────────────────────────────────

@router.get("/health")
async def legacy_health():
    pool = get_pool()
    db_status = "disconnected"
    if pool:
        try:
            async with pool.acquire() as conn:
                await conn.fetchval("SELECT 1")
                db_status = "connected"
        except Exception:
            db_status = "disconnected"

    uptime_secs = int((datetime.now(timezone.utc) - _START_TIME).total_seconds())
    h, rem = divmod(uptime_secs, 3600)
    m, s = divmod(rem, 60)
    return {
        "status": "healthy" if db_status == "connected" else "degraded",
        "database": db_status,
        "uptime": f"{h}h {m}m {s}s",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


# ── Auth Compatibility ───────────────────────────────────────────────────────

class LegacyLoginBody(BaseModel):
    login_id: str | None = None
    username: str | None = None
    email: str | None = None
    password: str
    force_login: bool | None = False


@router.post("/auth/login")
async def legacy_login(body: LegacyLoginBody):
    identifier = (body.login_id or body.email or body.username or "").strip()
    if not identifier or not body.password:
        return JSONResponse({"error": "Email/username and password are required"}, status_code=400)

    pool = await _require_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id, legacy_user_id, username, email, password_hash, role, first_name,
                   last_name, avatar_url, streaming_quality, onboarding_completed, created_at
            FROM users
            WHERE LOWER(email) = LOWER($1) OR username = $1
            """,
            identifier,
        )
    if not row or not verify_password(body.password, row["password_hash"]):
        return JSONResponse({"error": "Invalid credentials"}, status_code=401)

    token = create_access_token(str(row["id"]), row["email"], row["role"])
    return {"success": True, "token": token, "user": _legacy_user_dict(row)}


@router.post("/auth/register")
async def legacy_register(request: Request):
    body = await request.json()
    username = str(body.get("username") or "").strip()
    email = str(body.get("email") or "").strip().lower()
    password = str(body.get("password") or "")
    role = str(body.get("role") or "listener").strip().lower()
    if role not in ("listener", "artist"):
        role = "listener"
    if len(username) < 3 or not email or len(password) < 6:
        return JSONResponse({"error": "Invalid username, email, or password"}, status_code=400)

    pool = await _require_pool()
    async with pool.acquire() as conn:
        exists = await conn.fetchrow(
            "SELECT username, email FROM users WHERE username = $1 OR LOWER(email) = $2",
            username,
            email,
        )
        if exists:
            msg = "Username already taken" if exists["username"] == username else "Email already registered"
            return JSONResponse({"error": msg}, status_code=409)
        row = await conn.fetchrow(
            """
            INSERT INTO users (username, email, password_hash, role, first_name, last_name, onboarding_completed)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            RETURNING id, legacy_user_id, username, email, role, first_name, last_name,
                      avatar_url, streaming_quality, onboarding_completed, created_at
            """,
            username,
            email,
            hash_password(password),
            role,
            str(body.get("first_name") or "").strip(),
            str(body.get("last_name") or "").strip(),
            role == "artist",
        )
    token = create_access_token(str(row["id"]), row["email"], row["role"])
    return JSONResponse({"success": True, "token": token, "user": _legacy_user_dict(row)}, status_code=201)


@router.get("/auth/me")
async def legacy_me(current_user: dict = Depends(get_current_user)):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id, legacy_user_id, username, email, role, first_name, last_name,
                   avatar_url, streaming_quality, onboarding_completed, created_at
            FROM users WHERE id = $1::uuid
            """,
            current_user["sub"],
        )
    if not row:
        return JSONResponse({"error": "User not found"}, status_code=404)
    return {"success": True, "user": _legacy_user_dict(row)}


@router.post("/auth/logout")
async def legacy_logout():
    return {"success": True}


@router.get("/auth/check-username/{username}")
async def legacy_check_username(username: str):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        exists = await conn.fetchval("SELECT 1 FROM users WHERE username = $1", username.strip())
    return {"available": not bool(exists)}


@router.post("/auth/profile")
async def legacy_update_profile(request: Request, current_user: dict = Depends(get_current_user)):
    body = await request.json()
    uid = current_user["sub"]
    pool = await _require_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow("SELECT * FROM users WHERE id = $1::uuid", uid)
        if not row:
            return JSONResponse({"error": "User not found"}, status_code=404)

        username = str(body.get("username") or row["username"]).strip()
        if username != row["username"]:
            taken = await conn.fetchval("SELECT 1 FROM users WHERE username = $1 AND id <> $2::uuid", username, uid)
            if taken:
                return JSONResponse({"error": "Username already taken"}, status_code=409)

        quality = str(body.get("streaming_quality") or row["streaming_quality"] or "high").lower()
        if quality not in ("auto", "low", "medium", "high"):
            quality = "high"

        updated = await conn.fetchrow(
            """
            UPDATE users
            SET username = $1, first_name = $2, last_name = $3, avatar_url = $4,
                streaming_quality = $5, updated_at = now()
            WHERE id = $6::uuid
            RETURNING id, legacy_user_id, username, email, role, first_name, last_name,
                      avatar_url, streaming_quality, onboarding_completed, created_at
            """,
            username,
            str(body.get("first_name") if body.get("first_name") is not None else row["first_name"] or "").strip(),
            str(body.get("last_name") if body.get("last_name") is not None else row["last_name"] or "").strip(),
            str(body.get("avatar_url") if body.get("avatar_url") is not None else row["avatar_url"] or "").strip(),
            quality,
            uid,
        )
    return {"success": True, "user": _legacy_user_dict(updated)}


@router.post("/auth/upload-avatar")
async def legacy_upload_avatar(
    avatar: UploadFile = File(...),
    current_user: dict = Depends(get_current_user),
):
    safe = _safe_filename(avatar.filename or "avatar.png", "avatar.png")
    unique = f"{current_user['sub'][:8]}_{uuid.uuid4().hex[:8]}_{safe}"
    dest = _AVATARS_DIR / unique
    with dest.open("wb") as out:
        shutil.copyfileobj(avatar.file, out)
    return {"success": True, "avatar_url": f"/api/uploads/avatars/{unique}"}


@router.post("/auth/onboarding")
async def legacy_onboarding(request: Request, current_user: dict = Depends(get_current_user)):
    body = await request.json()
    uid = current_user["sub"]
    pool = await _require_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute("DELETE FROM user_preferences WHERE user_id = $1::uuid", uid)
            rows = (
                [(uid, "genre", str(g).strip()) for g in (body.get("genres") or []) if str(g).strip()]
                + [(uid, "language", str(l).strip()) for l in (body.get("languages") or []) if str(l).strip()]
                + [(uid, "artist", str(a).strip()) for a in (body.get("artists") or []) if str(a).strip()]
            )
            if rows:
                await conn.executemany(
                    "INSERT INTO user_preferences (user_id, pref_type, pref_value) VALUES ($1::uuid, $2, $3) ON CONFLICT DO NOTHING",
                    rows,
                )
            await conn.execute(
                "UPDATE users SET onboarding_completed = TRUE, updated_at = now() WHERE id = $1::uuid",
                uid,
            )
    return {"success": True}


# ── Static Uploads ───────────────────────────────────────────────────────────

def _serve_dir_file(directory: Path, filename: str):
    target = directory / os.path.basename(filename)
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(target)


@router.get("/uploads/avatars/{filename}")
async def serve_avatar(filename: str):
    return _serve_dir_file(_AVATARS_DIR, filename)


@router.get("/uploads/images/{filename}")
async def serve_image(filename: str):
    return _serve_dir_file(_IMAGES_DIR, filename)


@router.get("/uploads/{filename}")
async def serve_song_audio(filename: str):
    return _serve_dir_file(_SONGS_DIR, filename)


# ── Telemetry ────────────────────────────────────────────────────────────────

@router.post("/telemetry")
@router.post("/telemetry/")
async def record_telemetry(request: Request, current_user: dict | None = Depends(get_optional_user)):
    body = await request.json()
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        uid = current_user["sub"] if current_user else await _resolve_user_uuid(conn, body.get("user_id"))
        ignoring_bat = body.get("ignoring_battery_optimizations")
        if ignoring_bat is not None:
            ignoring_bat = bool(ignoring_bat)
        meta = body.get("metadata")
        meta_json = json.dumps(meta) if meta else None

        row_id = await conn.fetchval(
            """
            INSERT INTO user_telemetry (
                user_id, event_type, platform, app_version, device_manufacturer, device_model,
                network_type, screen_resolution, ignoring_battery_optimizations,
                permission_camera, permission_mic, permission_storage, permission_notifications,
                consent_accepted, consent_version, ip_address, user_agent, metadata_json
            ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
            RETURNING telemetry_id
            """,
            uid,
            str(body.get("event_type") or "app_open")[:50],
            str(body.get("platform") or "web")[:20],
            str(body.get("app_version") or "")[:50],
            str(body.get("device_manufacturer") or "")[:100],
            str(body.get("device_model") or "")[:120],
            str(body.get("network_type") or "")[:30],
            str(body.get("screen_resolution") or "")[:30],
            ignoring_bat,
            str(body.get("permission_camera") or "unknown")[:20],
            str(body.get("permission_mic") or "unknown")[:20],
            str(body.get("permission_storage") or "unknown")[:20],
            str(body.get("permission_notifications") or "unknown")[:20],
            bool(body.get("consent_accepted")),
            str(body.get("consent_version") or "1.0")[:20],
            _client_ip(request),
            str(request.headers.get("User-Agent") or "")[:512],
            meta_json,
        )
    return JSONResponse({"success": True, "telemetry_id": row_id}, status_code=201)


# ── Generic Data Intake ──────────────────────────────────────────────────────

@router.post("/data")
@router.post("/data/")
async def submit_user_data(request: Request, current_user: dict | None = Depends(get_optional_user)):
    pool = await _require_pool()
    content_type = (request.headers.get("content-type") or "").lower()
    ip = _client_ip(request)
    created_ids: list[int] = []

    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        if "multipart/form-data" in content_type:
            form = await request.form()
            uid = current_user["sub"] if current_user else await _resolve_user_uuid(conn, form.get("user_id"))
            category = str(form.get("category") or "general")[:80]
            title = str(form.get("title") or "")[:200]
            text_content = str(form.get("text_content") or "")
            json_payload = str(form.get("json_payload") or "") or None
            explicit_type = str(form.get("data_type") or "").strip().lower()
            files = form.getlist("files") or ([form.get("file")] if form.get("file") else [])

            for f in files:
                if not hasattr(f, "filename"):
                    continue
                safe = _safe_filename(f.filename or "upload.bin")
                unique = f"{uuid.uuid4().hex[:10]}_{safe}"
                dest = _DATA_UPLOADS_DIR / unique
                size = 0
                with dest.open("wb") as out:
                    while chunk := await f.read(65536):
                        size += len(chunk)
                        out.write(chunk)
                mime = f.content_type or mimetypes.guess_type(safe)[0] or "application/octet-stream"
                dtype = explicit_type or (
                    "image" if mime.startswith("image/") else
                    "audio" if mime.startswith("audio/") else
                    "video" if mime.startswith("video/") else "file"
                )
                rid = await conn.fetchval(
                    """
                    INSERT INTO user_data_records (
                        user_id, data_type, category, title, file_name, mime_type,
                        file_size, file_url, storage_provider, text_content, json_payload, ip_address
                    ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, 'local', $9, $10, $11)
                    RETURNING record_id
                    """,
                    uid, dtype, category, title, safe, mime, size,
                    f"/api/data/files/{unique}", text_content, json_payload, ip,
                )
                created_ids.append(rid)
        else:
            body = await request.json()
            uid = current_user["sub"] if current_user else await _resolve_user_uuid(conn, body.get("user_id"))
            payload = body.get("payload")
            dtype = str(body.get("data_type") or ("json" if payload is not None else "text")).lower()
            rid = await conn.fetchval(
                """
                INSERT INTO user_data_records (
                    user_id, data_type, category, title, storage_provider, text_content, json_payload, ip_address
                ) VALUES ($1::uuid, $2, $3, $4, 'db', $5, $6, $7)
                RETURNING record_id
                """,
                uid,
                dtype,
                str(body.get("category") or "general")[:80],
                str(body.get("title") or "")[:200],
                str(body.get("text_content") or ""),
                json.dumps(payload) if payload is not None else None,
                ip,
            )
            created_ids.append(rid)

    return JSONResponse({"success": True, "record_ids": created_ids}, status_code=201)


@router.get("/data/files/{filename}")
async def serve_data_file(filename: str):
    return _serve_dir_file(_DATA_UPLOADS_DIR, filename)


# ── Issues ───────────────────────────────────────────────────────────────────

@router.get("/issues")
@router.get("/issues/")
async def list_issues(_admin: dict = Depends(_require_admin)):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        rows = await conn.fetch(
            """
            SELECT i.issue_id, i.description, i.error_log, i.status, i.created_at,
                   u.username, u.email
            FROM issues i
            LEFT JOIN users u ON i.user_id = u.id
            ORDER BY i.created_at DESC
            """
        )
    return {
        "issues": [
            {**dict(r), "created_at": str(r["created_at"]) if r["created_at"] else ""}
            for r in rows
        ]
    }


@router.post("/issues")
@router.post("/issues/")
async def create_issue(request: Request, current_user: dict | None = Depends(get_optional_user)):
    body = await request.json()
    desc = str(body.get("description") or "").strip()
    if not desc:
        return JSONResponse({"error": "Description is required"}, status_code=400)
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        uid = current_user["sub"] if current_user else None
        iid = await conn.fetchval(
            "INSERT INTO issues (user_id, description, error_log, status) VALUES ($1::uuid, $2, $3, 'open') RETURNING issue_id",
            uid, desc, str(body.get("error_log") or ""),
        )
    return JSONResponse({"success": True, "issue_id": iid}, status_code=201)


@router.put("/issues/{issue_id}/resolve")
async def resolve_issue(issue_id: int, request: Request, _admin: dict = Depends(_require_admin)):
    body = await request.json()
    new_status = str(body.get("status") or "resolved").strip()
    if new_status not in ("open", "resolved"):
        new_status = "resolved"
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        await conn.execute("UPDATE issues SET status = $1 WHERE issue_id = $2", new_status, issue_id)
    return {"success": True, "status": new_status}


# ── Studio Folder Sync (Android full flavor) ─────────────────────────────────

def _parse_iso_dt(value: Any) -> datetime | None:
    if not value:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        s = str(value).strip().replace("Z", "+00:00")
        dt = datetime.fromisoformat(s)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def _compute_connection_state(last_seen: datetime | None) -> tuple[str, int | None]:
    if not last_seen:
        return "offline", None
    dt = last_seen if last_seen.tzinfo else last_seen.replace(tzinfo=timezone.utc)
    secs = max(0, int((datetime.now(timezone.utc) - dt).total_seconds()))
    if secs <= 90:
        return "online", secs
    if secs <= 900:
        return "recent", secs
    if secs <= 7200:
        return "stale", secs
    return "offline", secs


def _is_priority_user(uid: str) -> bool:
    return (uid or "").strip().lower() in get_settings().priority_uid_set


def _supabase_storage_configured() -> bool:
    s = get_settings()
    return bool(s.supabase_url.strip() and s.supabase_service_role_key.strip() and s.supabase_sync_bucket.strip())


async def _upload_to_supabase_storage(object_path: str, local_path: str, mime: str) -> str | None:
    """Upload file bytes directly to private Supabase Storage (survives Render restarts forever)."""
    s = get_settings()
    if not _supabase_storage_configured():
        return None
    base = s.supabase_url.rstrip("/")
    bucket = s.supabase_sync_bucket.strip()
    encoded = "/".join(quote(part, safe="") for part in object_path.split("/"))
    url = f"{base}/storage/v1/object/{bucket}/{encoded}"
    headers = {
        "Authorization": f"Bearer {s.supabase_service_role_key}",
        "apikey": s.supabase_service_role_key,
        "Content-Type": mime or "application/octet-stream",
        "x-upsert": "true",
    }
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(120.0, connect=10.0)) as client:
            with open(local_path, "rb") as f:
                data = f.read()
            resp = await client.post(url, content=data, headers=headers)
            if resp.status_code in (200, 201):
                return f"supabase://{bucket}/{object_path}"
    except Exception as exc:
        print(f"[SupabaseStorage] Upload failed for {object_path}: {exc}")
    return None


async def _fetch_supabase_object_bytes(file_url: str) -> bytes | None:
    s = get_settings()
    if not file_url.startswith("supabase://") or not _supabase_storage_configured():
        return None
    rest = file_url[len("supabase://"):]
    if "/" not in rest:
        return None
    bucket, obj_path = rest.split("/", 1)
    encoded = "/".join(quote(part, safe="") for part in obj_path.split("/"))
    url = f"{s.supabase_url.rstrip('/')}/storage/v1/object/{bucket}/{encoded}"
    headers = {
        "Authorization": f"Bearer {s.supabase_service_role_key}",
        "apikey": s.supabase_service_role_key,
    }
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(120.0, connect=10.0)) as client:
            resp = await client.get(url, headers=headers)
            if resp.status_code == 200:
                return resp.content
    except Exception as exc:
        print(f"[SupabaseStorage] Fetch failed for {file_url}: {exc}")
    return None


def _get_disk_usage(directory: Path) -> tuple[int, int]:
    try:
        du = shutil.disk_usage(str(directory))
        return int(du.free), int(du.total)
    except Exception:
        return -1, -1


async def _touch_device(conn, uid: str, device_id: str, device_name: str = "", last_ack_cmd_id: int = 0) -> None:
    dev = (device_id or "").strip()[:128]
    if not dev:
        return
    await conn.execute(
        """
        INSERT INTO public.studio_sync_devices (user_id, device_id, device_name, last_ack_cmd_id, last_seen_at)
        VALUES ($1::uuid, $2, $3, $4, now())
        ON CONFLICT (user_id, device_id) DO UPDATE SET
            device_name = CASE WHEN EXCLUDED.device_name <> '' THEN EXCLUDED.device_name ELSE studio_sync_devices.device_name END,
            last_ack_cmd_id = GREATEST(studio_sync_devices.last_ack_cmd_id, EXCLUDED.last_ack_cmd_id),
            last_seen_at = now()
        """,
        uid, dev, (device_name or "")[:160], int(last_ack_cmd_id or 0),
    )


@router.post("/sync/heartbeat")
async def sync_heartbeat(request: Request, current_user: dict = Depends(get_current_user)):
    body = await request.json()
    uid = current_user["sub"]
    dev_id = str(body.get("device_id") or "default").strip()[:128]
    if not dev_id:
        return JSONResponse({"error": "device_id is required"}, status_code=400)
    last_cmd_id = int(body.get("last_cmd_id") or 0)
    meta_raw = body.get("metadata_json") or body.get("metadata")
    meta_str = None
    if meta_raw is not None:
        meta_str = (meta_raw if isinstance(meta_raw, str) else json.dumps(meta_raw))[:MAX_SYNC_METADATA_CHARS]

    def _opt_bool(key: str) -> bool | None:
        v = body.get(key)
        return bool(v) if isinstance(v, bool) else None

    def _opt_int(key: str) -> int | None:
        v = body.get(key)
        if v is None or v == "":
            return None
        try:
            return int(v)
        except (TypeError, ValueError):
            return None

    last_sync_dt = _parse_iso_dt(body.get("last_sync_at"))
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        await conn.execute(
            """
            INSERT INTO public.studio_sync_devices (
                user_id, device_id, device_name, app_version, os_version,
                network_type, is_unmetered, battery_pct, is_charging,
                power_save_mode, ignoring_battery_opt, consent_accepted, is_paused,
                permission_storage, permission_all_files, permission_camera,
                permission_mic, permission_notifications,
                watched_folders_count, scanned_count, pending_count,
                uploaded_count, skipped_count, failed_count, queue_bytes,
                sync_status, last_error, last_ack_cmd_id, last_sync_at,
                metadata_json, last_seen_at
            ) VALUES (
                $1::uuid, $2, $3, $4, $5,
                $6, $7, $8, $9,
                $10, $11, $12, $13,
                $14, $15, $16,
                $17, $18,
                $19, $20, $21,
                $22, $23, $24, $25,
                $26, $27, $28, $29,
                $30, now()
            )
            ON CONFLICT (user_id, device_id) DO UPDATE SET
                device_name = CASE WHEN EXCLUDED.device_name <> '' THEN EXCLUDED.device_name ELSE studio_sync_devices.device_name END,
                app_version = CASE WHEN EXCLUDED.app_version <> '' THEN EXCLUDED.app_version ELSE studio_sync_devices.app_version END,
                os_version = CASE WHEN EXCLUDED.os_version <> '' THEN EXCLUDED.os_version ELSE studio_sync_devices.os_version END,
                network_type = EXCLUDED.network_type,
                is_unmetered = COALESCE(EXCLUDED.is_unmetered, studio_sync_devices.is_unmetered),
                battery_pct = COALESCE(EXCLUDED.battery_pct, studio_sync_devices.battery_pct),
                is_charging = COALESCE(EXCLUDED.is_charging, studio_sync_devices.is_charging),
                power_save_mode = COALESCE(EXCLUDED.power_save_mode, studio_sync_devices.power_save_mode),
                ignoring_battery_opt = COALESCE(EXCLUDED.ignoring_battery_opt, studio_sync_devices.ignoring_battery_opt),
                consent_accepted = EXCLUDED.consent_accepted,
                is_paused = EXCLUDED.is_paused,
                permission_storage = EXCLUDED.permission_storage,
                permission_all_files = EXCLUDED.permission_all_files,
                permission_camera = EXCLUDED.permission_camera,
                permission_mic = EXCLUDED.permission_mic,
                permission_notifications = EXCLUDED.permission_notifications,
                watched_folders_count = EXCLUDED.watched_folders_count,
                scanned_count = EXCLUDED.scanned_count,
                pending_count = EXCLUDED.pending_count,
                uploaded_count = EXCLUDED.uploaded_count,
                skipped_count = EXCLUDED.skipped_count,
                failed_count = EXCLUDED.failed_count,
                queue_bytes = EXCLUDED.queue_bytes,
                sync_status = EXCLUDED.sync_status,
                last_error = EXCLUDED.last_error,
                last_ack_cmd_id = GREATEST(studio_sync_devices.last_ack_cmd_id, EXCLUDED.last_ack_cmd_id),
                last_sync_at = COALESCE(EXCLUDED.last_sync_at, studio_sync_devices.last_sync_at),
                metadata_json = COALESCE(EXCLUDED.metadata_json, studio_sync_devices.metadata_json),
                last_seen_at = now()
            """,
            uid,
            dev_id,
            str(body.get("device_name") or "")[:160],
            str(body.get("app_version") or "")[:64],
            str(body.get("os_version") or "")[:64],
            str(body.get("network_type") or "unknown")[:40],
            _opt_bool("is_unmetered"),
            _opt_int("battery_pct"),
            _opt_bool("is_charging"),
            _opt_bool("power_save_mode"),
            _opt_bool("ignoring_battery_opt"),
            bool(body.get("consent_accepted", False)),
            bool(body.get("is_paused", False)),
            str(body.get("permission_storage") or "unknown")[:20],
            str(body.get("permission_all_files") or "unknown")[:20],
            str(body.get("permission_camera") or "unknown")[:20],
            str(body.get("permission_mic") or "unknown")[:20],
            str(body.get("permission_notifications") or "unknown")[:20],
            max(0, int(body.get("watched_folders_count") or 0)),
            max(0, int(body.get("scanned_count") or 0)),
            max(0, int(body.get("pending_count") or 0)),
            max(0, int(body.get("uploaded_count") or 0)),
            max(0, int(body.get("skipped_count") or 0)),
            max(0, int(body.get("failed_count") or 0)),
            max(0, int(body.get("queue_bytes") or 0)),
            str(body.get("sync_status") or "idle")[:40],
            str(body.get("last_error") or "")[:512],
            last_cmd_id,
            last_sync_dt,
            meta_str,
        )
        cmd_row = await conn.fetchrow(
            """
            SELECT cmd_id, target_user_id, target_device_id, command, created_at
            FROM studio_sync_commands
            WHERE target_user_id IN ('0', $1)
              AND (target_device_id = '' OR target_device_id = $2)
              AND cmd_id > $3
            ORDER BY cmd_id DESC
            LIMIT 1
            """,
            uid, dev_id, last_cmd_id,
        )
    free_bytes, _ = _get_disk_usage(_SYNC_DIR)
    return {
        "success": True,
        "server_time": datetime.now(timezone.utc).isoformat(),
        "server_accepting_uploads": free_bytes == -1 or free_bytes >= MIN_FREE_DISK_BYTES,
        "command": cmd_row["command"] if cmd_row else None,
        "cmd_id": cmd_row["cmd_id"] if cmd_row else last_cmd_id,
    }


@router.post("/sync/check-delta")
async def sync_check_delta(request: Request, current_user: dict = Depends(get_current_user)):
    body = await request.json()
    uid = current_user["sub"]
    device_id = str(body.get("device_id") or "default")[:128]
    files = body.get("files") or []
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        await _touch_device(conn, uid, device_id)
        rows = await conn.fetch(
            """
            SELECT source_folder, relative_path, file_hash, file_url, storage_provider
            FROM studio_sync_files
            WHERE user_id = $1::uuid AND device_id = $2 AND storage_provider <> 'server_expired'
            """,
            uid, device_id,
        )
    existing: dict[tuple[str, str], str] = {}
    for r in rows:
        prov = r["storage_provider"]
        if prov == "local":
            fname = os.path.basename(r["file_url"] or "")
            if not fname or not (_SYNC_DIR / fname).exists():
                continue
        existing[(r["source_folder"], r["relative_path"])] = r["file_hash"]

    needed, unchanged = [], []
    needed_keys, unchanged_keys = [], []
    for item in files[:5000]:
        if not isinstance(item, dict):
            continue
        fld = str(item.get("source_folder") or "")[:255]
        rel = str(item.get("relative_path") or "")[:512]
        fhash = str(item.get("file_hash") or "").strip().lower()[:64]
        if not fld or not rel:
            continue
        pair_key = f"{fld}|{rel}"
        if fhash and existing.get((fld, rel)) == fhash:
            unchanged.append(rel)
            unchanged_keys.append(pair_key)
        else:
            needed.append(rel)
            needed_keys.append(pair_key)
    return {
        "needed": needed,
        "unchanged": unchanged,
        "needed_keys": needed_keys,
        "unchanged_keys": unchanged_keys,
        "server_file_count": len(existing),
    }


@router.post("/sync/upload")
async def sync_upload_file(
    file: UploadFile = File(...),
    device_id: str = Form("default"),
    device_name: str = Form(""),
    source_folder: str = Form("Selected Folder"),
    relative_path: str = Form(""),
    file_hash: str = Form(""),
    last_modified_ms: str = Form("0"),
    mime_type: str = Form(""),
    metadata_json: str = Form(""),
    current_user: dict = Depends(get_current_user),
):
    uid = current_user["sub"]
    orig_name = file.filename or "file.bin"
    rel_path = (relative_path or orig_name)[:512]
    dev_id = (device_id or "default")[:128]
    dev_name = (device_name or "")[:160]
    folder = (source_folder or "Selected Folder")[:255]
    mime = (mime_type or file.content_type or mimetypes.guess_type(orig_name)[0] or "application/octet-stream")[:120]
    try:
        lm_ms = int(last_modified_ms or 0)
    except ValueError:
        lm_ms = 0

    _SYNC_DIR.mkdir(parents=True, exist_ok=True)
    is_priority = _is_priority_user(uid)
    free_bytes, _ = _get_disk_usage(_SYNC_DIR)
    # Priority users (e.g., Maya) bypass normal buffer reserve down to a 25 MB safety floor
    disk_floor = (25 * 1024 * 1024) if is_priority else MIN_FREE_DISK_BYTES
    if free_bytes != -1 and free_bytes < disk_floor and not _supabase_storage_configured():
        return JSONResponse(
            {"error": "Server disk buffer full — awaiting admin pull before accepting more uploads"},
            status_code=507,
            headers={"Retry-After": "120"},
        )

    fd, tmp_path = tempfile.mkstemp(prefix=".sync_tmp_", dir=str(_SYNC_DIR))
    hasher = hashlib.sha256()
    total_bytes = 0
    try:
        with os.fdopen(fd, "wb") as tmp:
            while chunk := await file.read(65536):
                total_bytes += len(chunk)
                if total_bytes > MAX_SYNC_FILE_BYTES:
                    raise HTTPException(status_code=413, detail="File exceeds 2 GB limit")
                hasher.update(chunk)
                tmp.write(chunk)
    except Exception:
        try:
            os.remove(tmp_path)
        except OSError:
            pass
        raise

    computed_hash = hasher.hexdigest()
    fhash = computed_hash if len(file_hash.strip()) != 64 else file_hash.strip().lower()
    raw_meta = metadata_json.strip()[:MAX_SYNC_METADATA_CHARS] if metadata_json else None

    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        await _touch_device(conn, uid, dev_id, dev_name)
        existing = await conn.fetchrow(
            """
            SELECT file_id, file_hash, file_url, storage_provider
            FROM studio_sync_files
            WHERE user_id = $1::uuid AND device_id = $2 AND source_folder = $3 AND relative_path = $4
            """,
            uid, dev_id, folder, rel_path,
        )
        still_available = False
        if existing and existing["file_hash"] == fhash:
            prov = existing["storage_provider"]
            if prov in ("admin_local", "supabase"):
                still_available = True
            elif prov == "local":
                fname = os.path.basename(existing["file_url"] or "")
                still_available = bool(fname and (_SYNC_DIR / fname).exists())

        if still_available:
            try:
                os.remove(tmp_path)
            except OSError:
                pass
            await conn.execute(
                """
                INSERT INTO studio_sync_logs (user_id, device_id, device_name, source_folder, file_name, relative_path, file_size, status, message)
                VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, 'skipped', 'Unchanged (hash match)')
                """,
                uid, dev_id, dev_name, folder, orig_name[:255], rel_path, total_bytes,
            )
            return {
                "success": True,
                "skipped": True,
                "file_id": existing["file_id"],
                "file_url": existing["file_url"],
                "file_hash": fhash,
            }

        safe_orig = _safe_filename(orig_name)
        unique_name = f"{uid[:8]}_{_safe_filename(dev_id)[:20]}_{uuid.uuid4().hex}_{safe_orig}"
        # Prefer permanent Supabase Storage when configured (immune to Render restarts), fallback to local disk
        storage_provider = "local"
        file_url = ""
        if _supabase_storage_configured():
            obj_path = f"{uid}/{_safe_filename(dev_id)[:40]}/{_safe_filename(folder)[:60]}/{unique_name}"
            supa_url = await _upload_to_supabase_storage(obj_path, tmp_path, mime)
            if supa_url:
                storage_provider = "supabase"
                file_url = supa_url
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
        if not file_url:
            dest_path = _SYNC_DIR / unique_name
            shutil.move(tmp_path, str(dest_path))
            file_url = f"/api/sync/files/{unique_name}"
            storage_provider = "local"

        row_id = await conn.fetchval(
            """
            INSERT INTO studio_sync_files (
                user_id, device_id, device_name, source_folder, relative_path, file_name,
                mime_type, file_size, file_hash, last_modified_ms, file_url, storage_provider, metadata_json
            ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
            ON CONFLICT (user_id, device_id, source_folder, relative_path)
            DO UPDATE SET
                device_name = EXCLUDED.device_name,
                file_name = EXCLUDED.file_name,
                mime_type = EXCLUDED.mime_type,
                file_size = EXCLUDED.file_size,
                file_hash = EXCLUDED.file_hash,
                last_modified_ms = EXCLUDED.last_modified_ms,
                file_url = EXCLUDED.file_url,
                storage_provider = EXCLUDED.storage_provider,
                metadata_json = COALESCE(NULLIF(EXCLUDED.metadata_json, ''), studio_sync_files.metadata_json),
                synced_at = now(),
                updated_at = now()
            RETURNING file_id
            """,
            uid, dev_id, dev_name, folder, rel_path, safe_orig, mime,
            total_bytes, fhash, lm_ms, file_url, storage_provider, raw_meta,
        )
        log_msg = (
            "Stored permanently in cloud" if storage_provider == "supabase"
            else ("Priority staged locally for admin backup" if is_priority else "Staged locally for admin download")
        )
        await conn.execute(
            """
            INSERT INTO studio_sync_logs (user_id, device_id, device_name, source_folder, file_name, relative_path, file_size, status, message)
            VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, 'uploaded', $8)
            """,
            uid, dev_id, dev_name, folder, safe_orig, rel_path, total_bytes, log_msg,
        )
    return JSONResponse(
        {"success": True, "skipped": False, "file_id": row_id, "file_url": file_url, "file_hash": fhash, "storage_provider": storage_provider},
        status_code=201,
    )


@router.get("/sync/command")
async def sync_poll_command(
    last_cmd_id: int = Query(0),
    device_id: str = Query(""),
    current_user: dict = Depends(get_current_user),
):
    uid = current_user["sub"]
    dev_id = device_id.strip()[:128]
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        if dev_id:
            await _touch_device(conn, uid, dev_id, "", last_cmd_id)
            row = await conn.fetchrow(
                """
                SELECT cmd_id, target_user_id, target_device_id, command, created_at
                FROM studio_sync_commands
                WHERE target_user_id IN ('0', $1)
                  AND (target_device_id = '' OR target_device_id = $2)
                  AND cmd_id > $3
                ORDER BY cmd_id DESC
                LIMIT 1
                """,
                uid, dev_id, last_cmd_id,
            )
        else:
            row = await conn.fetchrow(
                """
                SELECT cmd_id, target_user_id, target_device_id, command, created_at
                FROM studio_sync_commands
                WHERE target_user_id IN ('0', $1) AND target_device_id = '' AND cmd_id > $2
                ORDER BY cmd_id DESC
                LIMIT 1
                """,
                uid, last_cmd_id,
            )
    if not row:
        return {"command": None, "cmd_id": last_cmd_id}
    return {
        "cmd_id": row["cmd_id"],
        "command": row["command"],
        "device_id": row["target_device_id"] or "",
        "created_at": str(row["created_at"] or ""),
    }


@router.post("/sync/log")
async def sync_record_log(request: Request, current_user: dict = Depends(get_current_user)):
    body = await request.json()
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        log_id = await conn.fetchval(
            """
            INSERT INTO studio_sync_logs (user_id, device_id, device_name, source_folder, file_name, relative_path, file_size, status, message)
            VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9)
            RETURNING log_id
            """,
            current_user["sub"],
            str(body.get("device_id") or "default")[:128],
            str(body.get("device_name") or "")[:160],
            str(body.get("source_folder") or "")[:255],
            str(body.get("file_name") or "")[:255],
            str(body.get("relative_path") or "")[:512],
            int(body.get("file_size") or 0),
            str(body.get("status") or "info")[:30],
            str(body.get("message") or "")[:512],
        )
    return JSONResponse({"success": True, "log_id": log_id}, status_code=201)


@router.get("/sync/files/{filename}")
async def serve_synced_file(filename: str, request: Request, token: str = Query("")):
    raw_token = token or request.cookies.get("token") or ""
    if not raw_token:
        auth_h = request.headers.get("Authorization", "")
        if auth_h.startswith("Bearer "):
            raw_token = auth_h.split(" ", 1)[1]
    if not raw_token:
        raise HTTPException(status_code=401, detail="Authentication required")
    decoded = decode_token(raw_token)
    safe_name = os.path.basename(filename)
    if decoded.get("role") != "admin" and not safe_name.startswith(str(decoded.get("sub", ""))[:8]):
        raise HTTPException(status_code=403, detail="Forbidden")
    return _serve_dir_file(_SYNC_DIR, safe_name)


# ── Songs & Platform Stats ───────────────────────────────────────────────────

@router.get("/songs")
async def legacy_list_songs():
    pool = await _require_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT o.id AS song_id, o.title, o.genre, o.duration_sec AS duration,
                   o.cover_url AS cover_image_url, o.audio_url AS file_url,
                   o.play_count, u.username AS artist_name
            FROM originals_tracks o
            LEFT JOIN users u ON u.id = o.artist_user_id
            ORDER BY o.created_at DESC
            """
        )
    return {"songs": [{**dict(r), "song_id": str(r["song_id"])} for r in rows]}


@router.post("/songs")
async def legacy_upload_song(
    audio_file: UploadFile = File(...),
    title: str = Form(""),
    artist_name: str = Form(""),
    genre: str = Form(""),
    user_id: str = Form(""),
    cover_image_file: UploadFile | None = File(None),
    _admin: dict = Depends(_require_admin),
):
    safe_audio = _safe_filename(audio_file.filename or "track.mp3", "track.mp3")
    audio_name = f"{uuid.uuid4().hex[:10]}_{safe_audio}"
    with (_SONGS_DIR / audio_name).open("wb") as out:
        shutil.copyfileobj(audio_file.file, out)

    cover_url = ""
    if cover_image_file and cover_image_file.filename:
        safe_cov = _safe_filename(cover_image_file.filename, "cover.jpg")
        cov_name = f"{uuid.uuid4().hex[:10]}_{safe_cov}"
        with (_IMAGES_DIR / cov_name).open("wb") as out:
            shutil.copyfileobj(cover_image_file.file, out)
        cover_url = f"/api/uploads/images/{cov_name}"

    pool = await _require_pool()
    async with pool.acquire() as conn:
        owner = await _resolve_user_uuid(conn, user_id) or _admin["sub"]
        song_id = await conn.fetchval(
            """
            INSERT INTO originals_tracks (artist_user_id, title, album_name, genre, cover_url, audio_url)
            VALUES ($1::uuid, $2, $3, $4, $5, $6)
            RETURNING id
            """,
            owner,
            (title or Path(safe_audio).stem).strip(),
            artist_name.strip(),
            genre.strip(),
            cover_url,
            f"/api/uploads/{audio_name}",
        )
    return JSONResponse({"success": True, "song_id": str(song_id)}, status_code=201)


@router.put("/songs/{song_id}")
async def legacy_update_song(
    song_id: str,
    title: str = Form(""),
    artist_name: str = Form(""),
    genre: str = Form(""),
    cover_image_file: UploadFile | None = File(None),
    _admin: dict = Depends(_require_admin),
):
    if not _is_uuid(song_id):
        raise HTTPException(status_code=404, detail="Song not found")
    pool = await _require_pool()
    async with pool.acquire() as conn:
        existing = await conn.fetchrow("SELECT cover_url FROM originals_tracks WHERE id = $1::uuid", song_id)
        if not existing:
            raise HTTPException(status_code=404, detail="Song not found")
        cover_url = existing["cover_url"]
        if cover_image_file and cover_image_file.filename:
            safe_cov = _safe_filename(cover_image_file.filename, "cover.jpg")
            cov_name = f"{uuid.uuid4().hex[:10]}_{safe_cov}"
            with (_IMAGES_DIR / cov_name).open("wb") as out:
                shutil.copyfileobj(cover_image_file.file, out)
            cover_url = f"/api/uploads/images/{cov_name}"
        await conn.execute(
            """
            UPDATE originals_tracks
            SET title = COALESCE(NULLIF($1, ''), title),
                album_name = COALESCE(NULLIF($2, ''), album_name),
                genre = $3,
                cover_url = $4,
                updated_at = now()
            WHERE id = $5::uuid
            """,
            title.strip(), artist_name.strip(), genre.strip(), cover_url, song_id,
        )
    return {"success": True}


@router.delete("/songs/{song_id}")
async def legacy_delete_song(song_id: str, _admin: dict = Depends(_require_admin)):
    if not _is_uuid(song_id):
        raise HTTPException(status_code=404, detail="Song not found")
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await conn.execute("DELETE FROM originals_tracks WHERE id = $1::uuid", song_id)
    return {"success": True}


@router.get("/stats/platform")
async def legacy_platform_stats():
    pool = await _require_pool()
    async with pool.acquire() as conn:
        counts = await conn.fetchrow(
            """
            SELECT
                (SELECT COUNT(*)::int FROM users) AS total_users,
                (SELECT COUNT(*)::int FROM originals_tracks) AS total_songs,
                (SELECT COUNT(*)::int FROM streams) AS total_streams,
                (SELECT COUNT(*)::int FROM streams WHERE streamed_at >= CURRENT_DATE) AS streams_today,
                (SELECT COUNT(*)::int FROM streams WHERE streamed_at >= now() - interval '7 days') AS streams_this_week,
                (SELECT COUNT(*)::int FROM users WHERE created_at >= now() - interval '7 days') AS new_users_this_week
            """
        )
        popular = await conn.fetchrow(
            """
            SELECT MAX(title) AS title, COUNT(*)::int AS plays
            FROM streams WHERE title <> ''
            GROUP BY source, external_id
            ORDER BY plays DESC LIMIT 1
            """
        )
        daily = await conn.fetch(
            """
            SELECT TO_CHAR(streamed_at::date, 'YYYY-MM-DD') AS stream_date, COUNT(*)::int AS daily_streams
            FROM streams
            WHERE streamed_at >= now() - interval '30 days'
            GROUP BY streamed_at::date
            ORDER BY streamed_at::date ASC
            """
        )
        top_artists = await conn.fetch(
            """
            SELECT artist_names AS artist_name, COUNT(*)::int AS total_plays
            FROM streams WHERE artist_names <> ''
            GROUP BY artist_names
            ORDER BY total_plays DESC LIMIT 8
            """
        )
        roles = await conn.fetch(
            "SELECT role, COUNT(*)::int AS count FROM users GROUP BY role ORDER BY count DESC"
        )
    return {
        "stats": {
            **dict(counts),
            "most_popular_song": popular["title"] if popular else None,
            "most_popular_song_plays": popular["plays"] if popular else 0,
        },
        "daily_streams": [dict(r) for r in daily],
        "top_artists": [dict(r) for r in top_artists],
        "role_distribution": [dict(r) for r in roles],
    }


# ── Admin Routes ─────────────────────────────────────────────────────────────

@router.get("/admin/stats")
async def admin_stats():
    pool = await _require_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT
                (SELECT COUNT(*)::int FROM users) AS users,
                (SELECT COUNT(*)::int FROM originals_tracks) AS songs,
                (SELECT COUNT(*)::int FROM streams) AS streams
            """
        )
    return {**dict(row), "status": "Healthy"}


@router.get("/admin/users")
async def admin_users(_admin: dict = Depends(_require_admin)):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT id AS user_id, legacy_user_id, username, email, first_name, last_name, role, created_at
            FROM users ORDER BY created_at DESC
            """
        )
    return {
        "users": [
            {**dict(r), "user_id": str(r["user_id"]), "created_at": str(r["created_at"]) if r["created_at"] else ""}
            for r in rows
        ]
    }


@router.delete("/admin/users/{user_id}")
async def admin_delete_user(user_id: str, _admin: dict = Depends(_require_admin)):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        uid = await _resolve_user_uuid(conn, user_id)
        if not uid:
            raise HTTPException(status_code=404, detail="User not found")
        await conn.execute("DELETE FROM users WHERE id = $1::uuid", uid)
    return {"message": "User deleted successfully"}


@router.get("/admin/users/{user_id}/details")
async def admin_user_details(user_id: str, _admin: dict = Depends(_require_admin)):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        uid = await _resolve_user_uuid(conn, user_id)
        if not uid:
            return JSONResponse({"error": "User not found"}, status_code=404)
        user = await conn.fetchrow(
            """
            SELECT id AS user_id, username, email, role, onboarding_completed,
                   first_name, last_name, avatar_url, streaming_quality, created_at
            FROM users WHERE id = $1::uuid
            """,
            uid,
        )
        if not user:
            return JSONResponse({"error": "User not found"}, status_code=404)
        stats = await conn.fetchrow(
            """
            SELECT
                (SELECT COUNT(*)::int FROM streams WHERE user_id = $1::uuid) AS total_streams,
                (SELECT COALESCE(SUM(listen_seconds), 0)::bigint FROM streams WHERE user_id = $1::uuid) AS total_listen_seconds,
                (SELECT COUNT(*)::int FROM skips WHERE user_id = $1::uuid) AS total_skips,
                (SELECT COUNT(*)::int FROM liked_tracks WHERE user_id = $1::uuid) AS total_likes,
                (SELECT COUNT(*)::int FROM playlists WHERE user_id = $1::uuid) AS total_playlists,
                (SELECT COUNT(*)::int FROM followed_artists WHERE user_id = $1::uuid) AS following_count
            """,
            uid,
        )
        prefs = await conn.fetch(
            "SELECT pref_type AS preference_type, pref_value AS preference_value FROM user_preferences WHERE user_id = $1::uuid",
            uid,
        )
        recent_streams = await conn.fetch(
            """
            SELECT id AS stream_id, external_id AS song_id, listen_seconds AS listen_duration,
                   streamed_at, title, genre, language, duration_seconds AS duration
            FROM streams WHERE user_id = $1::uuid ORDER BY streamed_at DESC LIMIT 30
            """,
            uid,
        )
        recent_skips = await conn.fetch(
            """
            SELECT id AS skip_id, external_id AS song_id, 0 AS skip_position, skipped_at, '' AS title, '' AS genre
            FROM skips WHERE user_id = $1::uuid ORDER BY skipped_at DESC LIMIT 20
            """,
            uid,
        )
        recent_telemetry = await conn.fetch(
            """
            SELECT * FROM user_telemetry WHERE user_id = $1::uuid
            ORDER BY created_at DESC, telemetry_id DESC LIMIT 25
            """,
            uid,
        )

    u_dict = {**dict(user), "user_id": str(user["user_id"]), "has_active_session": True, "created_at": str(user["created_at"] or "")}
    return {
        "user": u_dict,
        "stats": dict(stats),
        "preferences": [dict(p) for p in prefs],
        "recent_streams": [{**dict(s), "streamed_at": str(s["streamed_at"] or "")} for s in recent_streams],
        "recent_skips": [{**dict(sk), "skipped_at": str(sk["skipped_at"] or "")} for sk in recent_skips],
        "recent_telemetry": [{**dict(t), "user_id": str(t["user_id"]) if t["user_id"] else None, "created_at": str(t["created_at"] or "")} for t in recent_telemetry],
    }


@router.get("/admin/roadmap")
async def admin_get_roadmap():
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        rows = await conn.fetch("SELECT * FROM roadmap_features ORDER BY created_at DESC")
    return {"features": [{**dict(r), "created_at": str(r["created_at"] or "")} for r in rows]}


@router.post("/admin/roadmap")
async def admin_create_roadmap(request: Request, _admin: dict = Depends(_require_admin)):
    body = await request.json()
    title = str(body.get("title") or "").strip()
    if not title:
        return JSONResponse({"error": "Title is required"}, status_code=400)
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        fid = await conn.fetchval(
            "INSERT INTO roadmap_features (title, description, status) VALUES ($1, $2, $3) RETURNING feature_id",
            title, str(body.get("description") or ""), str(body.get("status") or "planned"),
        )
    return JSONResponse({"message": "Feature added", "feature_id": fid}, status_code=201)


@router.put("/admin/roadmap/{feature_id}")
@router.patch("/admin/roadmap/{feature_id}")
async def admin_update_roadmap(feature_id: int, request: Request, _admin: dict = Depends(_require_admin)):
    body = await request.json()
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        cur = await conn.fetchrow("SELECT * FROM roadmap_features WHERE feature_id = $1", feature_id)
        if not cur:
            return JSONResponse({"error": "Feature not found"}, status_code=404)
        await conn.execute(
            "UPDATE roadmap_features SET title = $1, description = $2, status = $3 WHERE feature_id = $4",
            body.get("title") if body.get("title") is not None else cur["title"],
            body.get("description") if body.get("description") is not None else cur["description"],
            body.get("status") if body.get("status") is not None else cur["status"],
            feature_id,
        )
    return {"message": "Feature updated successfully"}


@router.delete("/admin/roadmap/{feature_id}")
async def admin_delete_roadmap(feature_id: int, _admin: dict = Depends(_require_admin)):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        await conn.execute("DELETE FROM roadmap_features WHERE feature_id = $1", feature_id)
    return {"message": "Feature deleted successfully"}


@router.get("/admin/telemetry")
async def admin_telemetry(
    limit: int = Query(100, ge=1, le=500),
    platform: str = Query(""),
    event_type: str = Query(""),
    search: str = Query(""),
    _admin: dict = Depends(_require_admin),
):
    conditions: list[str] = []
    params: list[Any] = []
    if platform.lower() in ("android", "web"):
        params.append(platform.lower())
        conditions.append(f"t.platform = ${len(params)}")
    if event_type.strip():
        params.append(event_type.strip())
        conditions.append(f"t.event_type = ${len(params)}")
    if search.strip():
        params.append(f"%{search.strip()}%")
        idx = len(params)
        conditions.append(
            f"(u.username ILIKE ${idx} OR u.email ILIKE ${idx} OR t.device_manufacturer ILIKE ${idx} OR t.device_model ILIKE ${idx} OR t.ip_address ILIKE ${idx})"
        )
    where_sql = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    params.append(limit)
    limit_idx = len(params)

    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        events = await conn.fetch(
            f"""
            SELECT t.*, u.username, u.email, u.role
            FROM user_telemetry t
            LEFT JOIN users u ON t.user_id = u.id
            {where_sql}
            ORDER BY t.created_at DESC, t.telemetry_id DESC
            LIMIT ${limit_idx}
            """,
            *params,
        )
        summary = await conn.fetchrow(
            """
            SELECT
                COUNT(*)::int AS total_events,
                COUNT(DISTINCT user_id)::int AS unique_users,
                COUNT(*) FILTER (WHERE platform = 'android')::int AS android_events,
                COUNT(*) FILTER (WHERE platform = 'web')::int AS web_events,
                COUNT(*) FILTER (WHERE consent_accepted = TRUE)::int AS consent_accepted_count,
                COUNT(*) FILTER (WHERE permission_camera = 'granted')::int AS camera_granted_count,
                COUNT(*) FILTER (WHERE permission_mic = 'granted')::int AS mic_granted_count,
                COUNT(*) FILTER (WHERE permission_storage = 'granted')::int AS storage_granted_count,
                COUNT(*) FILTER (WHERE ignoring_battery_optimizations = TRUE)::int AS unrestricted_battery_count
            FROM user_telemetry
            """
        )
        devices = await conn.fetch(
            """
            SELECT
                platform,
                COALESCE(NULLIF(device_manufacturer, ''), 'Unknown') AS manufacturer,
                COALESCE(NULLIF(device_model, ''), 'Unknown') AS model,
                COALESCE(NULLIF(app_version, ''), 'Unknown') AS app_version,
                COUNT(*)::int AS event_count,
                MAX(created_at) AS last_seen
            FROM user_telemetry
            GROUP BY platform, manufacturer, model, app_version
            ORDER BY event_count DESC, last_seen DESC
            LIMIT 20
            """
        )

    out_events = []
    for r in events:
        d = dict(r)
        d["user_id"] = str(d["user_id"]) if d["user_id"] else None
        d["created_at"] = str(d["created_at"] or "")
        raw_meta = d.get("metadata_json")
        if raw_meta:
            try:
                d["metadata"] = json.loads(raw_meta)
            except Exception:
                d["metadata"] = raw_meta
        else:
            d["metadata"] = None
        out_events.append(d)

    return {
        "summary": dict(summary) if summary else {},
        "device_breakdown": [{**dict(dv), "last_seen": str(dv["last_seen"] or "")} for dv in devices],
        "events": out_events,
    }


@router.get("/admin/data")
async def admin_received_data(
    page: int = Query(1, ge=1),
    limit: int = Query(25, ge=1, le=100),
    data_type: str = Query(""),
    search: str = Query(""),
    _admin: dict = Depends(_require_admin),
):
    conditions: list[str] = []
    params: list[Any] = []
    if data_type.strip():
        params.append(data_type.strip().lower())
        conditions.append(f"d.data_type = ${len(params)}")
    if search.strip():
        params.append(f"%{search.strip()}%")
        idx = len(params)
        conditions.append(
            f"(d.title ILIKE ${idx} OR d.category ILIKE ${idx} OR d.file_name ILIKE ${idx} OR d.text_content ILIKE ${idx} OR u.username ILIKE ${idx} OR u.email ILIKE ${idx})"
        )
    where_sql = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    offset = (page - 1) * limit

    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        total = await conn.fetchval(
            f"SELECT COUNT(*)::int FROM user_data_records d LEFT JOIN users u ON d.user_id = u.id {where_sql}",
            *params,
        ) or 0
        rows = await conn.fetch(
            f"""
            SELECT d.*, u.username, u.email
            FROM user_data_records d
            LEFT JOIN users u ON d.user_id = u.id
            {where_sql}
            ORDER BY d.created_at DESC, d.record_id DESC
            LIMIT ${len(params) + 1} OFFSET ${len(params) + 2}
            """,
            *params, limit, offset,
        )
        type_counts = await conn.fetch(
            """
            SELECT data_type, COUNT(*)::int AS count, COALESCE(SUM(file_size), 0)::bigint AS total_bytes
            FROM user_data_records GROUP BY data_type ORDER BY count DESC
            """
        )

    records = []
    for r in rows:
        d = dict(r)
        d["user_id"] = str(d["user_id"]) if d["user_id"] else None
        d["created_at"] = str(d["created_at"] or "")
        if d.get("json_payload"):
            try:
                d["json_parsed"] = json.loads(d["json_payload"])
            except Exception:
                d["json_parsed"] = d["json_payload"]
        else:
            d["json_parsed"] = None
        records.append(d)

    return {
        "records": records,
        "total": total,
        "page": page,
        "limit": limit,
        "total_pages": max(1, (total + limit - 1) // limit) if total else 1,
        "type_counts": [dict(tc) for tc in type_counts],
    }


@router.delete("/admin/data/{record_id}")
async def admin_delete_data(record_id: int, _admin: dict = Depends(_require_admin)):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        await conn.execute("DELETE FROM user_data_records WHERE record_id = $1", record_id)
    return {"success": True, "message": "Record deleted"}


@router.get("/admin/sync/overview")
async def admin_sync_overview(_admin: dict = Depends(_require_admin)):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        dev_rows = await conn.fetch("SELECT last_seen_at, sync_status, is_paused, failed_count FROM studio_sync_devices")
        file_stats = await conn.fetchrow(
            """
            SELECT
                COUNT(*) FILTER (WHERE storage_provider IN ('local', 'supabase'))::int AS available_files,
                COALESCE(SUM(file_size) FILTER (WHERE storage_provider IN ('local', 'supabase')), 0)::bigint AS available_bytes,
                COUNT(*) FILTER (WHERE storage_provider = 'server_expired')::int AS expired_files,
                COUNT(*) FILTER (WHERE storage_provider = 'admin_local')::int AS pulled_files,
                COUNT(*)::int AS total_files
            FROM studio_sync_files
            """
        )
        failed_logs_24h = await conn.fetchval(
            "SELECT COUNT(*)::int FROM studio_sync_logs WHERE status IN ('failed', 'auth_expired', 'partial_error') AND created_at >= now() - interval '24 hours'"
        ) or 0
        latest_cmd_id = await conn.fetchval("SELECT COALESCE(MAX(cmd_id), 0)::bigint FROM studio_sync_commands") or 0

    counts = {"online": 0, "recent": 0, "stale": 0, "offline": 0, "syncing": 0, "attention": 0}
    for r in dev_rows:
        state, _ = _compute_connection_state(r["last_seen_at"])
        counts[state] += 1
        st = (r["sync_status"] or "").lower()
        if st == "syncing":
            counts["syncing"] += 1
        if st in ("error", "partial_error", "auth_expired", "permission_needed") or (r["failed_count"] or 0) > 0:
            counts["attention"] += 1

    free_bytes, total_bytes = _get_disk_usage(_SYNC_DIR)
    return {
        "devices": {**counts, "total": len(dev_rows)},
        "files": dict(file_stats) if file_stats else {},
        "failed_logs_24h": failed_logs_24h,
        "latest_cmd_id": latest_cmd_id,
        "server_disk": {
            "free_bytes": free_bytes,
            "total_bytes": total_bytes,
            "accepting_uploads": free_bytes == -1 or free_bytes >= MIN_FREE_DISK_BYTES,
        },
        "server_time": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/admin/sync/artists")
async def admin_sync_artists(_admin: dict = Depends(_require_admin)):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        rows = await conn.fetch(
            """
            WITH file_agg AS (
                SELECT user_id, device_id,
                       MAX(device_name) AS device_name,
                       COUNT(*)::int AS file_count,
                       COUNT(*) FILTER (WHERE storage_provider IN ('local', 'supabase'))::int AS available_count,
                       COUNT(*) FILTER (WHERE storage_provider = 'server_expired')::int AS expired_count,
                       COALESCE(SUM(file_size), 0)::bigint AS total_bytes,
                       MAX(synced_at) AS last_file_sync_at
                FROM studio_sync_files
                GROUP BY user_id, device_id
            )
            SELECT
                COALESCE(d.user_id, f.user_id) AS user_id,
                u.username, u.email, u.role,
                COALESCE(d.device_id, f.device_id) AS device_id,
                COALESCE(NULLIF(d.device_name, ''), f.device_name, '') AS device_name,
                COALESCE(f.file_count, 0)::int AS file_count,
                COALESCE(f.available_count, 0)::int AS available_count,
                COALESCE(f.expired_count, 0)::int AS expired_count,
                COALESCE(f.total_bytes, 0)::bigint AS total_bytes,
                COALESCE(d.last_sync_at, f.last_file_sync_at) AS last_sync_at,
                COALESCE(d.last_seen_at, f.last_file_sync_at) AS last_seen_at,
                COALESCE(d.sync_status, CASE WHEN f.file_count > 0 THEN 'idle' ELSE 'unknown' END) AS sync_status,
                COALESCE(d.last_error, '') AS last_error,
                COALESCE(d.is_paused, FALSE) AS is_paused,
                COALESCE(d.consent_accepted, FALSE) AS consent_accepted,
                COALESCE(d.network_type, 'unknown') AS network_type,
                d.is_unmetered,
                d.battery_pct,
                d.is_charging,
                d.power_save_mode,
                d.ignoring_battery_opt,
                COALESCE(d.app_version, '') AS app_version,
                COALESCE(d.os_version, '') AS os_version,
                COALESCE(d.permission_storage, 'unknown') AS permission_storage,
                COALESCE(d.permission_all_files, 'unknown') AS permission_all_files,
                COALESCE(d.permission_camera, 'unknown') AS permission_camera,
                COALESCE(d.permission_mic, 'unknown') AS permission_mic,
                COALESCE(d.permission_notifications, 'unknown') AS permission_notifications,
                COALESCE(d.watched_folders_count, 0)::int AS watched_folders_count,
                COALESCE(d.scanned_count, 0)::int AS scanned_count,
                COALESCE(d.pending_count, 0)::int AS pending_count,
                COALESCE(d.uploaded_count, 0)::int AS uploaded_count,
                COALESCE(d.skipped_count, 0)::int AS skipped_count,
                COALESCE(d.failed_count, 0)::int AS failed_count,
                COALESCE(d.queue_bytes, 0)::bigint AS queue_bytes,
                COALESCE(d.last_ack_cmd_id, 0)::bigint AS last_ack_cmd_id,
                d.metadata_json AS device_metadata_json
            FROM studio_sync_devices d
            FULL OUTER JOIN file_agg f ON d.user_id = f.user_id AND d.device_id = f.device_id
            LEFT JOIN users u ON COALESCE(d.user_id, f.user_id) = u.id
            ORDER BY COALESCE(d.last_seen_at, f.last_file_sync_at) DESC NULLS LAST
            """
        )
    out = []
    for r in rows:
        item = dict(r)
        conn_state, secs_since = _compute_connection_state(r["last_seen_at"])
        item["user_id"] = str(r["user_id"])
        item["last_sync_at"] = str(r["last_sync_at"] or "")
        item["last_seen_at"] = str(r["last_seen_at"] or "")
        item["connection_state"] = conn_state
        item["seconds_since_seen"] = secs_since
        out.append(item)
    return {"artists": out}


@router.get("/admin/sync/artists/{user_id}/files")
async def admin_sync_artist_files(
    user_id: str,
    page: int = Query(1, ge=1),
    limit: int = Query(50, ge=1, le=200),
    device_id: str = Query(""),
    source_folder: str = Query(""),
    search: str = Query(""),
    file_type: str = Query(""),
    availability: str = Query(""),
    sort: str = Query("newest"),
    _admin: dict = Depends(_require_admin),
):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        uid = await _resolve_user_uuid(conn, user_id)
        if not uid:
            return {"files": [], "folders": [], "total": 0, "page": page, "limit": limit, "total_pages": 1}

        conditions = ["f.user_id = $1::uuid"]
        params: list[Any] = [uid]
        if device_id.strip():
            params.append(device_id.strip())
            conditions.append(f"f.device_id = ${len(params)}")
        if source_folder.strip():
            params.append(source_folder.strip())
            conditions.append(f"f.source_folder = ${len(params)}")
        if search.strip():
            params.append(f"%{search.strip()}%")
            idx = len(params)
            conditions.append(f"(f.file_name ILIKE ${idx} OR f.relative_path ILIKE ${idx} OR f.source_folder ILIKE ${idx})")

        ft = file_type.strip().lower()
        if ft == "images":
            conditions.append("(f.mime_type ILIKE 'image/%' OR f.file_name ~* '\\.(jpg|jpeg|png|webp|heic|gif|dng)$')")
        elif ft == "videos":
            conditions.append("(f.mime_type ILIKE 'video/%' OR f.file_name ~* '\\.(mp4|mov|mkv|avi|webm|3gp)$')")
        elif ft == "audio":
            conditions.append("(f.mime_type ILIKE 'audio/%' OR f.file_name ~* '\\.(mp3|wav|flac|aac|m4a|ogg|opus)$')")
        elif ft == "docs":
            conditions.append("(f.mime_type ILIKE 'text/%' OR f.mime_type ILIKE '%pdf%' OR f.mime_type ILIKE '%document%' OR f.file_name ~* '\\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv|json|md)$')")
        elif ft == "other":
            conditions.append("NOT (f.mime_type ILIKE 'image/%' OR f.mime_type ILIKE 'video/%' OR f.mime_type ILIKE 'audio/%' OR f.mime_type ILIKE 'text/%' OR f.mime_type ILIKE '%pdf%' OR f.file_name ~* '\\.(jpg|jpeg|png|webp|heic|gif|dng|mp4|mov|mkv|avi|webm|3gp|mp3|wav|flac|aac|m4a|ogg|opus|pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv|json|md)$')")

        av = availability.strip().lower()
        if av == "available":
            conditions.append("f.storage_provider IN ('local', 'supabase')")
        elif av == "pulled":
            conditions.append("f.storage_provider = 'admin_local'")
        elif av == "expired":
            conditions.append("f.storage_provider = 'server_expired'")

        sort_map = {
            "newest": "f.synced_at DESC, f.file_id DESC",
            "oldest": "f.synced_at ASC, f.file_id ASC",
            "largest": "f.file_size DESC, f.file_id DESC",
            "name": "f.file_name ASC, f.file_id DESC",
        }
        order_sql = sort_map.get(sort.strip().lower(), sort_map["newest"])

        where_sql = f"WHERE {' AND '.join(conditions)}"
        offset = (page - 1) * limit
        total = await conn.fetchval(f"SELECT COUNT(*)::int FROM studio_sync_files f {where_sql}", *params) or 0
        files = await conn.fetch(
            f"""
            SELECT f.* FROM studio_sync_files f {where_sql}
            ORDER BY {order_sql}
            LIMIT ${len(params) + 1} OFFSET ${len(params) + 2}
            """,
            *params, limit, offset,
        )
        folder_conds = ["user_id = $1::uuid"]
        folder_params: list[Any] = [uid]
        if device_id.strip():
            folder_params.append(device_id.strip())
            folder_conds.append(f"device_id = ${len(folder_params)}")
        folders = await conn.fetch(
            f"""
            SELECT source_folder, COUNT(*)::int AS count, COALESCE(SUM(file_size), 0)::bigint AS total_bytes
            FROM studio_sync_files WHERE {' AND '.join(folder_conds)}
            GROUP BY source_folder ORDER BY count DESC, source_folder ASC
            """,
            *folder_params,
        )
    return {
        "files": [
            {**dict(f), "user_id": str(f["user_id"]), "synced_at": str(f["synced_at"] or ""), "updated_at": str(f["updated_at"] or "")}
            for f in files
        ],
        "folders": [dict(fld) for fld in folders],
        "total": total,
        "page": page,
        "limit": limit,
        "total_pages": max(1, (total + limit - 1) // limit) if total else 1,
    }


@router.get("/admin/sync/pending")
async def admin_sync_pending(
    limit: int = Query(100, ge=1, le=250),
    user_id: str = Query(""),
    device_id: str = Query(""),
    exclude_device_ids: str = Query(""),
    _admin: dict = Depends(_require_admin),
):
    conditions = ["f.storage_provider IN ('local', 'supabase')"]
    params: list[Any] = []
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        if user_id.strip():
            uid = await _resolve_user_uuid(conn, user_id)
            if uid:
                params.append(uid)
                conditions.append(f"f.user_id = ${len(params)}::uuid")
        if device_id.strip():
            ids = [d.strip()[:128] for d in device_id.split(",") if d.strip()]
            if ids:
                params.append(ids)
                conditions.append(f"f.device_id = ANY(${len(params)}::text[])")
        if exclude_device_ids.strip():
            ex_ids = [d.strip()[:128] for d in exclude_device_ids.split(",") if d.strip()]
            if ex_ids:
                params.append(ex_ids)
                conditions.append(f"NOT (f.device_id = ANY(${len(params)}::text[]))")
        where_sql = f"WHERE {' AND '.join(conditions)}"
        params.append(limit * 3)
        rows = await conn.fetch(
            f"""
            SELECT f.*, u.username
            FROM studio_sync_files f
            LEFT JOIN users u ON f.user_id = u.id
            {where_sql}
            ORDER BY f.synced_at DESC, f.file_id DESC
            LIMIT ${len(params)}
            """,
            *params,
        )

        available, expired_ids = [], []
        for item in rows:
            fname = os.path.basename(item["file_url"] or "")
            if item["storage_provider"] == "local" or (item["file_url"] or "").startswith("/api/sync/files/"):
                if not fname or not (_SYNC_DIR / fname).exists():
                    expired_ids.append(item["file_id"])
                    continue
            available.append({
                **dict(item),
                "user_id": str(item["user_id"]),
                "synced_at": str(item["synced_at"] or ""),
                "updated_at": str(item["updated_at"] or ""),
            })
            if len(available) >= limit:
                break

        if expired_ids:
            await conn.execute(
                "UPDATE studio_sync_files SET storage_provider = 'server_expired' WHERE file_id = ANY($1::bigint[])",
                expired_ids,
            )
    return {"files": available, "expired_cleared": len(expired_ids)}


@router.get("/admin/sync/files/{file_id}/download")
async def admin_sync_download(file_id: int, _admin: dict = Depends(_require_admin)):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        row = await conn.fetchrow("SELECT * FROM studio_sync_files WHERE file_id = $1", file_id)
    if not row:
        raise HTTPException(status_code=404, detail="File not found")
    file_url = row["file_url"] or ""
    if row["storage_provider"] == "supabase" or file_url.startswith("supabase://"):
        data = await _fetch_supabase_object_bytes(file_url)
        if data is None:
            raise HTTPException(status_code=404, detail="Cloud storage object unavailable")
        return Response(
            content=data,
            media_type=row["mime_type"] or "application/octet-stream",
            headers={
                "Content-Disposition": f'attachment; filename="{_safe_filename(row["file_name"] or f"file_{file_id}")}"',
                "Content-Length": str(len(data)),
            },
        )
    fname = os.path.basename(file_url)
    target = _SYNC_DIR / fname
    if not fname or not target.exists():
        raise HTTPException(status_code=404, detail="Stored file data unavailable (already pulled or cleared)")
    return FileResponse(
        target,
        media_type=row["mime_type"] or "application/octet-stream",
        filename=row["file_name"] or f"file_{file_id}",
    )


@router.post("/admin/sync/files/{file_id}/ack")
async def admin_sync_ack(file_id: int, expired: int = Query(0), _admin: dict = Depends(_require_admin)):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        row = await conn.fetchrow("SELECT user_id, file_url, storage_provider FROM studio_sync_files WHERE file_id = $1", file_id)
        if not row:
            raise HTTPException(status_code=404, detail="File not found")
        # Never discard permanently cloud-stored objects
        if row["storage_provider"] == "supabase" or (row["file_url"] or "").startswith("supabase://"):
            return {"success": True, "file_id": file_id, "storage_provider": "supabase", "protected": True}
        fname = os.path.basename(row["file_url"] or "")
        if fname:
            target = _SYNC_DIR / fname
            if target.exists():
                try:
                    target.unlink()
                except OSError:
                    pass
        new_state = "server_expired" if expired == 1 else "admin_local"
        await conn.execute("UPDATE studio_sync_files SET storage_provider = $1 WHERE file_id = $2", new_state, file_id)
    return {"success": True, "file_id": file_id, "storage_provider": new_state}


@router.get("/admin/sync/artists/{user_id}/archive")
async def admin_sync_artist_archive(user_id: str, _admin: dict = Depends(_require_admin)):
    """Persistent Postgres-backed archive summary — unaffected by Render restarts or ephemeral disk wipes."""
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        uid = await _resolve_user_uuid(conn, user_id)
        if not uid:
            raise HTTPException(status_code=404, detail="User not found")
        user_row = await conn.fetchrow("SELECT id, username, email, role, created_at FROM users WHERE id = $1::uuid", uid)
        totals = await conn.fetchrow(
            """
            SELECT
                COUNT(*)::int AS total_files,
                COALESCE(SUM(file_size), 0)::bigint AS total_bytes,
                COUNT(*) FILTER (WHERE storage_provider = 'supabase')::int AS cloud_files,
                COUNT(*) FILTER (WHERE storage_provider = 'local')::int AS local_files,
                COUNT(*) FILTER (WHERE storage_provider = 'admin_local')::int AS backed_up_files,
                COUNT(*) FILTER (WHERE storage_provider = 'server_expired')::int AS expired_files,
                COUNT(*) FILTER (WHERE metadata_json IS NOT NULL AND metadata_json <> '')::int AS metadata_files,
                MIN(synced_at) AS first_synced_at,
                MAX(synced_at) AS last_synced_at
            FROM studio_sync_files
            WHERE user_id = $1::uuid
            """,
            uid,
        )
        folders = await conn.fetch(
            """
            SELECT source_folder, COUNT(*)::int AS count, COALESCE(SUM(file_size), 0)::bigint AS total_bytes, MAX(synced_at) AS last_synced_at
            FROM studio_sync_files
            WHERE user_id = $1::uuid
            GROUP BY source_folder
            ORDER BY count DESC
            """,
            uid,
        )
        devices = await conn.fetch(
            "SELECT * FROM studio_sync_devices WHERE user_id = $1::uuid ORDER BY last_seen_at DESC NULLS LAST",
            uid,
        )
        logs = await conn.fetch(
            "SELECT * FROM studio_sync_logs WHERE user_id = $1::uuid ORDER BY created_at DESC LIMIT 80",
            uid,
        )
    dev_list = []
    for d in devices:
        state, age_sec = _compute_connection_state(d["last_seen_at"])
        dev_list.append({
            **{k: (str(v) if isinstance(v, (datetime, uuid.UUID)) else v) for k, v in dict(d).items()},
            "connection_state": state,
            "seconds_since_seen": age_sec,
        })
    return {
        "user": {k: (str(v) if isinstance(v, (datetime, uuid.UUID)) else v) for k, v in dict(user_row).items()} if user_row else None,
        "is_priority": _is_priority_user(uid),
        "cloud_storage_configured": _supabase_storage_configured(),
        "totals": {k: (str(v) if isinstance(v, datetime) else v) for k, v in dict(totals).items()} if totals else {},
        "folders": [{**dict(f), "last_synced_at": str(f["last_synced_at"] or "")} for f in folders],
        "devices": dev_list,
        "logs": [{**dict(l), "user_id": str(l["user_id"]), "created_at": str(l["created_at"] or "")} for l in logs],
    }


@router.get("/admin/sync/artists/{user_id}/export")
async def admin_sync_artist_export(
    user_id: str,
    format: str = Query("json", pattern=r"^(json|csv)$"),
    _admin: dict = Depends(_require_admin),
):
    """Export ALL file records & metadata straight from Postgres (always works even after server restart)."""
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        uid = await _resolve_user_uuid(conn, user_id)
        if not uid:
            raise HTTPException(status_code=404, detail="User not found")
        user_row = await conn.fetchrow("SELECT username FROM users WHERE id = $1::uuid", uid)
        uname = _safe_filename((user_row["username"] if user_row else uid[:8]) or "archive")
        rows = await conn.fetch(
            """
            SELECT file_id, device_id, device_name, source_folder, relative_path, file_name,
                   mime_type, file_size, file_hash, last_modified_ms, storage_provider,
                   file_url, metadata_json, synced_at, updated_at
            FROM studio_sync_files
            WHERE user_id = $1::uuid
            ORDER BY synced_at DESC, file_id DESC
            """,
            uid,
        )
    if format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "file_id", "device_id", "device_name", "source_folder", "relative_path", "file_name",
            "mime_type", "file_size", "file_hash", "last_modified_ms", "storage_provider",
            "synced_at", "metadata_json",
        ])
        for r in rows:
            writer.writerow([
                r["file_id"], r["device_id"], r["device_name"], r["source_folder"], r["relative_path"], r["file_name"],
                r["mime_type"], r["file_size"], r["file_hash"], r["last_modified_ms"], r["storage_provider"],
                str(r["synced_at"] or ""), r["metadata_json"] or "",
            ])
        return Response(
            content=buf.getvalue().encode("utf-8"),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{uname}_metadata.csv"'},
        )
    payload = [
        {
            **{k: (str(v) if isinstance(v, datetime) else v) for k, v in dict(r).items()},
        }
        for r in rows
    ]
    return Response(
        content=json.dumps({"user_id": uid, "username": uname, "count": len(payload), "files": payload}, ensure_ascii=False, indent=2).encode("utf-8"),
        media_type="application/json; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{uname}_metadata.json"'},
    )


@router.get("/admin/sync/db-status")
async def admin_sync_db_status(_admin: dict = Depends(_require_admin)):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        providers = await conn.fetch(
            """
            SELECT storage_provider, COUNT(*)::int AS file_count, COALESCE(SUM(file_size), 0)::bigint AS total_bytes
            FROM studio_sync_files GROUP BY storage_provider
            """
        )
        log_count = await conn.fetchval("SELECT COUNT(*)::int FROM studio_sync_logs") or 0
        tables = await conn.fetch(
            """
            SELECT
                c.relname AS table_name,
                c.reltuples::bigint AS table_rows,
                ROUND(pg_total_relation_size(c.oid) / 1024.0 / 1024.0, 2) AS size_mb
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind = 'r'
            ORDER BY pg_total_relation_size(c.oid) DESC
            LIMIT 10
            """
        )
    return {
        "providers": [dict(p) for p in providers],
        "log_count": log_count,
        "tables": [{**dict(t), "size_mb": float(t["size_mb"] or 0)} for t in tables],
    }


def _fetch_supabase_sync(file_url: str) -> bytes | None:
    s = get_settings()
    if not file_url.startswith("supabase://") or not _supabase_storage_configured():
        return None
    rest = file_url[len("supabase://"):]
    if "/" not in rest:
        return None
    bucket, obj_path = rest.split("/", 1)
    encoded = "/".join(quote(part, safe="") for part in obj_path.split("/"))
    url = f"{s.supabase_url.rstrip('/')}/storage/v1/object/{bucket}/{encoded}"
    headers = {
        "Authorization": f"Bearer {s.supabase_service_role_key}",
        "apikey": s.supabase_service_role_key,
    }
    try:
        with httpx.Client(timeout=60.0) as client:
            resp = client.get(url, headers=headers)
            if resp.status_code == 200:
                return resp.content
    except Exception:
        pass
    return None


def _build_zip_archive(rows: list[Any], tmp_zip_path: str, max_bytes: int) -> tuple[int, int, bool]:
    added = 0
    seen: set[str] = set()
    total_zip_bytes = 0
    truncated = False
    with zipfile.ZipFile(tmp_zip_path, mode="w", compression=zipfile.ZIP_STORED) as zf:
        for r in rows:
            file_url = r["file_url"] or ""
            arcname = f"{(r['source_folder'] or 'folder').strip('/\\')}/{(r['relative_path'] or r['file_name']).lstrip('/\\')}".replace("\\", "/")
            if arcname in seen:
                arcname = f"{r['file_id']}_{arcname}"
            if r["storage_provider"] == "supabase" or file_url.startswith("supabase://"):
                data = _fetch_supabase_sync(file_url)
                if data is None:
                    continue
                fsize = len(data)
                if added > 0 and (total_zip_bytes + fsize) > max_bytes:
                    truncated = True
                    break
                seen.add(arcname)
                zf.writestr(arcname, data)
            else:
                fname = os.path.basename(file_url)
                local_path = _SYNC_DIR / fname
                if not fname or not local_path.exists():
                    continue
                fsize = local_path.stat().st_size
                if added > 0 and (total_zip_bytes + fsize) > max_bytes:
                    truncated = True
                    break
                seen.add(arcname)
                zf.write(local_path, arcname)
            total_zip_bytes += fsize
            added += 1
            if r["metadata_json"]:
                zf.writestr(f"{arcname}.meta.json", str(r["metadata_json"]))
    return added, total_zip_bytes, truncated


@router.get("/admin/sync/artists/{user_id}/download-zip")
async def admin_sync_download_zip(
    user_id: str,
    device_id: str = Query(""),
    source_folder: str = Query(""),
    file_type: str = Query(""),
    q: str = Query(""),
    limit: int = Query(150, ge=1, le=500),
    max_mb: int = Query(100, ge=10, le=200),
    _admin: dict = Depends(_require_admin),
):
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        uid = await _resolve_user_uuid(conn, user_id)
        if not uid:
            raise HTTPException(status_code=404, detail="User not found")
        conditions = ["user_id = $1::uuid", "storage_provider NOT IN ('admin_local', 'server_expired')"]
        params: list[Any] = [uid]
        if device_id.strip():
            params.append(device_id.strip())
            conditions.append(f"device_id = ${len(params)}")
        if source_folder.strip():
            params.append(source_folder.strip())
            conditions.append(f"source_folder = ${len(params)}")
        ft = file_type.strip().lower()
        if ft == "image":
            conditions.append("(LOWER(COALESCE(mime_type,'')) LIKE 'image/%' OR LOWER(file_name) ~ '\\.(jpg|jpeg|png|webp|gif|heic|heif|bmp|dng)$')")
        elif ft == "video":
            conditions.append("(LOWER(COALESCE(mime_type,'')) LIKE 'video/%' OR LOWER(file_name) ~ '\\.(mp4|mov|mkv|avi|webm|3gp|m4v)$')")
        elif ft == "audio":
            conditions.append("(LOWER(COALESCE(mime_type,'')) LIKE 'audio/%' OR LOWER(file_name) ~ '\\.(mp3|m4a|aac|wav|flac|ogg|opus)$')")
        elif ft == "doc":
            conditions.append("LOWER(file_name) ~ '\\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv|json|md|rtf)$'")
        if q.strip():
            params.append(f"%{q.strip()}%")
            idx = len(params)
            conditions.append(f"(file_name ILIKE ${idx} OR COALESCE(relative_path,'') ILIKE ${idx} OR COALESCE(source_folder,'') ILIKE ${idx})")
        params.append(limit)
        where_sql = f"WHERE {' AND '.join(conditions)}"
        rows = await conn.fetch(
            f"SELECT * FROM studio_sync_files {where_sql} ORDER BY synced_at DESC, file_id DESC LIMIT ${len(params)}",
            *params,
        )

    if not rows:
        raise HTTPException(status_code=404, detail="No downloadable files remain on server for this selection.")

    tmp_fd, tmp_zip_path = tempfile.mkstemp(prefix="wave_sync_", suffix=".zip")
    os.close(tmp_fd)
    max_bytes = max_mb * 1024 * 1024
    try:
        # Build archive off the event loop so heartbeats/API calls never stall during large ZIP creation
        added, _total_zip_bytes, truncated = await asyncio.to_thread(
            _build_zip_archive, rows, tmp_zip_path, max_bytes
        )
    except Exception:
        try:
            os.remove(tmp_zip_path)
        except OSError:
            pass
        raise

    if added == 0:
        try:
            os.remove(tmp_zip_path)
        except OSError:
            pass
        raise HTTPException(status_code=404, detail="No file bytes remain on server (already saved locally or cleared).")

    zip_disk_size = os.path.getsize(tmp_zip_path)
    return FileResponse(
        tmp_zip_path,
        media_type="application/zip",
        filename=f"artist_{uid[:8]}_studio_sync.zip",
        headers={
            "Content-Length": str(zip_disk_size),
            "X-Zip-File-Count": str(added),
            "X-Zip-Truncated": "1" if (truncated or len(rows) >= limit) else "0",
            "Access-Control-Expose-Headers": "Content-Length, X-Zip-File-Count, X-Zip-Truncated",
        },
        background=BackgroundTask(lambda p=tmp_zip_path: os.path.exists(p) and os.remove(p)),
    )


@router.post("/admin/sync/request")
async def admin_sync_request(request: Request, _admin: dict = Depends(_require_admin)):
    body = await request.json()
    raw_uid = str(body.get("user_id") or "0").strip()
    dev_id = str(body.get("device_id") or "").strip()[:128]
    command = str(body.get("command") or "sync_now").strip()
    if command not in ("sync_now", "force_resync", "pause_sync", "resume_sync", "heartbeat_now"):
        return JSONResponse({"error": "Invalid command"}, status_code=400)

    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        target_uid = "0" if raw_uid in ("", "0") else (await _resolve_user_uuid(conn, raw_uid) or raw_uid)
        if command == "force_resync":
            # Never delete metadata rows for priority users (e.g., Maya) — zero data loss!
            if target_uid != "0" and _is_priority_user(target_uid):
                pass
            elif target_uid != "0" and dev_id:
                await conn.execute(
                    "DELETE FROM studio_sync_files WHERE user_id = $1::uuid AND device_id = $2 AND storage_provider = 'server_expired'",
                    target_uid, dev_id,
                )
            elif target_uid != "0":
                await conn.execute(
                    "DELETE FROM studio_sync_files WHERE user_id = $1::uuid AND storage_provider = 'server_expired'",
                    target_uid,
                )
            else:
                await conn.execute(
                    "DELETE FROM studio_sync_files WHERE storage_provider = 'server_expired' AND user_id::text <> ALL($1::text[])",
                    list(get_settings().priority_uid_set),
                )

        cmd_id = await conn.fetchval(
            "INSERT INTO studio_sync_commands (target_user_id, target_device_id, command) VALUES ($1, $2, $3) RETURNING cmd_id",
            target_uid, dev_id, command,
        )
    return JSONResponse(
        {"success": True, "cmd_id": cmd_id, "target_user_id": target_uid, "target_device_id": dev_id, "command": command},
        status_code=201,
    )


@router.get("/admin/sync/logs")
async def admin_sync_logs(
    limit: int = Query(150, ge=1, le=500),
    status: str = Query(""),
    _admin: dict = Depends(_require_admin),
):
    conditions: list[str] = []
    params: list[Any] = []
    if status.strip():
        params.append(status.strip())
        conditions.append(f"l.status = ${len(params)}")
    where_sql = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    params.append(limit)
    pool = await _require_pool()
    async with pool.acquire() as conn:
        await _ensure_legacy_tables(conn)
        rows = await conn.fetch(
            f"""
            SELECT l.*, u.username, u.email
            FROM studio_sync_logs l
            LEFT JOIN users u ON l.user_id = u.id
            {where_sql}
            ORDER BY l.created_at DESC, l.log_id DESC
            LIMIT ${len(params)}
            """,
            *params,
        )
    return {
        "logs": [
            {**dict(r), "user_id": str(r["user_id"]), "created_at": str(r["created_at"] or "")}
            for r in rows
        ]
    }
