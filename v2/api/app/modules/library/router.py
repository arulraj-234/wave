import json
from typing import Any
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from app.core.db import get_pool
from app.core.security import get_current_user
from app.schemas.media import SourceType

router = APIRouter(prefix="/library", tags=["library"])


class ExternalItemBody(BaseModel):
    source: SourceType = "jiosaavn"
    external_id: str = Field(min_length=1)
    snapshot: dict[str, Any] = Field(default_factory=dict)


class CreatePlaylistBody(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    description: str = ""
    is_public: bool = True


class UpdatePlaylistBody(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    description: str = ""
    is_public: bool = True


def _decode_json(val: Any) -> dict[str, Any]:
    return val if isinstance(val, dict) else json.loads(val or "{}")


def _require_pool():
    pool = get_pool()
    if not pool:
        raise HTTPException(status_code=503, detail="Database not configured")
    return pool


@router.get("/likes")
async def list_liked_tracks(current_user: dict = Depends(get_current_user)):
    pool = _require_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            "SELECT source, external_id, snapshot, created_at FROM liked_tracks WHERE user_id = $1::uuid ORDER BY created_at DESC",
            current_user["sub"],
        )
    return {
        "tracks": [
            {"source": r["source"], "id": r["external_id"], **_decode_json(r["snapshot"]), "liked_at": r["created_at"].isoformat()}
            for r in rows
        ]
    }


@router.post("/likes/toggle")
async def toggle_like(body: ExternalItemBody, current_user: dict = Depends(get_current_user)):
    pool = _require_pool()
    uid = current_user["sub"]
    async with pool.acquire() as conn:
        deleted = await conn.execute(
            "DELETE FROM liked_tracks WHERE user_id = $1::uuid AND source = $2 AND external_id = $3",
            uid, body.source, body.external_id,
        )
        if deleted.endswith("1"):
            return {"liked": False}
        await conn.execute(
            """
            INSERT INTO liked_tracks (user_id, source, external_id, snapshot)
            VALUES ($1::uuid, $2, $3, $4::jsonb)
            ON CONFLICT DO NOTHING
            """,
            uid, body.source, body.external_id, json.dumps(body.snapshot),
        )
    return {"liked": True}


@router.get("/following")
async def list_followed_artists(current_user: dict = Depends(get_current_user)):
    pool = _require_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            "SELECT source, external_id, snapshot, created_at FROM followed_artists WHERE user_id = $1::uuid ORDER BY created_at DESC",
            current_user["sub"],
        )
    return {
        "artists": [
            {"source": r["source"], "id": r["external_id"], **_decode_json(r["snapshot"])}
            for r in rows
        ]
    }


@router.post("/following/toggle")
async def toggle_follow(body: ExternalItemBody, current_user: dict = Depends(get_current_user)):
    pool = _require_pool()
    uid = current_user["sub"]
    async with pool.acquire() as conn:
        deleted = await conn.execute(
            "DELETE FROM followed_artists WHERE user_id = $1::uuid AND source = $2 AND external_id = $3",
            uid, body.source, body.external_id,
        )
        if deleted.endswith("1"):
            return {"following": False}
        await conn.execute(
            """
            INSERT INTO followed_artists (user_id, source, external_id, snapshot)
            VALUES ($1::uuid, $2, $3, $4::jsonb)
            ON CONFLICT DO NOTHING
            """,
            uid, body.source, body.external_id, json.dumps(body.snapshot),
        )
    return {"following": True}


@router.get("/playlists")
async def list_user_playlists(current_user: dict = Depends(get_current_user)):
    pool = _require_pool()
    uid = current_user["sub"]
    async with pool.acquire() as conn:
        # Never filter out empty/1-2 song user playlists!
        own = await conn.fetch(
            """
            SELECT p.id, p.title, p.description, p.cover_url, p.is_public,
                   COUNT(pt.external_id)::int AS song_count
            FROM playlists p
            LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
            WHERE p.user_id = $1::uuid
            GROUP BY p.id
            ORDER BY p.created_at DESC
            """,
            uid,
        )
        saved = await conn.fetch(
            "SELECT source, external_id, snapshot FROM saved_playlists WHERE user_id = $1::uuid ORDER BY created_at DESC",
            uid,
        )
    return {
        "owned": [
            {
                "id": str(r["id"]),
                "source": "local",
                "title": r["title"],
                "description": r["description"],
                "cover_url": r["cover_url"],
                "song_count": r["song_count"],
                "is_user_owned": True,
            }
            for r in own
        ],
        "saved": [
            {"source": r["source"], "id": r["external_id"], **_decode_json(r["snapshot"]), "is_user_owned": False}
            for r in saved
        ],
    }


