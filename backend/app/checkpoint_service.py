"""Checkpoint business rules: lookups, create/update/delete, and safe photograph handling."""

import logging
from typing import BinaryIO
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.landmark_storage import StoredImage, delete_image, image_path, save_upload
from app.models import Checkpoint, Landmark, Location
from app.schemas import CheckpointCreateForm, CheckpointUpdateForm

logger = logging.getLogger(__name__)

# The API calls it "relationship"; the Python attribute avoids clashing with SQLAlchemy's relationship().
_ATTRIBUTE_FOR_FIELD = {"relationship": "relationship_type"}
_PLAIN_FIELDS = ("name", "description", "latitude", "longitude", "relationship", "relationship_note")


def get_building_or_404(database: Session, building_id: UUID) -> Location:
    building = database.get(Location, str(building_id))
    if building is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Building not found.")
    return building


def get_checkpoint_or_404(database: Session, checkpoint_id: UUID) -> Checkpoint:
    checkpoint = database.get(Checkpoint, str(checkpoint_id))
    if checkpoint is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Checkpoint not found.")
    return checkpoint


def _photo_is_referenced(database: Session, storage_key: str) -> bool:
    """True when any location, checkpoint or landmark still points at this stored image."""
    in_checkpoints = database.scalar(select(Checkpoint.id).where(Checkpoint.photo_path == storage_key).limit(1))
    in_landmarks = database.scalar(select(Landmark.id).where(Landmark.storage_key == storage_key).limit(1))
    in_locations = database.scalar(select(Location.id).where(
        (Location.building_photo_path == storage_key) | (Location.entrance_photo_path == storage_key)
    ).limit(1))
    return in_checkpoints is not None or in_landmarks is not None or in_locations is not None


def discard_unreferenced_photo(database: Session, storage_key: str | None) -> None:
    if storage_key and not _photo_is_referenced(database, storage_key):
        delete_image(storage_key)


def _commit_or_discard_new_photo(database: Session, stored: StoredImage | None) -> None:
    """Commit; if the database write fails, remove the just-saved file so it is not orphaned."""
    try:
        database.commit()
    except SQLAlchemyError:
        database.rollback()
        if stored is not None:
            delete_image(stored.storage_key)
        raise


def create_checkpoint(database: Session, building: Location, data: CheckpointCreateForm, upload: BinaryIO | None) -> Checkpoint:
    stored = save_upload(upload) if upload is not None else None
    checkpoint = Checkpoint(
        building_id=building.id,
        name=data.name,
        description=data.description,
        latitude=data.latitude,
        longitude=data.longitude,
        relationship_type=data.relationship,
        relationship_note=data.relationship_note,
        photo_path=stored.storage_key if stored else None,
        photo_content_type=stored.content_type if stored else None,
    )
    if data.id is not None:
        checkpoint.id = str(data.id)
    database.add(checkpoint)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        existing = database.get(Checkpoint, str(data.id)) if data.id else None
        try:
            same_photo = existing is not None and ((stored is None and existing.photo_path is None) or (
                stored is not None and existing.photo_path is not None and _same_photo(stored.storage_key, existing.photo_path)
            ))
        finally:
            if stored is not None:
                delete_image(stored.storage_key)
        if existing is None:
            raise
        same_fields = existing.building_id == building.id and all(
            getattr(existing, _ATTRIBUTE_FOR_FIELD.get(field, field)) == getattr(data, field) for field in _PLAIN_FIELDS
        )
        if not same_fields or not same_photo:
            raise HTTPException(status_code=409, detail="Checkpoint ID already exists with different details.")
        return existing
    except SQLAlchemyError:
        database.rollback()
        if stored is not None:
            delete_image(stored.storage_key)
        raise
    database.refresh(checkpoint)
    logger.info("Created checkpoint %s for building %s (photo: %s)", checkpoint.id, building.id, stored is not None)
    return checkpoint


def _same_photo(first: str, second: str) -> bool:
    with image_path(first).open("rb") as left, image_path(second).open("rb") as right:
        while True:
            chunk = left.read(65536)
            if chunk != right.read(65536):
                return False
            if not chunk:
                return True


def update_checkpoint(database: Session, checkpoint: Checkpoint, data: CheckpointUpdateForm, upload: BinaryIO | None) -> Checkpoint:
    if upload is not None and data.remove_photo:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Send either a new photo or remove_photo, not both.")

    sent = data.model_fields_set
    relationship = data.relationship if "relationship" in sent else checkpoint.relationship_type
    if data.relationship_note and relationship != "other":
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="relationship_note can only be used when relationship is 'other'.")

    for field in _PLAIN_FIELDS:
        if field in sent:
            setattr(checkpoint, _ATTRIBUTE_FOR_FIELD.get(field, field), getattr(data, field))
    if relationship != "other":
        checkpoint.relationship_note = None

    old_photo = checkpoint.photo_path
    stored = save_upload(upload) if upload is not None else None
    if stored is not None:
        checkpoint.photo_path = stored.storage_key
        checkpoint.photo_content_type = stored.content_type
    elif data.remove_photo:
        checkpoint.photo_path = None
        checkpoint.photo_content_type = None

    _commit_or_discard_new_photo(database, stored)
    database.refresh(checkpoint)
    if old_photo != checkpoint.photo_path:
        discard_unreferenced_photo(database, old_photo)
    logger.info("Updated checkpoint %s", checkpoint.id)
    return checkpoint


def delete_checkpoint(database: Session, checkpoint: Checkpoint) -> None:
    checkpoint_id, photo = checkpoint.id, checkpoint.photo_path
    database.delete(checkpoint)
    _commit_or_discard_new_photo(database, None)
    discard_unreferenced_photo(database, photo)
    logger.info("Deleted checkpoint %s", checkpoint_id)
