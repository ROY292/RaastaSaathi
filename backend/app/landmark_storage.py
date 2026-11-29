"""Safe on-disk storage helpers for landmark photographs."""

from io import BytesIO
import logging
import os
from pathlib import Path
from typing import BinaryIO, NamedTuple
from uuid import uuid4

from fastapi import HTTPException, status
from PIL import Image, UnidentifiedImageError

logger = logging.getLogger(__name__)

MAX_IMAGE_SIZE = 5 * 1024 * 1024
UPLOAD_CHUNK_SIZE = 64 * 1024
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


class StoredImage(NamedTuple):
    storage_key: str
    content_type: str
    file_size: int


def save_upload(upload: BinaryIO) -> StoredImage:
    """Stream an upload to disk in chunks, verify it is a real JPEG/PNG/WebP, and store it under a generated name.

    Nothing is left on disk when the upload is rejected.
    """
    directory = storage_directory()
    temp_path = directory / f".upload-{uuid4().hex}.tmp"
    try:
        size = 0
        with temp_path.open("wb") as destination:
            while chunk := upload.read(UPLOAD_CHUNK_SIZE):
                size += len(chunk)
                if size > MAX_IMAGE_SIZE:
                    raise HTTPException(status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail="Landmark photographs must be 5 MB or smaller.")
                destination.write(chunk)
        if size == 0:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Please select a landmark photograph.")
        try:
            with Image.open(temp_path) as image:
                image.verify()
            with Image.open(temp_path) as verified:
                image_format = verified.format
        except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="The uploaded file is not a valid JPEG, PNG, or WebP image.") from None
        if image_format not in IMAGE_FORMATS:
            raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Only JPEG, PNG, and WebP landmark photographs are supported.")
        content_type, extension = IMAGE_FORMATS[image_format]
        storage_key = f"{uuid4().hex}{extension}"
        temp_path.replace(directory / storage_key)
        return StoredImage(storage_key, content_type, size)
    finally:
        temp_path.unlink(missing_ok=True)


def delete_image(storage_key: str) -> None:
    """Remove a stored image. Callers must first confirm no database row still references it."""
    try:
        image_path(storage_key).unlink(missing_ok=True)
    except OSError:
        logger.warning("Could not delete image file %s", storage_key, exc_info=True)
