"""Tests for the location management HTTP API."""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.database import SessionLocal, configure_database, create_tables
from app.main import app
from app.models import Location


def test_create_location_returns_generated_id(tmp_path) -> None:
    configure_database(f"sqlite:///{tmp_path / 'locations.db'}")
    create_tables()

    with TestClient(app) as client:
        response = client.post(
            "/api/locations",
            json={
                "name": "Asha's Home",
                "landmark_description": "Opposite Sharma Medical",
                "notes": "Blue gate",
                "latitude": 28.6139,
                "longitude": 77.2090,
            },
        )

    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "Asha's Home"
    assert body["notes"] == "Blue gate"
    assert body["id"]
    assert body["created_at"]


def test_get_location_returns_previously_created_location(tmp_path) -> None:
    configure_database(f"sqlite:///{tmp_path / 'locations.db'}")
    create_tables()

    with TestClient(app) as client:
        created = client.post(
            "/api/locations",
            json={
                "name": "Community Hall",
                "landmark_description": "Next to the water tank",
                "latitude": 19.0760,
                "longitude": 72.8777,
            },
        ).json()
        retrieved = client.get(f"/api/locations/{created['id']}")

    assert retrieved.status_code == 200
    assert retrieved.json()["id"] == created["id"]
    assert retrieved.json()["landmark_description"] == "Next to the water tank"


def test_create_location_rejects_invalid_input(tmp_path) -> None:
    configure_database(f"sqlite:///{tmp_path / 'locations.db'}")
    create_tables()

    with TestClient(app) as client:
        response = client.post(
            "/api/locations",
            json={
                "name": "   ",
                "landmark_description": "Near the market",
                "latitude": 91,
                "longitude": 77.2090,
            },
        )

    assert response.status_code == 422
    assert response.json()["detail"]


def test_get_location_returns_404_for_unknown_id(tmp_path) -> None:
    configure_database(f"sqlite:///{tmp_path / 'locations.db'}")
    create_tables()

    with TestClient(app) as client:
        response = client.get("/api/locations/6f9cd0de-4ddf-49ba-882f-7c6afdd9860c")

    assert response.status_code == 404
    assert response.json()["detail"] == "Location not found."


def test_list_locations_returns_an_empty_list_for_a_new_database(tmp_path) -> None:
    configure_database(f"sqlite:///{tmp_path / 'locations.db'}")
    create_tables()

    with TestClient(app) as client:
        response = client.get("/api/locations")

    assert response.status_code == 200
    assert response.json() == []


def test_list_locations_returns_newest_locations_first(tmp_path) -> None:
    configure_database(f"sqlite:///{tmp_path / 'locations.db'}")
    create_tables()
    now = datetime.now(timezone.utc)
    database = SessionLocal()
    database.add_all(
        [
            Location(
                id="11111111-1111-4111-8111-111111111111",
                name="Older location",
                landmark_description="Near the older landmark",
                latitude=12.9716,
                longitude=77.5946,
                created_at=now - timedelta(days=1),
            ),
            Location(
                id="22222222-2222-4222-8222-222222222222",
                name="Newer location",
                landmark_description="Near the newer landmark",
                latitude=12.9352,
                longitude=77.6245,
                created_at=now,
            ),
        ]
    )
    database.commit()
    database.close()

    with TestClient(app) as client:
        response = client.get("/api/locations")

    assert response.status_code == 200
    assert [location["name"] for location in response.json()] == [
        "Newer location",
        "Older location",
    ]


def test_create_location_validates_entrance_coordinate_pairs_and_ranges(tmp_path) -> None:
    configure_database(f"sqlite:///{tmp_path / 'locations.db'}")
    create_tables()

    with TestClient(app) as client:
        incomplete = client.post(
            "/api/locations",
            json={
                "name": "Building",
                "landmark_description": "Near the market",
                "latitude": 12.9,
                "longitude": 77.5,
                "entrance_latitude": 12.91,
            },
        )
        invalid = client.post(
            "/api/locations",
            json={
                "name": "Building",
                "landmark_description": "Near the market",
                "latitude": 12.9,
                "longitude": 77.5,
                "entrance_latitude": 91,
                "entrance_longitude": 77.5,
            },
        )

    assert incomplete.status_code == 422
    assert invalid.status_code == 422
