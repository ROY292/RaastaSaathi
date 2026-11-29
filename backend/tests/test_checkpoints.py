"""Tests for optional checkpoint hints: storage, API, photos and delivery-code retrieval."""

from io import BytesIO
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError

from app import database
from app.database import SessionLocal, configure_database, create_tables
from app.main import app
from app.models import Base, Checkpoint, DeliveryOrder, Landmark, Location


@pytest.fixture()
def client(tmp_path, monkeypatch):
    """A client backed by a throwaway database and upload directory."""
    monkeypatch.setenv("LANDMARK_STORAGE_DIR", str(tmp_path / "photos"))
    configure_database(f"sqlite:///{tmp_path / 'checkpoints.db'}")
    create_tables()
    with TestClient(app) as test_client:
        yield test_client


def photo_files(tmp_path) -> list[str]:
    folder = tmp_path / "photos"
    return sorted(path.name for path in folder.iterdir()) if folder.exists() else []


def image_bytes(image_format: str = "PNG") -> bytes:
    buffer = BytesIO()
    Image.new("RGB", (8, 8), color="green").save(buffer, format=image_format)
    return buffer.getvalue()


def create_building(client: TestClient, name: str = "Asha's Home", **extra) -> str:
    response = client.post(
        "/api/locations",
        json={"name": name, "landmark_description": "Blue gate", "latitude": 12.9716, "longitude": 77.5946, **extra},
    )
    assert response.status_code == 201
    return response.json()["id"]


def checkpoint_form(**overrides) -> dict[str, str]:
    values = {"name": "Sharma Medical", "latitude": "12.9720", "longitude": "77.5950", "relationship": "near_entrance"}
    values.update(overrides)
    return {key: str(value) for key, value in values.items() if value is not None}


def create_checkpoint(client: TestClient, building_id: str, photo: bytes | None = None, content_type: str = "image/png", **overrides):
    files = {"photo": ("untrusted-name.php", photo, content_type)} if photo is not None else None
    return client.post(f"/api/buildings/{building_id}/checkpoints", data=checkpoint_form(**overrides), files=files)


def test_location_photos_survive_restart_and_are_shared_with_delivery(client, tmp_path) -> None:
    building = create_building(client)
    checkpoint = create_checkpoint(client, building, photo=image_bytes()).json()
    order = client.post("/api/orders", json={"location_id": building}).json()
    assert order["location"]["building_photo_url"] is None
    assert order["location"]["entrance_photo_url"] is None
    building_image, entrance_image = image_bytes(), image_bytes("JPEG")
    building_photo = client.patch(f"/api/locations/{building}/photos/building", files={"photo": ("building.png", building_image, "image/png")})
    entrance_photo = client.patch(f"/api/locations/{building}/photos/entrance", files={"photo": ("gate.jpg", entrance_image, "image/jpeg")})
    assert building_photo.status_code == entrance_photo.status_code == 200
    building_url = building_photo.json()["building_photo_url"]
    entrance_url = entrance_photo.json()["entrance_photo_url"]
    assert building_url != entrance_url
    configure_database(f"sqlite:///{tmp_path / 'checkpoints.db'}")
    create_tables()
    delivery = client.get(f"/api/orders/{order['code']}").json()
    assert delivery["location"]["building_photo_url"] == building_url
    assert delivery["location"]["entrance_photo_url"] == entrance_url
    assert delivery["checkpoints"][0]["photo_url"] == checkpoint["photo_url"]
    assert client.get(building_url).content == building_image
    assert client.get(entrance_url).content == entrance_image
    assert client.get(checkpoint["photo_url"]).content == image_bytes()
    assert len(photo_files(tmp_path)) == 3


