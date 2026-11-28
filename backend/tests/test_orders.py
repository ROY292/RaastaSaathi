from fastapi.testclient import TestClient

from app.database import configure_database, create_tables
from app.main import app


def create_location(client: TestClient) -> str:
    return client.post("/api/locations", json={"name": "Home", "landmark_description": "Blue gate", "latitude": 12.9, "longitude": 77.5}).json()["id"]


def test_order_handoff_and_status_transitions(tmp_path) -> None:
    configure_database(f"sqlite:///{tmp_path / 'orders.db'}")
    create_tables()
    with TestClient(app) as client:
        location_id = create_location(client)
        created = client.post("/api/orders", json={"location_id": location_id})
        assert created.status_code == 201
        order = created.json()
        assert order["location"]["id"] == location_id
        assert len(order["code"]) == 8
        second_order = client.post("/api/orders", json={"location_id": location_id})
        assert second_order.status_code == 201
        assert second_order.json()["code"] != order["code"]
        fetched = client.get(f"/api/orders/{order['code']}")
        assert fetched.status_code == 200
        assert client.patch(f"/api/orders/{order['code']}/status", json={"status": "in_progress"}).status_code == 409
        assert client.patch(f"/api/orders/{order['code']}/status", json={"status": "accepted"}).json()["status"] == "accepted"
        assert client.patch(f"/api/orders/{order['code']}/status", json={"status": "in_progress"}).json()["status"] == "in_progress"
        assert client.patch(f"/api/orders/{order['code']}/status", json={"status": "completed"}).json()["status"] == "completed"


def test_order_rejects_unknown_location_and_code(tmp_path) -> None:
    configure_database(f"sqlite:///{tmp_path / 'orders.db'}")
    create_tables()
    with TestClient(app) as client:
        assert client.post("/api/orders", json={"location_id": "6f9cd0de-4ddf-49ba-882f-7c6afdd9860c"}).status_code == 404
        assert client.get("/api/orders/UNKNOWN1").status_code == 404
