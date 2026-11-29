"""Resident landmark upload and retrieval endpoints."""

from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.landmark_storage import image_path, save_image, validate_image
from app.models import Checkpoint, Landmark, Location
from app.schemas import LandmarkResponse

router = APIRouter(prefix="/api", tags=["landmarks"])


def get_location_or_404(database: Session, location_id: UUID) -> Location:
    location = database.get(Location, str(location_id))
    if location is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Location not found.")
    return location


@router.get("/locations/{location_id}/landmarks", response_model=list[LandmarkResponse])
def list_landmarks(location_id: UUID, database: Session = Depends(get_db)) -> list[Landmark]:
    """Return the resident's visual landmark context for one location."""
    get_location_or_404(database, location_id)
    return list(database.scalars(select(Landmark).where(Landmark.location_id == str(location_id)).order_by(Landmark.created_at.asc())))


@router.post("/locations/{location_id}/landmarks", response_model=LandmarkResponse, status_code=status.HTTP_201_CREATED)
async def create_landmark(
    location_id: UUID,
    name: str = Form(min_length=1, max_length=120),
    description: str = Form(default="", max_length=1_000),
    relationship_to_building: str | None = Form(default=None, max_length=250),
    photo: UploadFile | None = File(default=None),
    database: Session = Depends(get_db),
) -> Landmark:
    """Save one verified photo and its landmark metadata for an existing location."""
    location = get_location_or_404(database, location_id)
    if not name.strip():
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Landmark name must not be blank.")
    storage_key: str | None = None
    content_type: str | None = None
    file_size: int | None = None
    if photo is not None:
        contents = await photo.read(5 * 1024 * 1024 + 1)
        _, content_type, extension = validate_image(contents)
        storage_key = save_image(contents, extension)
        file_size = len(contents)
    landmark = Landmark(
        location_id=location.id,
        name=name.strip(),
        description=description.strip(),
        relationship_to_building=relationship_to_building.strip() if relationship_to_building and relationship_to_building.strip() else None,
        storage_key=storage_key,
        content_type=content_type,
        file_size=file_size,
    )
    try:
        database.add(landmark)
        database.commit()
        database.refresh(landmark)
    except Exception:
        database.rollback()
        if storage_key is not None:
            image_path(storage_key).unlink(missing_ok=True)
        raise
    return landmark


@router.get("/landmark-images/{storage_key}")
def get_landmark_image(storage_key: str, database: Session = Depends(get_db)) -> FileResponse:
    """Serve an image only when its generated storage key exists in landmark or checkpoint metadata."""
    content_type = database.scalar(select(Landmark.content_type).where(Landmark.storage_key == storage_key))
    if content_type is None:
        content_type = database.scalar(select(Checkpoint.photo_content_type).where(Checkpoint.photo_path == storage_key))
    if content_type is None:
        content_type = database.scalar(select(Location.building_photo_content_type).where(Location.building_photo_path == storage_key))
    if content_type is None:
        content_type = database.scalar(select(Location.entrance_photo_content_type).where(Location.entrance_photo_path == storage_key))
    path = image_path(storage_key)
    if content_type is None or not path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Landmark image not found.")
    return FileResponse(path, media_type=content_type)