@pytest.mark.parametrize("kind", ["building", "entrance"])
def test_location_photo_replacement_and_invalid_uploads_preserve_existing_photo(client, tmp_path, kind) -> None:
    building = create_building(client)
    url = f"/api/locations/{building}/photos/{kind}"
    field = f"{kind}_photo_url"
    original = client.patch(url, files={"photo": ("original.png", image_bytes(), "image/png")}).json()[field]
    invalid = client.patch(url, files={"photo": ("bad.png", b"not an image", "image/png")})
    unsupported = client.patch(url, files={"photo": ("bad.gif", image_bytes("GIF"), "image/gif")})
    oversized = client.patch(url, files={"photo": ("large.png", b"x" * (5 * 1024 * 1024 + 1), "image/png")})
    assert (invalid.status_code, unsupported.status_code, oversized.status_code) == (422, 415, 413)
    assert client.get(f"/api/locations/{building}").json()[field] == original
    assert client.get(original).status_code == 200
    replacement_bytes = image_bytes("JPEG")
    replacement = client.patch(url, files={"photo": ("new.jpg", replacement_bytes, "image/jpeg")})
    assert replacement.status_code == 200
    replacement_url = replacement.json()[field]
    assert replacement_url != original
    assert client.get(original).status_code == 404
    assert client.get(replacement_url).content == replacement_bytes
    assert len(photo_files(tmp_path)) == 1
    assert client.patch(f"/api/locations/{uuid4()}/photos/building", files={"photo": ("x.png", image_bytes(), "image/png")}).status_code == 404
    assert client.patch(f"/api/locations/{building}/photos/other", files={"photo": ("x.png", image_bytes(), "image/png")}).status_code == 422


def test_location_photo_reference_keeps_shared_checkpoint_image(client) -> None:
    building = create_building(client)
    checkpoint = create_checkpoint(client, building, photo=image_bytes()).json()
    session = SessionLocal()
    location = session.get(Location, building)
    location.building_photo_path = checkpoint["photo_path"]
    location.building_photo_content_type = "image/png"
    session.commit()
    session.close()
    assert client.delete(f"/api/checkpoints/{checkpoint['id']}").status_code == 204
    assert client.get(checkpoint["photo_url"]).content == image_bytes()


# ---------------------------------------------------------------- create / read

def test_create_checkpoint_returns_saved_details(client) -> None:
    building_id = create_building(client)

    response = create_checkpoint(client, building_id, description="  Green shutter shop  ")

    assert response.status_code == 201
    body = response.json()
    assert body["building_id"] == building_id
    assert body["name"] == "Sharma Medical"
    assert body["description"] == "Green shutter shop"
    assert body["latitude"] == 12.972
    assert body["longitude"] == 77.595
    assert body["relationship"] == "near_entrance"
    assert body["relationship_note"] is None
    assert body["photo_path"] is None and body["photo_url"] is None
    assert body["id"] and body["created_at"] and body["updated_at"]


def test_a_building_can_have_zero_or_many_checkpoints_and_they_have_no_required_order(client) -> None:
    building_id = create_building(client)
    assert client.get(f"/api/buildings/{building_id}/checkpoints").json() == []

    ids = {create_checkpoint(client, building_id, name=f"Hint {number}").json()["id"] for number in range(3)}
    listed = client.get(f"/api/buildings/{building_id}/checkpoints")

    assert listed.status_code == 200
    assert {item["id"] for item in listed.json()} == ids
    assert not {"sequence", "order", "suggested_order"} & set(listed.json()[0])


def test_checkpoint_creation_retry_preserves_photo_and_rejects_conflicts(client, tmp_path) -> None:
    building = create_building(client)
    other = create_building(client, "Other")
    checkpoint_id = str(uuid4())
    image = image_bytes()
    first = create_checkpoint(client, building, photo=image, id=checkpoint_id)
    retry = create_checkpoint(client, building, photo=image, id=checkpoint_id)
    assert first.status_code == retry.status_code == 201
    assert first.json()["id"] == retry.json()["id"] == checkpoint_id
    assert first.json()["photo_path"] == retry.json()["photo_path"]
    assert len(photo_files(tmp_path)) == 1
    assert create_checkpoint(client, building, photo=image, id=checkpoint_id, name="Different").status_code == 409
    assert create_checkpoint(client, other, photo=image, id=checkpoint_id).status_code == 409
    assert create_checkpoint(client, building, photo=image_bytes("JPEG"), id=checkpoint_id).status_code == 409
    assert len(photo_files(tmp_path)) == 1
    locations = client.get("/api/locations").json()
    assert next(item for item in locations if item["id"] == building)["checkpoint_count"] == 1
    assert next(item for item in locations if item["id"] == other)["checkpoint_count"] == 0


