"""Request and response shapes for the public API."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator, model_validator

from app.models import CheckpointRelationship


class LocationCreate(BaseModel):
    """The information a resident provides when saving a location."""

    id: UUID | None = None
    name: str = Field(min_length=1, max_length=100)
    landmark_description: str = Field(default="", max_length=1_000)
    notes: str | None = Field(default=None, max_length=2_000)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    entrance_latitude: float | None = Field(default=None, ge=-90, le=90)
    entrance_longitude: float | None = Field(default=None, ge=-180, le=180)

    @model_validator(mode="after")
    def require_complete_entrance_coordinates(self) -> "LocationCreate":
        if (self.entrance_latitude is None) != (self.entrance_longitude is None):
            raise ValueError("entrance latitude and longitude must be provided together")
        return self

    @field_validator("name")
    @classmethod
    def require_non_whitespace_text(cls, value: str) -> str:
        """Reject fields that only contain spaces and store clean text."""
        cleaned_value = value.strip()
        if not cleaned_value:
            raise ValueError("must not be blank")
        return cleaned_value

    @field_validator("landmark_description")
    @classmethod
    def clean_description(cls, value: str) -> str:
        return value.strip()

    @field_validator("notes")
    @classmethod
    def clean_optional_notes(cls, value: str | None) -> str | None:
        """Store empty notes as absent instead of as an empty string."""
        if value is None:
            return None
        cleaned_value = value.strip()
        return cleaned_value or None


class LocationResponse(BaseModel):
    """A saved location returned by the API."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    landmark_description: str
    notes: str | None
    latitude: float
    longitude: float
    entrance_latitude: float | None
    entrance_longitude: float | None
    building_photo_url: str | None
    entrance_photo_url: str | None
    created_at: datetime
    checkpoint_count: int


class LocationCoordinatesUpdate(BaseModel):
    """Replace only the building and optional entrance coordinates."""

    model_config = ConfigDict(extra="forbid")
    latitude: float = Field(ge=-90, le=90, allow_inf_nan=False)
    longitude: float = Field(ge=-180, le=180, allow_inf_nan=False)
    entrance_latitude: float | None = Field(ge=-90, le=90, allow_inf_nan=False)
    entrance_longitude: float | None = Field(ge=-180, le=180, allow_inf_nan=False)

    @model_validator(mode="after")
    def require_complete_entrance_coordinates(self) -> "LocationCoordinatesUpdate":
        if (self.entrance_latitude is None) != (self.entrance_longitude is None):
            raise ValueError("entrance latitude and longitude must be provided together")
        return self


OrderStatus = Literal["created", "accepted", "in_progress", "completed"]


class DeliveryOrderCreate(BaseModel):
    location_id: UUID


class DeliveryOrderStatusUpdate(BaseModel):
    status: OrderStatus


class CheckpointResponse(BaseModel):
    """A checkpoint hint as seen by residents and delivery partners."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    building_id: UUID
    name: str
    description: str | None
    latitude: float
    longitude: float
    relationship: CheckpointRelationship = Field(validation_alias="relationship_type")
    relationship_note: str | None
    photo_path: str | None
    created_at: datetime
    updated_at: datetime

    @computed_field  # type: ignore[prop-decorator]
    @property
    def photo_url(self) -> str | None:
        """Relative URL of the photograph, served by the existing image endpoint."""
        return f"/api/landmark-images/{self.photo_path}" if self.photo_path else None


class DeliveryOrderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    status: OrderStatus
    created_at: datetime
    updated_at: datetime
    location: LocationResponse
    checkpoints: list[CheckpointResponse]


class LandmarkResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    location_id: UUID
    name: str
    description: str
    relationship_to_building: str | None
    storage_key: str | None
    content_type: str | None
    file_size: int | None
    created_at: datetime
    updated_at: datetime

def _clean_text(value: str | None) -> str | None:
    """Trim text and store empty text as absent."""
    if value is None:
        return None
    return value.strip() or None


class CheckpointCreateForm(BaseModel):
    """Form fields accepted when creating a checkpoint (the photograph is sent as a separate file part)."""

    model_config = ConfigDict(extra="forbid")

    id: UUID | None = None
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1_000)
    latitude: float = Field(ge=-90, le=90, allow_inf_nan=False)
    longitude: float = Field(ge=-180, le=180, allow_inf_nan=False)
    relationship: CheckpointRelationship = "other"
    relationship_note: str | None = Field(default=None, max_length=250)

    @field_validator("name")
    @classmethod
    def require_name(cls, value: str) -> str:
        cleaned_value = value.strip()
        if not cleaned_value:
            raise ValueError("must not be blank")
        return cleaned_value

    @field_validator("description", "relationship_note")
    @classmethod
    def clean_optional_text(cls, value: str | None) -> str | None:
        return _clean_text(value)

    @model_validator(mode="after")
    def note_only_for_other(self) -> "CheckpointCreateForm":
        if self.relationship_note and self.relationship != "other":
            raise ValueError("relationship_note can only be used when relationship is 'other'")
        return self


class CheckpointUpdateForm(BaseModel):
    """Partial update: only the fields that are sent are changed. building_id can never be changed."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1_000)
    latitude: float | None = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    longitude: float | None = Field(default=None, ge=-180, le=180, allow_inf_nan=False)
    relationship: CheckpointRelationship | None = None
    relationship_note: str | None = Field(default=None, max_length=250)
    remove_photo: bool = False

    @field_validator("name")
    @classmethod
    def require_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned_value = value.strip()
        if not cleaned_value:
            raise ValueError("must not be blank")
        return cleaned_value

    @field_validator("description", "relationship_note")
    @classmethod
    def clean_optional_text(cls, value: str | None) -> str | None:
        return _clean_text(value)

    @model_validator(mode="after")
    def required_fields_cannot_be_cleared(self) -> "CheckpointUpdateForm":
        for field in ("name", "latitude", "longitude", "relationship"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be cleared")
        return self