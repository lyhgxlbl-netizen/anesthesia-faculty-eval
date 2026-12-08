"""FastAPI application entrypoint for the Anesthesiology Residency Faculty Evaluation System (2026 3-Party Weighted Edition)."""
from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.database import get_conn, init_db
from app.routers import auth_roster, evaluations, reports
from app.seed_data import seed_database

WEB_DIR = Path(__file__).resolve().parent.parent / "web"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    include_demo = os.environ.get("EVAL_SEED_DEMO", "").strip().lower() in {"1", "true", "yes"}
    with get_conn() as conn:
        seed_database(conn, include_demo_data=include_demo)
    yield


app = FastAPI(
    title="温州市中心医院麻醉专业基地 — 师资年度评价系统（三方加权版）",
    version="2.6.0-triparty",
    lifespan=lifespan,
)

app.include_router(auth_roster.router)
app.include_router(evaluations.router)
app.include_router(reports.router)

if WEB_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(WEB_DIR)), name="static")


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "anesthesia-faculty-eval", "model": "40-5-15-40"}


@app.get("/")
def serve_index() -> FileResponse:
    return FileResponse(str(WEB_DIR / "index.html"))