def test_get_checkpoint_by_id(client) -> None:
    building_id = create_building(client)
    created = create_checkpoint(client, building_id, relationship="other", relationship_note="Behind the temple wall").json()

    fetched = client.get(f"/api/checkpoints/{created['id']}")

    assert fetched.status_code == 200
    assert fetched.json() == created
    assert fetched.json()["relationship_note"] == "Behind the temple wall"


def test_checkpoints_do_not_leak_between_buildings(client) -> None:
    first, second = create_building(client, "First"), create_building(client, "Second")
    first_checkpoint = create_checkpoint(client, first, name="Only first").json()
    second_checkpoint = create_checkpoint(client, second, name="Only second").json()

    assert [item["id"] for item in client.get(f"/api/buildings/{first}/checkpoints").json()] == [first_checkpoint["id"]]
    assert [item["id"] for item in client.get(f"/api/buildings/{second}/checkpoints").json()] == [second_checkpoint["id"]]


# ---------------------------------------------------------------- update

def test_patch_changes_only_the_fields_that_are_sent(client) -> None:
    building_id = create_building(client)
    created = create_checkpoint(client, building_id, description="Original").json()

    renamed = client.patch(f"/api/checkpoints/{created['id']}", data={"name": "Sharma Chemist"})
    moved = client.patch(f"/api/checkpoints/{created['id']}", data={"latitude": "12.98"})
    relationship = client.patch(f"/api/checkpoints/{created['id']}", data={"relationship": "opposite_building"})
    cleared = client.patch(f"/api/checkpoints/{created['id']}", data={"description": ""})

    assert renamed.status_code == moved.status_code == relationship.status_code == cleared.status_code == 200
    final = cleared.json()
    assert final["name"] == "Sharma Chemist"
    assert final["latitude"] == 12.98
    assert final["longitude"] == created["longitude"]
    assert final["relationship"] == "opposite_building"
    assert final["description"] is None
    assert final["building_id"] == building_id
    assert final["created_at"] == created["created_at"]


def test_relationship_note_is_only_kept_for_other(client) -> None:
    building_id = create_building(client)
    created = create_checkpoint(client, building_id, relationship="other", relationship_note="Near the banyan tree").json()

    rejected = client.patch(f"/api/checkpoints/{created['id']}", data={"relationship": "near_building", "relationship_note": "x"})
    switched = client.patch(f"/api/checkpoints/{created['id']}", data={"relationship": "near_building"})

    assert rejected.status_code == 422
    assert switched.status_code == 200
    assert switched.json()["relationship_note"] is None


def test_update_cannot_move_a_checkpoint_to_another_building(client) -> None:
    first, second = create_building(client, "First"), create_building(client, "Second")
    created = create_checkpoint(client, first).json()

    response = client.patch(f"/api/checkpoints/{created['id']}", data={"building_id": second})

    assert response.status_code == 422
    assert client.get(f"/api/checkpoints/{created['id']}").json()["building_id"] == first
    assert client.get(f"/api/buildings/{second}/checkpoints").json() == []


@pytest.mark.parametrize("form", [{"name": "   "}, {"name": ""}, {"latitude": "91"}, {"longitude": "-181"}, {"relationship": "behind_the_moon"}, {"latitude": "nan"}])
def test_update_rejects_invalid_values(client, form) -> None:
    created = create_checkpoint(client, create_building(client)).json()

    response = client.patch(f"/api/checkpoints/{created['id']}", data=form)

    assert response.status_code == 422
    assert client.get(f"/api/checkpoints/{created['id']}").json() == created


# ---------------------------------------------------------------- delete

def test_delete_checkpoint(client) -> None:
    building_id = create_building(client)
    keep = create_checkpoint(client, building_id, name="Keep").json()
    remove = create_checkpoint(client, building_id, name="Remove").json()

    response = client.delete(f"/api/checkpoints/{remove['id']}")

    assert response.status_code == 204
    assert client.get(f"/api/checkpoints/{remove['id']}").status_code == 404
    assert [item["id"] for item in client.get(f"/api/buildings/{building_id}/checkpoints").json()] == [keep["id"]]
    assert client.delete(f"/api/checkpoints/{remove['id']}").status_code == 404


