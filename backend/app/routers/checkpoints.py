"""Endpoints for optional checkpoint hints attached to a building."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, File, Request, Response, UploadFile, status
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ValidationError
from sqlalchemy.orm import Session

from app import checkpoint_service
from app.database import get_db
from app.models import Checkpoint
from app.schemas import CheckpointCreateForm, CheckpointResponse, CheckpointUpdateForm

router = APIRouter(prefix="/api", tags=["checkpoints"])


def _validated[ModelT: BaseModel](model: type[ModelT], values: dict[str, str]) -> ModelT:
    """Validate submitted form values, reporting problems as a normal 422 response."""
    try:
        return model(**values)
    except ValidationError as error:
        raise RequestValidationError(error.errors(include_url=False, include_context=False, include_input=False)) from error


async def _submitted_fields(request: Request) -> dict[str, str]:
    """The text fields of the submitted form, exactly as sent.

    FastAPI treats an empty form value as "not sent", which would make it impossible to clear a description.
    Reading the form directly keeps "sent but empty" apart from "not sent". Unknown fields (such as a
    `building_id` on update) are passed on so the schemas can reject them instead of silently ignoring them.
    """
    form = await request.form()
    return {key: value for key, value in form.items() if key != "photo" and isinstance(value, str)}


async def _create_form(request: Request) -> CheckpointCreateForm:
    """Form fields: name, latitude, longitude, relationship, description, relationship_note."""
    return _validated(CheckpointCreateForm, await _submitted_fields(request))


async def _update_form(request: Request) -> CheckpointUpdateForm:
    """Any of the create fields, plus remove_photo. Only the fields that are sent change; a blank text field clears it."""
    return _validated(CheckpointUpdateForm, await _submitted_fields(request))


def _photo_stream(photo: UploadFile | None):
    """The file object of a real upload, or None when the form carried no file (an empty file input)."""
    if photo is None or not (photo.filename or photo.size):
        return None
    return photo.file


@router.post("/buildings/{building_id}/checkpoints", response_model=CheckpointResponse, status_code=status.HTTP_201_CREATED)
def create_checkpoint(
    building_id: UUID,
    data: Annotated[CheckpointCreateForm, Depends(_create_form)],
    photo: UploadFile | None = File(default=None),
    database: Session = Depends(get_db),
) -> Checkpoint:
    """Add an optional guidance hint (with an optional JPEG/PNG/WebP photo) to a building."""
    building = checkpoint_service.get_building_or_404(database, building_id)
    return checkpoint_service.create_checkpoint(database, building, data, _photo_stream(photo))


@router.get("/buildings/{building_id}/checkpoints", response_model=list[CheckpointResponse])
def list_checkpoints(building_id: UUID, database: Session = Depends(get_db)) -> list[Checkpoint]:
    """List a building's checkpoints. They have no required order."""
    return checkpoint_service.get_building_or_404(database, building_id).checkpoints


@router.get("/checkpoints/{checkpoint_id}", response_model=CheckpointResponse)
def get_checkpoint(checkpoint_id: UUID, database: Session = Depends(get_db)) -> Checkpoint:
    return checkpoint_service.get_checkpoint_or_404(database, checkpoint_id)


@router.patch("/checkpoints/{checkpoint_id}", response_model=CheckpointResponse)
def update_checkpoint(
    checkpoint_id: UUID,
    data: Annotated[CheckpointUpdateForm, Depends(_update_form)],
    photo: UploadFile | None = File(default=None),
    database: Session = Depends(get_db),
) -> Checkpoint:
    """Change only the fields that are sent. Send `photo` to replace the photo or `remove_photo=true` to drop it."""
    checkpoint = checkpoint_service.get_checkpoint_or_404(database, checkpoint_id)
    return checkpoint_service.update_checkpoint(database, checkpoint, data, _photo_stream(photo))


@router.delete("/checkpoints/{checkpoint_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_checkpoint(checkpoint_id: UUID, database: Session = Depends(get_db)) -> Response:
    checkpoint = checkpoint_service.get_checkpoint_or_404(database, checkpoint_id)
    checkpoint_service.delete_checkpoint(database, checkpoint)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