@router.post("/playlists", status_code=status.HTTP_201_CREATED)
async def create_playlist(body: CreatePlaylistBody, current_user: dict = Depends(get_current_user)):
    pool = _require_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            INSERT INTO playlists (user_id, title, description, is_public)
            VALUES ($1::uuid, $2, $3, $4)
            RETURNING id, title, description, cover_url, is_public
            """,
            current_user["sub"], body.title.strip(), body.description.strip(), body.is_public,
        )
    return {
        "playlist": {
            "id": str(row["id"]),
            "source": "local",
            "title": row["title"],
            "description": row["description"],
            "cover_url": row["cover_url"],
            "song_count": 0,
            "is_user_owned": True,
        }
    }


@router.get("/playlists/{playlist_id}")
async def get_user_playlist(playlist_id: str, current_user: dict = Depends(get_current_user)):
    pool = _require_pool()
    async with pool.acquire() as conn:
        pl = await conn.fetchrow(
            "SELECT id, user_id, title, description, cover_url, is_public FROM playlists WHERE id = $1::uuid",
            playlist_id,
        )
        if not pl or (not pl["is_public"] and str(pl["user_id"]) != current_user["sub"]):
            raise HTTPException(status_code=404, detail="Playlist not found")
        rows = await conn.fetch(
            """
            SELECT source, external_id, snapshot, position
            FROM playlist_tracks
            WHERE playlist_id = $1::uuid
            ORDER BY position ASC, added_at ASC
            """,
            playlist_id,
        )
    tracks = [{"source": r["source"], "id": r["external_id"], **_decode_json(r["snapshot"])} for r in rows]
    return {
        "id": str(pl["id"]),
        "source": "local",
        "title": pl["title"],
        "description": pl["description"],
        "cover_url": pl["cover_url"],
        "song_count": len(tracks),
        "is_user_owned": str(pl["user_id"]) == current_user["sub"],
        "tracks": tracks,
    }


@router.post("/playlists/{playlist_id}/tracks")
async def add_track_to_playlist(playlist_id: str, body: ExternalItemBody, current_user: dict = Depends(get_current_user)):
    pool = _require_pool()
    async with pool.acquire() as conn:
        pl = await conn.fetchrow("SELECT user_id FROM playlists WHERE id = $1::uuid", playlist_id)
        if not pl or str(pl["user_id"]) != current_user["sub"]:
            raise HTTPException(status_code=404, detail="Playlist not found")
        next_pos = await conn.fetchval(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM playlist_tracks WHERE playlist_id = $1::uuid",
            playlist_id,
        )
        await conn.execute(
            """
            INSERT INTO playlist_tracks (playlist_id, source, external_id, position, snapshot)
            VALUES ($1::uuid, $2, $3, $4, $5::jsonb)
            ON CONFLICT DO NOTHING
            """,
            playlist_id, body.source, body.external_id, next_pos, json.dumps(body.snapshot),
        )
    return {"added": True}


@router.patch("/playlists/{playlist_id}")
async def update_user_playlist(playlist_id: str, body: UpdatePlaylistBody, current_user: dict = Depends(get_current_user)):
    pool = _require_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            UPDATE playlists
            SET title = $1, description = $2, is_public = $3, updated_at = now()
            WHERE id = $4::uuid AND user_id = $5::uuid
            RETURNING id, title, description, cover_url, is_public
            """,
            body.title.strip(), body.description.strip(), body.is_public, playlist_id, current_user["sub"],
        )
    if not row:
        raise HTTPException(status_code=404, detail="Playlist not found")
    return {
        "playlist": {
            "id": str(row["id"]),
            "source": "local",
            "title": row["title"],
            "description": row["description"],
            "cover_url": row["cover_url"],
            "is_user_owned": True,
        }
    }


@router.delete("/playlists/{playlist_id}")
async def delete_user_playlist(playlist_id: str, current_user: dict = Depends(get_current_user)):
    pool = _require_pool()
    async with pool.acquire() as conn:
        res = await conn.execute(
            "DELETE FROM playlists WHERE id = $1::uuid AND user_id = $2::uuid",
            playlist_id, current_user["sub"],
        )
    if not res.endswith("1"):
        raise HTTPException(status_code=404, detail="Playlist not found")
    return {"deleted": True}


@router.delete("/playlists/{playlist_id}/tracks")
async def remove_track_from_playlist(
    playlist_id: str,
    source: SourceType,
    external_id: str,
    current_user: dict = Depends(get_current_user),
):
    pool = _require_pool()
    async with pool.acquire() as conn:
        pl = await conn.fetchrow("SELECT user_id FROM playlists WHERE id = $1::uuid", playlist_id)
        if not pl or str(pl["user_id"]) != current_user["sub"]:
            raise HTTPException(status_code=404, detail="Playlist not found")
        await conn.execute(
            "DELETE FROM playlist_tracks WHERE playlist_id = $1::uuid AND source = $2 AND external_id = $3",
            playlist_id, source, external_id,
        )
    return {"removed": True}


@router.post("/playlists/saved/toggle")
async def toggle_saved_playlist(body: ExternalItemBody, current_user: dict = Depends(get_current_user)):
    pool = _require_pool()
    uid = current_user["sub"]
    async with pool.acquire() as conn:
        deleted = await conn.execute(
            "DELETE FROM saved_playlists WHERE user_id = $1::uuid AND source = $2 AND external_id = $3",
            uid, body.source, body.external_id,
        )
        if deleted.endswith("1"):
            return {"saved": False}
        await conn.execute(
            """
            INSERT INTO saved_playlists (user_id, source, external_id, snapshot)
            VALUES ($1::uuid, $2, $3, $4::jsonb)
            ON CONFLICT DO NOTHING
            """,
            uid, body.source, body.external_id, json.dumps(body.snapshot),
        )
    return {"saved": True}
