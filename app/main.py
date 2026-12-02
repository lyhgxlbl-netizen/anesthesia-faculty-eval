"""FastAPI application entrypoint for the Anesthesiology Residency Faculty Objective Evaluation System."""
from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.database import get_conn, init_db
from app.routers import auth_roster, dim1_ledger, dim2_quality, dim3_management, dim4_bonus_redline, reports
from app.seed_data import seed_database

WEB_DIR = Path(__file__).resolve().parent.parent / "web"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    with get_conn() as conn:
        seed_database(conn, include_demo_data=True)
    yield


app = FastAPI(
    title="温州市中心医院麻醉专业基地 — 师资客观评价系统",
    version="2.0.0-neon",
    lifespan=lifespan,
)

app.include_router(auth_roster.router)
app.include_router(dim1_ledger.router)
app.include_router(dim2_quality.router)
app.include_router(dim3_management.router)
app.include_router(dim4_bonus_redline.router)
app.include_router(reports.router)

if WEB_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(WEB_DIR)), name="static")


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "anesthesia-faculty-eval"}


@app.get("/")
def serve_index() -> FileResponse:
    return FileResponse(str(WEB_DIR / "index.html"))