# ---------------------------------------------------------------- validation

@pytest.mark.parametrize(
    "overrides",
    [
        {"latitude": "90.0001"}, {"latitude": "-91"}, {"longitude": "180.5"}, {"longitude": "-200"},
        {"latitude": "abc"}, {"latitude": "nan"}, {"longitude": "inf"},
        {"name": ""}, {"name": "    "}, {"name": "x" * 121},
        {"relationship": "inside_the_flat"}, {"description": "d" * 1001},
        {"relationship": "near_building", "relationship_note": "not allowed"},
        {"unknown_field": "x"},
    ],
)
def test_create_rejects_invalid_input_and_saves_nothing(client, overrides) -> None:
    building_id = create_building(client)

    response = create_checkpoint(client, building_id, **overrides)

    assert response.status_code == 422
    assert client.get(f"/api/buildings/{building_id}/checkpoints").json() == []


def test_create_ignores_nothing_it_does_not_understand_including_a_building_id_in_the_form(client) -> None:
    first, second = create_building(client, "First"), create_building(client, "Second")

    response = client.post(f"/api/buildings/{first}/checkpoints", data={**checkpoint_form(), "building_id": second})

    assert response.status_code == 422
    assert client.get(f"/api/buildings/{first}/checkpoints").json() == []
    assert client.get(f"/api/buildings/{second}/checkpoints").json() == []


def test_missing_required_fields_are_rejected(client) -> None:
    building_id = create_building(client)

    assert client.post(f"/api/buildings/{building_id}/checkpoints", data={"name": "No coordinates"}).status_code == 422
    assert client.post(f"/api/buildings/{building_id}/checkpoints", data={"latitude": "1", "longitude": "1"}).status_code == 422


def test_unknown_building_or_checkpoint_returns_404(client) -> None:
    missing = "6f9cd0de-4ddf-49ba-882f-7c6afdd9860c"

    assert create_checkpoint(client, missing).status_code == 404
    assert client.get(f"/api/buildings/{missing}/checkpoints").status_code == 404
    assert client.get(f"/api/checkpoints/{missing}").status_code == 404
    assert client.patch(f"/api/checkpoints/{missing}", data={"name": "x"}).status_code == 404
    assert client.delete(f"/api/checkpoints/{missing}").status_code == 404
    assert client.get("/api/checkpoints/not-a-uuid").status_code == 422


def test_database_itself_rejects_bad_rows(client) -> None:
    building_id = create_building(client)
    with SessionLocal() as session:
        session.add(Checkpoint(building_id=building_id, name="x", latitude=120.0, longitude=0.0, relationship_type="other"))
        with pytest.raises(IntegrityError):
            session.commit()
        session.rollback()
        session.add(Checkpoint(building_id=building_id, name="x", latitude=1.0, longitude=0.0, relationship_type="sideways"))
        with pytest.raises(IntegrityError):
            session.commit()


# ---------------------------------------------------------------- photos

def test_create_checkpoint_with_a_verified_photo_stored_under_a_generated_name(client, tmp_path) -> None:
    building_id = create_building(client)

    response = create_checkpoint(client, building_id, photo=image_bytes("PNG"))

    assert response.status_code == 201
    body = response.json()
    assert body["photo_path"] not in {None, "untrusted-name.php"}
    assert body["photo_path"].endswith(".png") and "/" not in body["photo_path"] and "\\" not in body["photo_path"]
    assert photo_files(tmp_path) == [body["photo_path"]]
    assert body["photo_url"] == f"/api/landmark-images/{body['photo_path']}"
    served = client.get(body["photo_url"])
    assert served.status_code == 200
    assert served.headers["content-type"] == "image/png"
    assert served.content == image_bytes("PNG")


@pytest.mark.parametrize(("image_format", "extension", "mime"), [("JPEG", ".jpg", "image/jpeg"), ("WEBP", ".webp", "image/webp")])
def test_jpeg_and_webp_photos_are_accepted(client, image_format, extension, mime) -> None:
    created = create_checkpoint(client, create_building(client), photo=image_bytes(image_format), content_type=mime)

    assert created.status_code == 201
    assert created.json()["photo_path"].endswith(extension)
    assert client.get(created.json()["photo_url"]).headers["content-type"] == mime


