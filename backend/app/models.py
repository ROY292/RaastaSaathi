"""SQLAlchemy database models."""

from datetime import datetime
from typing import Literal, get_args
from uuid import uuid4

from sqlalchemy import CheckConstraint, DateTime, Float, ForeignKey, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class Location(Base):
    """A resident-saved destination with local landmark context."""

    __tablename__ = "locations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    landmark_description: Mapped[str] = mapped_column(Text, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    latitude: Mapped[float] = mapped_column(Float, nullable=False)
    longitude: Mapped[float] = mapped_column(Float, nullable=False)
    entrance_latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    entrance_longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    building_photo_path: Mapped[str | None] = mapped_column(String(100), nullable=True)
    building_photo_content_type: Mapped[str | None] = mapped_column(String(30), nullable=True)
    entrance_photo_path: Mapped[str | None] = mapped_column(String(100), nullable=True)
    entrance_photo_content_type: Mapped[str | None] = mapped_column(String(30), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    orders: Mapped[list["DeliveryOrder"]] = relationship(back_populates="location")
    landmarks: Mapped[list["Landmark"]] = relationship(back_populates="location", cascade="all, delete-orphan")
    checkpoints: Mapped[list["Checkpoint"]] = relationship(
        back_populates="building", cascade="all, delete-orphan", order_by="Checkpoint.created_at, Checkpoint.id"
    )

    @property
    def checkpoint_count(self) -> int:
        return len(self.checkpoints)

    @property
    def building_photo_url(self) -> str | None:
        return f"/api/landmark-images/{self.building_photo_path}" if self.building_photo_path else None

    @property
    def entrance_photo_url(self) -> str | None:
        return f"/api/landmark-images/{self.entrance_photo_path}" if self.entrance_photo_path else None


class DeliveryOrder(Base):
    """A shareable demo delivery handoff linked to one resident location."""

    __tablename__ = "delivery_orders"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    code: Mapped[str] = mapped_column(String(12), unique=True, index=True, nullable=False)
    location_id: Mapped[str] = mapped_column(ForeignKey("locations.id"), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="created")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())
    location: Mapped[Location] = relationship(back_populates="orders")

    @property
    def checkpoints(self) -> list["Checkpoint"]:
        """The delivery's destination hints, exposed so one response carries building, entrance and checkpoints."""
        return self.location.checkpoints


class Landmark(Base):
    """Resident-provided visual landmark context for a saved location."""

    __tablename__ = "landmarks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    location_id: Mapped[str] = mapped_column(ForeignKey("locations.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    relationship_to_building: Mapped[str | None] = mapped_column(String(250), nullable=True)
    storage_key: Mapped[str | None] = mapped_column(String(100), unique=True, nullable=True)
    content_type: Mapped[str | None] = mapped_column(String(30), nullable=True)
    file_size: Mapped[int | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())
    location: Mapped[Location] = relationship(back_populates="landmarks")

CheckpointRelationship = Literal[
    "near_building", "near_entrance", "before_entrance", "after_entrance", "opposite_building", "other"
]
CHECKPOINT_RELATIONSHIPS: tuple[str, ...] = get_args(CheckpointRelationship)


class Checkpoint(Base):
    """An optional, resident-provided guidance hint near a building.

    Checkpoints are not stops and have no order: the delivery partner may pass any of them, in any order.
    """

    __tablename__ = "checkpoints"
    __table_args__ = (
        CheckConstraint("latitude BETWEEN -90 AND 90", name="ck_checkpoints_latitude"),
        CheckConstraint("longitude BETWEEN -180 AND 180", name="ck_checkpoints_longitude"),
        CheckConstraint(
            "relationship IN (" + ", ".join(f"'{value}'" for value in CHECKPOINT_RELATIONSHIPS) + ")",
            name="ck_checkpoints_relationship",
        ),
        CheckConstraint("length(trim(name)) > 0", name="ck_checkpoints_name_not_blank"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    building_id: Mapped[str] = mapped_column(ForeignKey("locations.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    latitude: Mapped[float] = mapped_column(Float, nullable=False)
    longitude: Mapped[float] = mapped_column(Float, nullable=False)
    relationship_type: Mapped[str] = mapped_column("relationship", String(30), nullable=False, default="other")
    relationship_note: Mapped[str | None] = mapped_column(String(250), nullable=True)
    # Generated storage key of an uploaded image inside LANDMARK_STORAGE_DIR; never a user-supplied path.
    photo_path: Mapped[str | None] = mapped_column(String(100), unique=True, nullable=True)
    photo_content_type: Mapped[str | None] = mapped_column(String(30), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())
    building: Mapped[Location] = relationship(back_populates="checkpoints")