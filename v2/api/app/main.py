from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import get_settings
from app.core.db import close_db_pool, get_pool, init_db_pool
from app.modules.auth.router import router as auth_router
from app.modules.catalog.router import router as catalog_router
from app.modules.legacy.router import router as legacy_router
from app.modules.library.router import router as library_router
from app.modules.playback.router import router as playback_router
from app.services.deezer import deezer_client
from app.services.jiosaavn import saavn_client


@asynccontextmanager
async def lifespan(_: FastAPI):
    await init_db_pool()
    await saavn_client.start()
    await deezer_client.start()
    yield
    await deezer_client.close()
    await saavn_client.close()
    await close_db_pool()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Kepo Music API v2",
        version="2.0.0",
        lifespan=lifespan,
    )

    origins = list(dict.fromkeys([
        *settings.cors_origins,
        "https://kepo-kappa.vercel.app",
        "https://wavemusic-six.vercel.app",
        "capacitor://localhost",
        "http://localhost",
        "https://localhost",
    ]))

    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(auth_router, prefix="/v2")
    app.include_router(catalog_router, prefix="/v2")
    app.include_router(library_router, prefix="/v2")
    app.include_router(playback_router, prefix="/v2")
    app.include_router(legacy_router, prefix="/api")

    @app.get("/health")
    async def health():
        pool = get_pool()
        db_ok = False
        if pool:
            try:
                async with pool.acquire() as conn:
                    await conn.fetchval("SELECT 1")
                    db_ok = True
            except Exception:
                db_ok = False
        return {
            "status": "ok",
            "version": "2.0.0",
            "database": "connected" if db_ok else "unconfigured_or_down",
            "sync_module": settings.enable_sync_module,
        }

    return app


app = create_app()
