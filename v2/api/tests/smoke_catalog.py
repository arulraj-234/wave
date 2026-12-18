"""Live smoke test & latency check for Kepo v2 API (catalog-only, no DB needed)."""
import asyncio
import time
import httpx
from app.main import app


async def main() -> None:
    transport = httpx.ASGITransport(app=app)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Health
            t0 = time.perf_counter()
            r = await client.get("/health")
            print(f"GET /health -> {r.status_code} ({(time.perf_counter() - t0)*1000:.0f}ms): {r.json()}")
            assert r.status_code == 200

            # 2. Home (cold)
            t0 = time.perf_counter()
            r = await client.get("/v2/catalog/home")
            cold_ms = (time.perf_counter() - t0) * 1000
            assert r.status_code == 200, r.text
            home = r.json()
            print(
                f"GET /v2/catalog/home (cold) -> {r.status_code} ({cold_ms:.0f}ms): "
                f"artists={len(home['featured_artists'])}, playlists={len(home['featured_playlists'])}, "
                f"trending={len(home['trending_tracks'])}, albums={len(home['new_releases'])}, "
                f"mixes={len(home['mixes'])}"
            )
            assert all(pl["song_count"] > 0 for pl in home["featured_playlists"]), "Empty playlist leaked into home!"
            assert all(a["id"] for a in home["featured_artists"]), "Artist missing id!"

            # Check ArtistRef.id on trending tracks
            tracks_with_artist_ids = sum(
                1 for t in home["trending_tracks"] if t["artists"] and all(a["id"] for a in t["artists"])
            )
            print(f"  trending tracks with clickable artist IDs: {tracks_with_artist_ids}/{len(home['trending_tracks'])}")

            # 3. Home (cached)
            t0 = time.perf_counter()
            r2 = await client.get("/v2/catalog/home")
            warm_ms = (time.perf_counter() - t0) * 1000
            assert r2.status_code == 200
            print(f"GET /v2/catalog/home (cached) -> {r2.status_code} ({warm_ms:.0f}ms)")

            # 4. Artist detail
            if home["featured_artists"]:
                aid = home["featured_artists"][0]["id"]
                t0 = time.perf_counter()
                ra = await client.get(f"/v2/catalog/artists/{aid}")
                print(f"GET /v2/catalog/artists/{aid} -> {ra.status_code} ({(time.perf_counter() - t0)*1000:.0f}ms)")
                assert ra.status_code == 200

            # 5. Playlist detail
            if home["featured_playlists"]:
                pid = home["featured_playlists"][0]["id"]
                t0 = time.perf_counter()
                rp = await client.get(f"/v2/catalog/playlists/{pid}")
                pl_data = rp.json() if rp.status_code == 200 else {}
                print(
                    f"GET /v2/catalog/playlists/{pid} -> {rp.status_code} ({(time.perf_counter() - t0)*1000:.0f}ms) "
                    f"tracks={len(pl_data.get('tracks', []))}"
                )
                assert rp.status_code == 200

            # 6. Search
            t0 = time.perf_counter()
            rs = await client.get("/v2/catalog/search?q=arijit&type=all")
            sdata = rs.json() if rs.status_code == 200 else {}
            print(
                f"GET /v2/catalog/search?q=arijit -> {rs.status_code} ({(time.perf_counter() - t0)*1000:.0f}ms): "
                f"tracks={len(sdata.get('tracks', []))}, artists={len(sdata.get('artists', []))}, "
                f"albums={len(sdata.get('albums', []))}, playlists={len(sdata.get('playlists', []))}"
            )
            assert rs.status_code == 200

    print("SMOKE_TEST_PASSED")


if __name__ == "__main__":
    asyncio.run(main())