def test_invalid_oversized_and_unsupported_photos_are_rejected_without_leaving_files(client, tmp_path) -> None:
    building_id = create_building(client)
    gif = BytesIO()
    Image.new("RGB", (4, 4)).save(gif, format="GIF")

    not_image = create_checkpoint(client, building_id, photo=b"this is not an image", content_type="image/jpeg")
    oversized = create_checkpoint(client, building_id, photo=b"x" * (5 * 1024 * 1024 + 1))
    unsupported = create_checkpoint(client, building_id, photo=gif.getvalue(), content_type="image/gif")

    assert (not_image.status_code, oversized.status_code, unsupported.status_code) == (422, 413, 415)
    assert client.get(f"/api/buildings/{building_id}/checkpoints").json() == []
    assert photo_files(tmp_path) == []


def test_checkpoint_photo_can_be_replaced_and_removed_and_old_files_are_cleaned_up(client, tmp_path) -> None:
    building_id = create_building(client)
    created = create_checkpoint(client, building_id, photo=image_bytes("PNG")).json()
    first_file = created["photo_path"]

    replaced = client.patch(f"/api/checkpoints/{created['id']}", files={"photo": ("a.jpg", image_bytes("JPEG"), "image/jpeg")})
    assert replaced.status_code == 200
    second_file = replaced.json()["photo_path"]
    assert second_file != first_file and second_file.endswith(".jpg")
    assert photo_files(tmp_path) == [second_file]

    both = client.patch(f"/api/checkpoints/{created['id']}", data={"remove_photo": "true"}, files={"photo": ("a.png", image_bytes(), "image/png")})
    assert both.status_code == 422
    assert photo_files(tmp_path) == [second_file]

    removed = client.patch(f"/api/checkpoints/{created['id']}", data={"remove_photo": "true"})
    assert removed.status_code == 200
    assert removed.json()["photo_path"] is None and removed.json()["photo_url"] is None
    assert photo_files(tmp_path) == []


def test_a_rejected_replacement_keeps_the_existing_photo(client, tmp_path) -> None:
    created = create_checkpoint(client, create_building(client), photo=image_bytes()).json()

    response = client.patch(f"/api/checkpoints/{created['id']}", files={"photo": ("x.png", b"garbage", "image/png")})

    assert response.status_code == 422
    assert client.get(f"/api/checkpoints/{created['id']}").json()["photo_path"] == created["photo_path"]
    assert photo_files(tmp_path) == [created["photo_path"]]


def test_deleting_a_checkpoint_removes_its_photo_unless_something_else_uses_it(client, tmp_path) -> None:
    building_id = create_building(client)
    only = create_checkpoint(client, building_id, photo=image_bytes()).json()
    assert client.delete(f"/api/checkpoints/{only['id']}").status_code == 204
    assert photo_files(tmp_path) == []

    shared = create_checkpoint(client, building_id, photo=image_bytes()).json()
    with SessionLocal() as session:
        session.add(Landmark(
            location_id=building_id, name="Reuses file", description="",
            storage_key=shared["photo_path"], content_type="image/png", file_size=1,
        ))
        session.commit()
    assert client.delete(f"/api/checkpoints/{shared['id']}").status_code == 204
    assert photo_files(tmp_path) == [shared["photo_path"]]


# ---------------------------------------------------------------- delivery code

def test_delivery_code_still_returns_building_and_entrance_without_checkpoints(client) -> None:
    building_id = create_building(client, entrance_latitude=12.9718, entrance_longitude=77.5948)
    order = client.post("/api/orders", json={"location_id": building_id}).json()

    fetched = client.get(f"/api/orders/{order['code']}")

    assert fetched.status_code == 200
    body = fetched.json()
    assert body["location"]["id"] == building_id
    assert (body["location"]["latitude"], body["location"]["longitude"]) == (12.9716, 77.5946)
    assert (body["location"]["entrance_latitude"], body["location"]["entrance_longitude"]) == (12.9718, 77.5948)
    assert body["checkpoints"] == []
    assert client.patch(f"/api/orders/{order['code']}/status", json={"status": "accepted"}).json()["checkpoints"] == []


