"""Safe on-disk storage helpers for landmark photographs."""

from io import BytesIO
import os
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException, status
from PIL import Image, UnidentifiedImageError

MAX_IMAGE_SIZE = 5 * 1024 * 1024
IMAGE_FORMATS = {
    "JPEG": ("image/jpeg", ".jpg"),
    "PNG": ("image/png", ".png"),
    "WEBP": ("image/webp", ".webp"),
}


def storage_directory() -> Path:
    """Return the persistent configured storage directory, creating it if needed."""
    directory = Path(os.getenv("LANDMARK_STORAGE_DIR", "/data/landmark-images"))
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def validate_image(contents: bytes) -> tuple[str, str, str]:
    """Verify the real image bytes and return its safe metadata."""
    if not contents:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Please select a landmark photograph.")
    if len(contents) > MAX_IMAGE_SIZE:
        raise HTTPException(status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail="Landmark photographs must be 5 MB or smaller.")
    try:
        image = Image.open(BytesIO(contents))
        image.verify()
        verified = Image.open(BytesIO(contents))
        image_format = verified.format
    except (UnidentifiedImageError, OSError):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="The uploaded file is not a valid JPEG, PNG, or WebP image.") from None
    if image_format not in IMAGE_FORMATS:
        raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Only JPEG, PNG, and WebP landmark photographs are supported.")
    content_type, extension = IMAGE_FORMATS[image_format]
    return image_format, content_type, extension


def save_image(contents: bytes, extension: str) -> str:
    """Write verified image bytes using a generated, non-user-controlled filename."""
    storage_key = f"{uuid4().hex}{extension}"
    (storage_directory() / storage_key).write_bytes(contents)
    return storage_key


def image_path(storage_key: str) -> Path:
    """Resolve a database key safely inside the configured storage directory."""
    if Path(storage_key).name != storage_key:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Landmark image not found.")
    return storage_directory() / storage_key
