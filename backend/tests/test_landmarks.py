from io import BytesIO

from fastapi.testclient import TestClient
from PIL import Image

from app.database import configure_database, create_tables
from app.main import app


def image_bytes(image_format: str = "PNG") -> bytes:
    buffer = BytesIO()
    Image.new("RGB", (8, 8), color="blue").save(buffer, format=image_format)
    return buffer.getvalue()


def create_location(client: TestClient, name: str = "Home") -> str:
    response = client.post("/api/locations", json={"name": name, "landmark_description": "Opposite the market", "latitude": 12.9, "longitude": 77.5})
    assert response.status_code == 201
    return response.json()["id"]


def upload_landmark(client: TestClient, location_id: str, photo: bytes | None = None, content_type: str = "image/png"):
    return client.post(
        f"/api/locations/{location_id}/landmarks",
        data={"name": "Ram Medical", "description": "Blue signboard", "relationship_to_building": "Opposite Tower B"},
        files={"photo": ("untrusted-name.jpg", photo or image_bytes(), content_type)},
    )


def test_create_landmark_saves_verified_photo_and_metadata(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("LANDMARK_STORAGE_DIR", str(tmp_path / "photos"))
    configure_database(f"sqlite:///{tmp_path / 'landmarks.db'}")
    create_tables()
    with TestClient(app) as client:
        location_id = create_location(client)
        response = upload_landmark(client, location_id)
        listed = client.get(f"/api/locations/{location_id}/landmarks")

    assert response.status_code == 201
    landmark = response.json()
    assert landmark["name"] == "Ram Medical"
    assert landmark["content_type"] == "image/png"
    assert landmark["file_size"] > 0
    assert landmark["storage_key"] != "untrusted-name.jpg"
    assert (tmp_path / "photos" / landmark["storage_key"]).is_file()
    assert listed.status_code == 200
    assert [item["id"] for item in listed.json()] == [landmark["id"]]


def test_rejects_invalid_and_oversized_uploads(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("LANDMARK_STORAGE_DIR", str(tmp_path / "photos"))
    configure_database(f"sqlite:///{tmp_path / 'landmarks.db'}")
    create_tables()
    with TestClient(app) as client:
        location_id = create_location(client)
        invalid = upload_landmark(client, location_id, b"this is not an image", "image/jpeg")
        oversized = upload_landmark(client, location_id, b"x" * (5 * 1024 * 1024 + 1))

    assert invalid.status_code == 422
    assert "valid JPEG" in invalid.json()["detail"]
    assert oversized.status_code == 413
    assert "5 MB" in oversized.json()["detail"]


def test_create_landmark_without_a_photo(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("LANDMARK_STORAGE_DIR", str(tmp_path / "photos"))
    configure_database(f"sqlite:///{tmp_path / 'landmarks.db'}")
    create_tables()
    with TestClient(app) as client:
        location_id = create_location(client)
        response = client.post(
            f"/api/locations/{location_id}/landmarks",
            data={"name": "Community gate", "description": "", "relationship_to_building": "Before the building"},
        )

    assert response.status_code == 201
    assert response.json()["storage_key"] is None
    assert response.json()["file_size"] is None


def test_delivery_code_only_returns_linked_location_landmarks(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("LANDMARK_STORAGE_DIR", str(tmp_path / "photos"))
    configure_database(f"sqlite:///{tmp_path / 'landmarks.db'}")
    create_tables()
    with TestClient(app) as client:
        first_location_id = create_location(client, "First home")
        second_location_id = create_location(client, "Second home")
        first_landmark = upload_landmark(client, first_location_id).json()
        second_landmark = upload_landmark(client, second_location_id).json()
        order = client.post("/api/orders", json={"location_id": first_location_id}).json()
        visible = client.get(f"/api/orders/{order['code']}/landmarks")

    assert visible.status_code == 200
    assert [item["id"] for item in visible.json()] == [first_landmark["id"]]
    assert second_landmark["id"] not in [item["id"] for item in visible.json()]
