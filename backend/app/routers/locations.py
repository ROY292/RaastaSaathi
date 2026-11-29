"""Endpoints for creating and retrieving saved locations."""

from uuid import UUID
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.checkpoint_service import discard_unreferenced_photo
from app.landmark_storage import delete_image, save_upload
from app.models import DeliveryOrder, Location
from app.schemas import DeliveryOrderResponse, LocationCoordinatesUpdate, LocationCreate, LocationResponse


router = APIRouter(prefix="/api/locations", tags=["locations"])


@router.get("", response_model=list[LocationResponse])
def list_locations(database: Session = Depends(get_db)) -> list[Location]:
    """Return saved locations, newest first, for the resident dashboard."""
    statement = select(Location).options(selectinload(Location.checkpoints)).order_by(Location.created_at.desc(), Location.id.desc())
    return list(database.scalars(statement))


@router.post("", response_model=LocationResponse, status_code=status.HTTP_201_CREATED)
def create_location(payload: LocationCreate, database: Session = Depends(get_db)) -> Location:
    """Save a resident's location and return its generated UUID."""
    values = payload.model_dump(exclude={"id"})
    location = Location(**values)
    if payload.id is not None:
        location.id = str(payload.id)
    database.add(location)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        existing = database.get(Location, str(payload.id)) if payload.id else None
        if existing is None:
            raise
        if any(getattr(existing, field) != value for field, value in values.items()):
            raise HTTPException(status_code=409, detail="Location ID already exists with different details.")
        return existing
    database.refresh(location)
    return location


@router.get("/{location_id}/orders", response_model=list[DeliveryOrderResponse])
def list_location_orders(location_id: UUID, database: Session = Depends(get_db)) -> list[DeliveryOrder]:
    """Return existing delivery codes associated with a saved location."""
    location = get_location(location_id, database)
    statement = select(DeliveryOrder).where(DeliveryOrder.location_id == location.id).order_by(DeliveryOrder.created_at.desc(), DeliveryOrder.id.desc())
    return list(database.scalars(statement))


@router.get("/{location_id}", response_model=LocationResponse)
def get_location(location_id: UUID, database: Session = Depends(get_db)) -> Location:
    """Retrieve a saved location or return a clear 404 response."""
    location = database.get(Location, str(location_id))
    if location is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Location not found.",
        )
    return location


@router.patch("/{location_id}/coordinates", response_model=LocationResponse)
def update_coordinates(
    location_id: UUID, payload: LocationCoordinatesUpdate, database: Session = Depends(get_db)
) -> Location:
    """Update map positions without changing other location or delivery data."""
    location = get_location(location_id, database)
    for field, value in payload.model_dump().items():
        setattr(location, field, value)
    database.commit()
    database.refresh(location)
    return location


@router.patch("/{location_id}/photos/{photo_kind}", response_model=LocationResponse)
def replace_location_photo(
    location_id: UUID, photo_kind: Literal["building", "entrance"], photo: UploadFile = File(...),
    database: Session = Depends(get_db),
) -> Location:
    """Replace one optional location photo using the shared image storage."""
    location = get_location(location_id, database)
    path_field = f"{photo_kind}_photo_path"
    content_type_field = f"{photo_kind}_photo_content_type"
    old_photo = getattr(location, path_field)
    stored = save_upload(photo.file)
    setattr(location, path_field, stored.storage_key)
    setattr(location, content_type_field, stored.content_type)
    try:
        database.commit()
    except SQLAlchemyError:
        database.rollback()
        delete_image(stored.storage_key)
        raise
    database.refresh(location)
    discard_unreferenced_photo(database, old_photo)
    return location
