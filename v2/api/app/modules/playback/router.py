import json
from typing import Any
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from app.core.db import get_pool
from app.core.security import get_current_user
from app.schemas.media import SourceType

router = APIRouter(prefix="/playback", tags=["playback"])


class StreamEventBody(BaseModel):
    source: SourceType = "jiosaavn"
    external_id: str = Field(min_length=1)
    title: str = ""
    artist_names: str = ""
    genre: str = ""
    language: str = ""
    cover_url: str = ""
    listen_seconds: int = Field(default=0, ge=0)
    duration_seconds: int = Field(default=0, ge=0)
    snapshot: dict[str, Any] = Field(default_factory=dict)


class SkipEventBody(BaseModel):
    source: SourceType = "jiosaavn"
    external_id: str = Field(min_length=1)


@router.post("/stream")
async def record_stream(body: StreamEventBody, current_user: dict = Depends(get_current_user)):
    pool = get_pool()
    if not pool:
        raise HTTPException(status_code=503, detail="Database not configured")
    async with pool.acquire() as conn:
        await conn.execute(
            """
            INSERT INTO streams
              (user_id, source, external_id, title, artist_names, genre, language, cover_url, listen_seconds, duration_seconds, snapshot)
            VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
            """,
            current_user["sub"], body.source, body.external_id, body.title, body.artist_names,
            body.genre, body.language, body.cover_url, body.listen_seconds, body.duration_seconds,
            json.dumps(body.snapshot),
        )
    return {"recorded": True}


@router.post("/skip")
async def record_skip(body: SkipEventBody, current_user: dict = Depends(get_current_user)):
    pool = get_pool()
    if not pool:
        raise HTTPException(status_code=503, detail="Database not configured")
    async with pool.acquire() as conn:
        await conn.execute(
            "INSERT INTO skips (user_id, source, external_id) VALUES ($1::uuid, $2, $3)",
            current_user["sub"], body.source, body.external_id,
        )
    return {"recorded": True}


@router.get("/recent")
async def get_recent_tracks(current_user: dict = Depends(get_current_user)):
    pool = get_pool()
    if not pool:
        return {"tracks": []}
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT DISTINCT ON (source, external_id)
                   source, external_id, title, artist_names, cover_url, snapshot, streamed_at
            FROM streams
            WHERE user_id = $1::uuid
            ORDER BY source, external_id, streamed_at DESC
            LIMIT 20
            """,
            current_user["sub"],
        )
    sorted_rows = sorted(rows, key=lambda r: r["streamed_at"], reverse=True)[:15]
    return {
        "tracks": [
            {
                "source": r["source"],
                "id": r["external_id"],
                **(r["snapshot"] if isinstance(r["snapshot"], dict) else json.loads(r["snapshot"] or "{}")),
                "title": r["title"],
                "artist_name": r["artist_names"],
                "cover_url": r["cover_url"],
            }
            for r in sorted_rows
        ]
    }
