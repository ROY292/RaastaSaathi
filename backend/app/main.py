"""FastAPI application entry point for RaastaSaathi."""

from contextlib import asynccontextmanager
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.database import create_tables
from app.routers.locations import router as locations_router
from app.routers.landmarks import router as landmarks_router
from app.routers.checkpoints import router as checkpoints_router
from app.routers.orders import router as orders_router


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Prepare persistent storage before the API accepts requests."""
    create_tables()
    yield


app = FastAPI(
    title="RaastaSaathi API",
    version="0.1.0",
    description="Backend foundation for the RaastaSaathi navigation assistant.",
    lifespan=lifespan,
)

allowed_origins = [value.strip() for value in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173").split(",") if value.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Content-Type"],
)

app.include_router(locations_router)
app.include_router(landmarks_router)
app.include_router(checkpoints_router)
app.include_router(orders_router)


@app.get("/health", tags=["system"])
def health_check() -> dict[str, str]:
    """Return a lightweight signal that the API process is available."""
    return {"status": "ok"}
