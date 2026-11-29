"""Tests for the location management HTTP API."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4
import sqlite3

from fastapi.testclient import TestClient

from app.database import SessionLocal, configure_database, create_tables
from app.main import app
from app.models import Location


def test_existing_sqlite_location_is_migrated_with_optional_photos(tmp_path) -> None:
    path = tmp_path / "legacy.db"
    location_id = str(uuid4())
    with sqlite3.connect(path) as connection:
        connection.execute("""CREATE TABLE locations (
            id VARCHAR(36) PRIMARY KEY, name VARCHAR(100) NOT NULL,
            landmark_description TEXT NOT NULL, notes TEXT, latitude FLOAT NOT NULL,
            longitude FLOAT NOT NULL, created_at DATETIME NOT NULL
        )""")
        connection.execute("INSERT INTO locations VALUES (?, 'Legacy', '', NULL, 12.9, 77.5, '2026-01-01')", (location_id,))
    configure_database(f"sqlite:///{path}")
    create_tables()
    create_tables()
    with TestClient(app) as client:
        location = client.get(f"/api/locations/{location_id}").json()
    assert location["name"] == "Legacy"
    assert location["building_photo_url"] is None
    assert location["entrance_photo_url"] is None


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


def test_update_coordinates_preserves_location_and_delivery(tmp_path) -> None:
    configure_database(f"sqlite:///{tmp_path / 'locations.db'}")
    create_tables()
    with TestClient(app) as client:
        location = client.post("/api/locations", json={
            "name": "Home", "landmark_description": "Near the shop", "notes": "Blue gate",
            "latitude": 12.9, "longitude": 77.5,
        }).json()
        order = client.post("/api/orders", json={"location_id": location["id"]}).json()
        response = client.patch(f"/api/locations/{location['id']}/coordinates", json={
            "latitude": 12.91, "longitude": 77.51, "entrance_latitude": 12.92, "entrance_longitude": 77.52,
        })
        assert response.status_code == 200
        assert response.json()["name"] == "Home"
        assert response.json()["notes"] == "Blue gate"
        retrieved = client.get(f"/api/orders/{order['code']}").json()
        assert retrieved["location"]["latitude"] == 12.91
        assert retrieved["location"]["entrance_longitude"] == 77.52
        cleared = client.patch(f"/api/locations/{location['id']}/coordinates", json={
            "latitude": 12.91, "longitude": 77.51, "entrance_latitude": None, "entrance_longitude": None,
        })
        assert cleared.json()["entrance_latitude"] is None


def test_update_coordinates_rejects_bad_data_and_missing_location(tmp_path) -> None:
    configure_database(f"sqlite:///{tmp_path / 'locations.db'}")
    create_tables()
    with TestClient(app) as client:
        location = client.post("/api/locations", json={
            "name": "Home", "landmark_description": "Near the shop", "latitude": 12.9, "longitude": 77.5,
        }).json()
        url = f"/api/locations/{location['id']}/coordinates"
        data = {"latitude": 12.9, "longitude": 77.5, "entrance_latitude": None, "entrance_longitude": None}
        assert client.patch(url, json={**data, "latitude": 91}).status_code == 422
        assert client.patch(url, json={**data, "entrance_latitude": 12}).status_code == 422
        assert client.patch(url, json={**data, "name": "Changed"}).status_code == 422
        assert client.patch("/api/locations/6f9cd0de-4ddf-49ba-882f-7c6afdd9860c/coordinates", json=data).status_code == 404
        assert client.get(f"/api/locations/{location['id']}").json()["latitude"] == 12.9


def test_location_creation_retry_and_existing_codes(tmp_path) -> None:
    configure_database(f"sqlite:///{tmp_path / 'locations.db'}")
    create_tables()
    location_id = str(uuid4())
    payload = {"id": location_id, "name": "Home", "landmark_description": "", "latitude": 12.9, "longitude": 77.5}
    with TestClient(app) as client:
        first = client.post("/api/locations", json=payload)
        retry = client.post("/api/locations", json=payload)
        conflict = client.post("/api/locations", json={**payload, "name": "Different"})
        order = client.post("/api/orders", json={"location_id": location_id}).json()
        orders = client.get(f"/api/locations/{location_id}/orders")
        assert first.status_code == retry.status_code == 201
        assert first.json()["id"] == retry.json()["id"] == location_id
        assert conflict.status_code == 409
        assert len(client.get("/api/locations").json()) == 1
        assert orders.status_code == 200 and orders.json()[0]["code"] == order["code"]
        assert client.get(f"/api/locations/{uuid4()}/orders").status_code == 404
