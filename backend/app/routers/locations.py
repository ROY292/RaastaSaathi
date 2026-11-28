"""Endpoints for creating and retrieving saved locations."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Location
from app.schemas import LocationCreate, LocationResponse


router = APIRouter(prefix="/api/locations", tags=["locations"])


@router.get("", response_model=list[LocationResponse])
def list_locations(database: Session = Depends(get_db)) -> list[Location]:
    """Return saved locations, newest first, for the resident dashboard."""
    statement = select(Location).order_by(Location.created_at.desc(), Location.id.desc())
    return list(database.scalars(statement))


@router.post("", response_model=LocationResponse, status_code=status.HTTP_201_CREATED)
def create_location(payload: LocationCreate, database: Session = Depends(get_db)) -> Location:
    """Save a resident's location and return its generated UUID."""
    location = Location(**payload.model_dump())
    database.add(location)
    database.commit()
    database.refresh(location)
    return location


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
