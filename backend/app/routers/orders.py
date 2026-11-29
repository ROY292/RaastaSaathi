"""Delivery-order handoff endpoints."""

import secrets
import string

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import DeliveryOrder, Landmark, Location
from app.schemas import DeliveryOrderCreate, DeliveryOrderResponse, DeliveryOrderStatusUpdate, LandmarkResponse

router = APIRouter(prefix="/api/orders", tags=["orders"])
VALID_TRANSITIONS = {"created": {"accepted"}, "accepted": {"in_progress"}, "in_progress": {"completed"}, "completed": set()}


def generate_code() -> str:
    return "".join(secrets.choice(string.ascii_uppercase + string.digits) for _ in range(8))


def find_order(database: Session, code: str) -> DeliveryOrder:
    order = database.scalar(
        select(DeliveryOrder)
        .options(joinedload(DeliveryOrder.location).selectinload(Location.checkpoints))
        .where(DeliveryOrder.code == code.upper())
    )
    if order is None:
        raise HTTPException(status_code=404, detail="Delivery code not found.")
    return order


@router.post("", response_model=DeliveryOrderResponse, status_code=status.HTTP_201_CREATED)
def create_order(payload: DeliveryOrderCreate, database: Session = Depends(get_db)) -> DeliveryOrder:
    location = database.get(Location, str(payload.location_id))
    if location is None:
        raise HTTPException(status_code=404, detail="Location not found.")
    for _ in range(10):
        code = generate_code()
        if database.get(DeliveryOrder, code) is None:
            database.add(DeliveryOrder(code=code, location_id=location.id, status="created"))
            try:
                database.commit()
            except IntegrityError:
                # A concurrent request may have chosen the same random code.
                database.rollback()
                continue
            return find_order(database, code)
    raise HTTPException(status_code=503, detail="Could not generate a delivery code. Please try again.")


@router.get("/{code}", response_model=DeliveryOrderResponse)
def get_order(code: str, database: Session = Depends(get_db)) -> DeliveryOrder:
    return find_order(database, code)


@router.get("/{code}/landmarks", response_model=list[LandmarkResponse])
def get_order_landmarks(code: str, database: Session = Depends(get_db)) -> list[Landmark]:
    """Return only the landmarks linked to the location unlocked by this code."""
    order = find_order(database, code)
    return list(database.scalars(select(Landmark).where(Landmark.location_id == order.location_id).order_by(Landmark.created_at.asc())))


@router.patch("/{code}/status", response_model=DeliveryOrderResponse)
def update_order_status(code: str, payload: DeliveryOrderStatusUpdate, database: Session = Depends(get_db)) -> DeliveryOrder:
    order = find_order(database, code)
    if payload.status not in VALID_TRANSITIONS[order.status]:
        raise HTTPException(status_code=409, detail=f"Cannot change an order from {order.status} to {payload.status}.")
    order.status = payload.status
    database.commit()
    return find_order(database, code)
