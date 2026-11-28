"""Request and response shapes for the public API."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class LocationCreate(BaseModel):
    """The information a resident provides when saving a location."""

    name: str = Field(min_length=1, max_length=100)
    landmark_description: str = Field(min_length=1, max_length=1_000)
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

    @field_validator("name", "landmark_description")
    @classmethod
    def require_non_whitespace_text(cls, value: str) -> str:
        """Reject fields that only contain spaces and store clean text."""
        cleaned_value = value.strip()
        if not cleaned_value:
            raise ValueError("must not be blank")
        return cleaned_value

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
    created_at: datetime


OrderStatus = Literal["created", "accepted", "in_progress", "completed"]


class DeliveryOrderCreate(BaseModel):
    location_id: UUID


class DeliveryOrderStatusUpdate(BaseModel):
    status: OrderStatus


class DeliveryOrderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    status: OrderStatus
    created_at: datetime
    updated_at: datetime
    location: LocationResponse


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
