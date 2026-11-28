# RaastaSaathi

RaastaSaathi is a voice-first, hyperlocal navigation assistant for India. A resident will be able to save a location using nearby landmarks, then share a link with a delivery partner for voice-guided navigation.

## Current milestone

This repository includes the resident onboarding, GPS/building-location foundation, and a **shared delivery handoff**. A resident can save a location, create a short delivery code for it, and share that code with a delivery partner. The partner can open the same location context and progress the demo order from created to accepted, in progress, and completed.

Residents can also attach photographs of real-world landmarks to a saved location. Landmark metadata lives in SQLite and the verified image file lives in Docker's persistent data volume.

## Technology choices

- **React + TypeScript + Vite** for the browser interface.
- **FastAPI + Python** for the HTTP API.
- **Docker Compose** to start both services consistently with one command.
- **SQLite** for simple persistent local storage, mounted in a Docker named volume.

The current foundation does not need API keys or secrets.

## Run the project

Prerequisite: Docker Desktop must be running.

```bash
docker compose up --build
```

Then open:

- Frontend: http://localhost:5173
- Backend health check: http://localhost:8000/health
- Backend interactive API documentation: http://localhost:8000/docs

Stop the application with `Ctrl+C`. To remove the containers afterwards, run:

```bash
docker compose down
```

## Project layout

```text
backend/             FastAPI service
  app/main.py         Application entry point and health endpoint
frontend/            React browser application
  src/               Frontend source code
docker-compose.yml   Starts both services together
```

## Development notes

The frontend is served on port 5173 to avoid the common local port 3000 conflict. The backend is served on port 8000. Docker Compose waits for the backend health check before it starts the frontend container.

## API

- `POST /api/locations` creates a location.
- `GET /api/locations` lists saved locations, newest first.
- `GET /api/locations/{id}` retrieves a location by UUID.
- `POST /api/orders` creates a delivery code for a saved location (`{ "location_id": "…" }`).
- `GET /api/orders/{code}` retrieves the delivery and its linked location.
- `PATCH /api/orders/{code}/status` advances the status. Valid transitions are `created → accepted → in_progress → completed`.
- `POST /api/locations/{id}/landmarks` uploads one landmark and photograph using `multipart/form-data`.
- `GET /api/locations/{id}/landmarks` lists a location's landmarks for the resident view.
- `GET /api/orders/{code}/landmarks` lists only the landmarks linked to the location unlocked by a valid delivery code.

The database is stored in Docker's `location_data` named volume, so saved locations remain after `docker compose down` and the next `docker compose up`.

Landmark photographs are stored at `/data/landmark-images` in the same persistent Docker volume. The storage directory can be changed with `LANDMARK_STORAGE_DIR`. Uploads are limited to 5 MB and are verified as actual JPEG, PNG, or WebP image bytes; filenames supplied by browsers are never used for storage.

## Voice input

The resident form supports English (India), Hindi (India), and Kannada (India) through the browser's Web Speech API when available. Recognition support and whether it uses an online service depend on the browser and device; it is **not an offline feature**. If microphone access is denied, unavailable, or unsupported, the description field remains available for manual entry.

For a manual voice test, run the application, open http://localhost:5173 in a browser with Web Speech API support (typically Chrome or Edge), select a language, allow microphone access, and use **Record description**. Always review and correct the result before saving.

## Shared delivery handoff

In the **Resident** view, use **Create demo delivery** on a saved location and copy the displayed eight-character code. In the **Delivery partner** view (which can be opened on another device), enter that code to see the resident-provided landmark description, building map point, optional entrance coordinates, and delivery status.

Residents can add nearby landmark drafts while creating a location, including several landmarks at once. A landmark name is required; its description, relationship, and JPEG/PNG/WebP photograph are optional. The location is saved first, then its drafts upload. If one upload fails, the saved location remains intact and the form offers a retry for only the failed landmarks. Existing saved-location landmark management remains available after creation. The delivery partner view loads the landmark collection through the valid delivery code.

The code is intentionally a simple hackathon-demo sharing mechanism: it is not authentication, it expires only when the database is removed, and anyone who knows the code can view its linked location. Do not use it for sensitive address data in a production deployment.

### Testing from two devices on the same network

The normal local setup uses `localhost`, which only works on the same computer. To test from a phone or a second laptop, find the host computer's private network address (for example, `192.168.1.50`) and build with that address configured for the browser API and backend CORS:

```powershell
$env:VITE_API_BASE_URL = "http://192.168.1.50:8000/api"
$env:ALLOWED_ORIGINS = "http://192.168.1.50:5173"
docker compose up --build
```

Open `http://192.168.1.50:5173` on the second device. Ensure both devices use the same trusted network and that the host firewall permits ports 5173 and 8000. These environment values are build configuration; rebuild the frontend after changing them. For an internet-facing deployment, use HTTPS and proper authentication rather than exposing this demo directly.

## GPS and building locations

The resident form uses the browser Geolocation API only after the user requests it. It shows the browser-reported accuracy rather than claiming a fixed accuracy, because results vary with device hardware, signal, buildings, and weather. A current GPS point is only a suggested starting point: residents must confirm the approximate **building** point on the map. Delivery-entrance coordinates are represented separately in the API and database, but entrance selection is intentionally deferred.

On deployed sites, browsers require HTTPS before allowing geolocation; `localhost` is the common development exception. Chrome and Edge generally provide the best local test support, but browser/device permission flows and GPS availability vary. To test locally, run Docker Compose, open http://localhost:5173, select **Find my location**, grant permission, verify the reported accuracy, and optionally select a building point on the OpenStreetMap map.

## Run backend tests

```bash
docker compose run --rm backend python -m pytest
```

## Run frontend tests

```bash
docker compose run --build --rm frontend-tests
```