def test_delivery_code_returns_only_that_buildings_checkpoints_with_photo_urls(client) -> None:
    first, second = create_building(client, "First"), create_building(client, "Second")
    with_photo = create_checkpoint(client, first, photo=image_bytes(), name="Photo hint").json()
    plain = create_checkpoint(client, first, name="Plain hint", relationship="other", relationship_note="By the tree").json()
    create_checkpoint(client, second, name="Elsewhere")
    order = client.post("/api/orders", json={"location_id": first}).json()

    body = client.get(f"/api/orders/{order['code']}").json()

    assert {item["id"] for item in body["checkpoints"]} == {with_photo["id"], plain["id"]}
    by_id = {item["id"]: item for item in body["checkpoints"]}
    hint = by_id[with_photo["id"]]
    assert {"id", "name", "description", "latitude", "longitude", "relationship", "photo_url"} <= set(hint)
    assert client.get(hint["photo_url"]).status_code == 200
    assert by_id[plain["id"]]["photo_url"] is None
    assert by_id[plain["id"]]["relationship_note"] == "By the tree"
    # The delivery-code route works with the lowercase code a partner might type, as before.
    assert client.get(f"/api/orders/{order['code'].lower()}").status_code == 200


# ---------------------------------------------------------------- existing features stay intact

def test_existing_landmark_uploads_and_images_still_work_alongside_checkpoints(client, tmp_path) -> None:
    building_id = create_building(client)
    landmark = client.post(
        f"/api/locations/{building_id}/landmarks",
        data={"name": "Ram Medical", "description": "Blue signboard", "relationship_to_building": "Opposite Tower B"},
        files={"photo": ("x.jpg", image_bytes(), "image/png")},
    )
    checkpoint = create_checkpoint(client, building_id, photo=image_bytes("JPEG"), content_type="image/jpeg").json()

    assert landmark.status_code == 201
    landmarks = client.get(f"/api/locations/{building_id}/landmarks").json()
    assert [item["id"] for item in landmarks] == [landmark.json()["id"]]
    assert client.get(f"/api/landmark-images/{landmark.json()['storage_key']}").headers["content-type"] == "image/png"
    assert client.get(checkpoint["photo_url"]).headers["content-type"] == "image/jpeg"
    assert client.get("/api/landmark-images/" + "0" * 32 + ".png").status_code == 404
    assert len(photo_files(tmp_path)) == 2


# ---------------------------------------------------------------- migration / startup

def test_startup_adds_the_table_to_an_existing_database_without_touching_existing_rows(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("LANDMARK_STORAGE_DIR", str(tmp_path / "photos"))
    configure_database(f"sqlite:///{tmp_path / 'old.db'}")
    old_tables = [Base.metadata.tables[name] for name in ("locations", "delivery_orders", "landmarks")]
    Base.metadata.create_all(bind=database.engine, tables=old_tables)
    with SessionLocal() as session:
        location = Location(name="Old home", landmark_description="Blue gate", latitude=1.0, longitude=2.0)
        session.add(location)
        session.flush()
        session.add(DeliveryOrder(code="OLDCODE1", location_id=location.id, status="accepted"))
        session.add(Landmark(location_id=location.id, name="Old landmark", description="kept"))
        session.commit()
        location_id = location.id
    assert "checkpoints" not in inspect(database.engine).get_table_names()

    create_tables()
    create_tables()  # starting again is harmless

    assert "checkpoints" in inspect(database.engine).get_table_names()
    indexed = {column for index in inspect(database.engine).get_indexes("checkpoints") for column in index["column_names"]}
    assert "building_id" in indexed
    with TestClient(app) as client:
        order = client.get("/api/orders/OLDCODE1")
        assert order.status_code == 200
        assert order.json()["location"]["id"] == location_id
        assert order.json()["status"] == "accepted"
        assert order.json()["checkpoints"] == []
        assert [item["name"] for item in client.get(f"/api/locations/{location_id}/landmarks").json()] == ["Old landmark"]
        assert create_checkpoint(client, location_id).status_code == 201
    with database.engine.connect() as connection:
        assert connection.execute(text("SELECT COUNT(*) FROM locations")).scalar_one() == 1
