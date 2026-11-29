# RaastaSaathi

RaastaSaathi is a voice-first, hyperlocal delivery companion for India. Residents save a building, optional entrance, photographs and optional landmark checkpoints on a map, then share a delivery code. A delivery partner opens the code, starts tracking, views the driving route and can ask the context-aware companion questions.

## Current milestone

This repository includes the resident onboarding, GPS/building-location foundation, and a **shared delivery handoff**. A resident can save a location, create a short delivery code for it, and share that code with a delivery partner. The partner can open the same location context and progress the demo order from created to accepted, in progress, and completed.

Residents can also attach photographs of real-world landmarks to a saved location. Landmark metadata lives in SQLite and the verified image file lives in Docker's persistent data volume.

## Technology choices

- **React + TypeScript + Vite** for the browser interface.
- **FastAPI + Python** for the HTTP API.
- **Docker Compose** to start both services consistently with one command.
- **SQLite** for simple persistent local storage, mounted in a Docker named volume.
- **Capacitor and a native Android foreground service** for the delivery-partner app and background GPS.
- **Leaflet / OpenStreetMap and OSRM** for maps and driving route geometry; Android SpeechRecognizer/TextToSpeech for partner voice on Android, and Web Speech in supported browsers.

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

For frontend development without Docker, start the backend separately, then run `npm ci` and `npm run dev` in `frontend`. `VITE_API_BASE_URL` defaults to `http://localhost:8000/api`; set it before starting Vite or building when the API is elsewhere.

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
- `GET /api/locations/{id}/orders` lists existing delivery codes for a location.
- `PATCH /api/locations/{id}/coordinates` updates the building and optional entrance coordinates without changing other location details. Send all four fields; use `null` for both entrance fields to remove the entrance.
- `PATCH /api/locations/{id}/photos/{building|entrance}` replaces the corresponding optional photo using a multipart `photo` upload. Location and delivery responses include `building_photo_url` and `entrance_photo_url`, or `null` when absent.
- `POST /api/orders` creates a delivery code for a saved location (`{ "location_id": "…" }`).
- `GET /api/orders/{code}` retrieves the delivery and its linked location.
- `PATCH /api/orders/{code}/status` advances the status. Valid transitions are `created → accepted → in_progress → completed`.
- `POST /api/locations/{id}/landmarks` uploads one landmark and photograph using `multipart/form-data`.
- `GET /api/locations/{id}/landmarks` lists a location's landmarks for the resident view.
- `GET /api/orders/{code}/landmarks` lists only the landmarks linked to the location unlocked by a valid delivery code.
- `POST /api/buildings/{building_id}/checkpoints` adds an optional guidance hint (`multipart/form-data`: `name`, `latitude`, `longitude`, optional `relationship`, `description`, `relationship_note`, `photo`). `relationship` is one of `near_building`, `near_entrance`, `before_entrance`, `after_entrance`, `opposite_building`, `other` (default); `relationship_note` is only allowed with `other`. The building is the saved location's id.
- `GET /api/buildings/{building_id}/checkpoints`, `GET /api/checkpoints/{id}`, `PATCH /api/checkpoints/{id}` (only the fields sent change; a blank text field clears it; send `photo` to replace the photo or `remove_photo=true` to drop it; `building_id` can never be changed) and `DELETE /api/checkpoints/{id}`.
- `GET /api/orders/{code}` now also returns the building's `checkpoints`. Checkpoint photos are served by the existing `GET /api/landmark-images/{key}` endpoint (each checkpoint carries a `photo_url`).

Checkpoints are optional hints, not stops: they have no required order and a building may have none. Their table is created automatically at startup, so existing databases are upgraded without touching existing rows.

### Resident map editor

Choose **Add a location**, enter its name and any address or voice description, then open the map. GPS, when available, is a starting point only. Place or drag the building, optionally mark a separate entrance, and select **Add checkpoint** followed by a map tap for each optional landmark. Optionally select separate building and entrance photos; the entrance photo should show the gate or door. Enter checkpoint details, optionally select a photo, and save the draft. Review everything before **Save location**. Choose **Edit map** on a saved location to use the same editor and replace its photos; saved checkpoint moves and edits persist individually, and building/entrance changes are confirmed through review. Dashed markers indicate unsaved changes.

The final save creates the location, uploads selected building/entrance photos, and then uploads its checkpoint drafts. If a request fails, the editor retains the remaining work for retry; earlier successful requests are not rolled back. Location and checkpoint creation accept optional client-generated UUIDs: retrying the same creation with identical details and photo returns the same record; a conflicting reuse returns 409. This protects retries while the editor remains open. Drafts and retry state are not stored across page reloads, so do not close the editor after an interrupted save without checking which items were saved.

The database is stored in Docker's `location_data` named volume, so saved locations remain after `docker compose down` and the next `docker compose up`.

Building, entrance and landmark photographs are stored at `/data/landmark-images` in the same persistent Docker volume. The storage directory can be changed with `LANDMARK_STORAGE_DIR`. Uploads are limited to 5 MB and are verified as actual JPEG, PNG, or WebP image bytes; filenames supplied by browsers are never used for storage. Existing SQLite databases gain nullable location-photo columns at startup. Image URLs are not authenticated in this prototype.

## Voice input

The resident form supports English (India), Hindi (India), and Kannada (India) through the browser's Web Speech API when available. Recognition support and whether it uses an online service depend on the browser and device; it is **not an offline feature**. If microphone access is denied, unavailable, or unsupported, the description field remains available for manual entry.

For a manual voice test, run the application, open http://localhost:5173 in a browser with Web Speech API support (typically Chrome or Edge), select a language, allow microphone access, and use **Record description**. Always review and correct the result before saving.

## Shared delivery handoff

In the **Resident** view, use **Create demo delivery** on a saved location and copy the displayed eight-character code. **Show existing delivery code** retrieves a saved code, including after reload; editing a map does not generate a code. In the **Delivery partner** view (which can be opened on another device), enter that code to see the resident-provided destination, optional entrance and expandable checkpoint descriptions, relationships and photos. The map shows these points and the current GPS fix when available; tap a checkpoint marker or use the map's checkpoint buttons to view details, and use **Recenter on current location** to return to the GPS fix. The landmark guide uses the same optional checkpoints. The existing GPS controls, diagnostics and delivery status actions remain available.

### Nearby landmark guidance

During an in-progress delivery with GPS tracking active, a checkpoint is recognized when the current fix is no more than 15 seconds old, its reported accuracy is at most 30 m, and the calculated straight-line distance plus the reported accuracy is within the default 50 m proximity radius. The radius is a code-level setting in `frontend/src/tracking/landmarkProximity.ts`. These conservative checks reduce false triggers, but GPS accuracy is an estimate, not a guarantee. A checkpoint is a reference, not a stop or proof of a visit, and there is no destination-arrival detection.

Each checkpoint is recognized at most once in the current delivery session, including while voice is muted. The recognized IDs are kept in browser session storage for the current delivery, including across page reloads in the same tab; a different delivery starts a new session. If session storage is unavailable or lost, a warning is shown when possible and recognition may repeat after a reload or process restart. The latest recognition is also shown as text. Use **Mute guidance** or **Unmute guidance**, and **Repeat latest announcement** to replay it manually. Automatic and manual speech share a queue; queued automatic messages are skipped if the GPS evidence is no longer recent and nearby. The existing **Voice language** selector controls English (India) or Hindi (India) templates and the device speech voice. Resident-entered names and descriptions are read as provided, not translated. Voice availability and pronunciation depend on the browser or Android device; failure leaves the text available.

For a browser check, run the application, create a location with a checkpoint at your current position, and create its delivery code. Open the code in the delivery-partner view, tap **Start delivery**, grant location permission when prompted, and choose the voice language. Tracking starts automatically. When the GPS fix meets the accuracy, age and distance rules above, the nearby section displays the checkpoint and attempts speech. If the accuracy exceeds 30 m, it instead explains that guidance is unavailable. To test mute, mute before starting the delivery: the text still appears, and after unmuting you can use **Repeat latest announcement**. Browser location emulation can be used to try other coordinates, but its reported accuracy must also meet the rule. Use the controls only when safely stopped.

The Android foreground service continues collecting GPS in the background, but proximity checks and speech scheduling run in the WebView: they are **not guaranteed while the screen is locked, the app is backgrounded or the process is suspended**. Native speech is stopped when the app is backgrounded. On returning, only a sufficiently recent fix can trigger recognition; buffered old fixes are not proximity evidence.

The partner map requests a driving road route from OSRM when tracking has a valid fix at most 60 seconds old, including fixes with poor or unknown accuracy. The destination is the entrance when present, otherwise the building; checkpoints are never routing waypoints. A route based on accuracy above 30 metres or unknown accuracy is labelled approximate. The first route is fitted automatically unless the user has interacted with the map; use **Show full route** to fit it again. A new request is debounced and made after at least 100 metres of movement from the last request, a newer more accurate fix, or when the GPS fix is more than the greater of 50 metres or twice its reported accuracy from the current route. Requests are at least 15 seconds apart; failures retry after at least 60 seconds. Distance and time are the provider's last calculated estimates, not continuously updated or guaranteed. A failed request leaves the previous route visible and reports the error.

The journey recognition summary shows the live start when its GPS fix is fresh, an unordered list of optional checkpoint references, the building destination and the separate final entrance approach. Selecting a reference reveals its resident description and photograph. Checkpoints are not ordered, required or connected by navigation arrows. The GPS map circle uses the full reported accuracy radius; confidence labels (0–15 m high, above 15–30 m moderate, above 30–50 m low, above 50 m poor) are guidance, not arrival guarantees. Fixes older than 60 seconds are not shown as the current position. This prototype provides a driving route only, not a pedestrian route or final-approach proximity guidance.

### Delivery conversation

The partner screen puts the map and **Talk to RaastaSaathi** near the top. Choose English (India) or Hindi (India), then tap the microphone to start a single turn; tap it again to finish or wait for speech to end. Recognized words and the response appear in the recent conversation. The microphone is off between turns, and new listening waits until speech playback finishes. Nearby announcements wait while a voice turn is active; the answer is played first, and a queued announcement is skipped if its GPS evidence is no longer valid. Muting applies to both answers and landmark guidance.

The response engine uses the loaded delivery data only, without an AI service or API key. It supports questions about the destination, entrance, resident-provided checkpoints, GPS, approximate straight-line distance, route direction and recent movement. It matches actual checkpoint names but cannot infer what the partner sees. It prefers the entrance and falls back to the building. A route estimate is the last provider response from its earlier starting position, not a live remaining distance. Resident-entered text is not translated.

Spatial guidance requires an active fix no more than 15 seconds old with reported accuracy at most 30 metres, and a successful route response no more than two minutes old. It rejects failed, off-route or ambiguous geometry. The assistant uses route-based compass directions, not left/right instructions or an assumption about which way the partner faces. Movement comparisons are estimates, not guarantees. Checkpoints remain optional and are never road-route waypoints.

To try it, start the application, create or open a delivery code, choose **Delivery partner**, and tap **Start delivery**. Allow microphone access if prompted, tap **Tap to speak**, ask “What is my destination?”, and tap again or stop speaking. Wait for the text and voice response, then try “Where is the entrance?” or “What landmark did the resident mention?” Select Hindi and try “मंजिल कहाँ है?” Use **Repeat response** to hear the last answer again or **Stop speaking** to interrupt playback. If recognition is unavailable or permission is denied, open **Type a question instead** and submit a question. Test audio and microphone permissions on the actual device, while safely stopped.

`VITE_ROUTING_BASE_URL` sets the OSRM-compatible server at frontend build time, including Docker builds. Its default, `https://router.project-osrm.org`, is a public demonstration server, not a production service; availability and usage limits are not guaranteed. Use a self-hosted or appropriately contracted provider for real deployments. Each routing request sends the partner's current coordinates and the destination coordinates to that provider; assess privacy and obtain appropriate consent before deployment. GPS and the destination map remain usable if routing is unavailable.

Previously saved non-map landmark photographs remain visible on their location cards and to delivery partners. New optional geographical hints are managed through the map editor.

The code is intentionally a simple hackathon-demo sharing mechanism: it is not authentication, it expires only when the database is removed, and anyone who knows the code can view its linked location. Location IDs can also be used to list codes because the prototype has no authentication. Do not use it for sensitive address data in a production deployment.

### Testing from two devices on the same network

The normal local setup uses `localhost`, which only works on the same computer. To test from a phone or a second laptop, find the host computer's private network address (for example, `192.168.1.50`) and build with that address configured for the browser API and backend CORS:

```powershell
$env:VITE_API_BASE_URL = "http://192.168.1.50:8000/api"
$env:ALLOWED_ORIGINS = "http://192.168.1.50:5173"
docker compose up --build
```

Open `http://192.168.1.50:5173` on the second device. Ensure both devices use the same trusted network and that the host firewall permits ports 5173 and 8000. These environment values are build configuration; rebuild the frontend after changing them. For an internet-facing deployment, use HTTPS and proper authentication rather than exposing this demo directly.

Both values are required for a two-device test: `VITE_API_BASE_URL` is embedded into the frontend build, while `ALLOWED_ORIGINS` permits that frontend address to read the backend response in a browser. If the backend log shows HTTP 200 but the browser says it cannot reach the service, check that `ALLOWED_ORIGINS` exactly matches the frontend URL, including `http` and port. See `.env.example` for same-computer defaults.

## GPS and building locations

The resident form requests a browser GPS position automatically only when permission is already granted, or when the resident selects **Find my location**. It shows the browser-reported accuracy rather than claiming a fixed accuracy, because results vary with device hardware, signal, buildings, and weather. A current GPS point is only a suggested starting point: residents must confirm the approximate **building** point on the map. The entrance is separate and optional.

On deployed sites, browsers require HTTPS before allowing geolocation; `localhost` is the common development exception. Chrome and Edge generally provide the best local test support, but browser/device permission flows and GPS availability vary. To test locally, run Docker Compose, open http://localhost:5173, select **Find my location**, grant permission, verify the reported accuracy, and optionally select a building point on the OpenStreetMap map.

## Run backend tests

```bash
docker compose run --rm backend python -m pytest
```

## Run frontend tests

```bash
docker compose run --build --rm frontend-tests
```

## Android delivery-partner app (Milestone 1: background GPS)

The delivery-partner screen is also packaged as an Android app with [Capacitor](https://capacitorjs.com/). The app is the same React code in a WebView, plus a **native Android foreground location service** that collects GPS while the screen is locked. The website is unchanged.

### How tracking works

- `frontend/android/app/src/main/java/com/raastasaathi/partner/tracking/` holds the native code:
  - `LocationTrackingService` is a foreground service (`foregroundServiceType="location"`) with a persistent notification. It requests GPS fixes every ~3 s from Google's fused location provider. JavaScript timers are **not** used to collect GPS.
  - `TrackingJournal` is a file-backed, numbered (`seq`) record of every fix and service event. It keeps writing while the WebView is suspended, survives process restarts, and keeps records until the app acknowledges them.
  - `LocationTrackerPlugin` is the Capacitor bridge (permissions, start/stop, status, reading and acknowledging buffered records, opening settings pages).
- `frontend/src/tracking/` is the React side. `useBackgroundTracker` reads the journal (live events plus a catch-up read whenever the app returns to the foreground), applies records **in sequence order**, ignores duplicates, and logs gaps. `webTracker.ts` is a foreground-only browser fallback so the website still works.
- After looking up a code, tap **Start delivery**. A created order is accepted and then started using the existing status updates; a failed step can be retried. Once activated, the existing tracker starts automatically on Android and in browsers after location permission is granted. If permission or startup fails, the destination remains visible and **Retry tracking** is available. The GPS test remains a separate manual diagnostic. Tracking stops on **Complete delivery**, **Stop tracking**, or the notification's **Stop tracking** action.
- Fixes stay on the phone in this milestone; nothing is uploaded.

### Build prerequisites (Windows)

| Tool | Version used | Notes |
|---|---|---|
| Node.js | 22 or newer (26 LTS tested) | `winget install OpenJS.NodeJS.LTS` |
| JDK | 21 | `winget install EclipseAdoptium.Temurin.21.JDK` |
| Android SDK | platform `android-36`, build-tools `36.0.0` and `35.0.0`, platform-tools | Install Android Studio, or the command-line tools |

Set `JAVA_HOME` to the JDK folder and `ANDROID_HOME` (or `android/local.properties` with `sdk.dir=...`) to the SDK folder. Gradle 8.14 downloads itself on first build.

### Build the debug APK

1. Find your computer's Wi-Fi address with `ipconfig` (for example `192.168.1.50`). The phone and computer must be on the same network. Allow ports 8000 through the Windows firewall if asked.
2. Start the backend, allowing the Android app's web origin (`http://localhost` inside the app):

   ```powershell
   $env:ALLOWED_ORIGINS = "http://localhost:5173,http://localhost"
   docker compose up --build
   ```

3. Build the app with that address baked in. Replace the example with the actual address reachable from the phone; the laptop's address may change:

   ```powershell
   cd frontend
   npm ci
   $env:VITE_API_BASE_URL = "http://192.168.1.50:8000/api"
   npm run android:apk
   ```

   The APK is `frontend/android/app/build/outputs/apk/debug/app-debug.apk`. The API address is compiled into the web assets, so changing it requires another build and install. The default `localhost` points to the phone, not the laptop. Debug builds allow plain HTTP; use them only on a trusted network. Release builds need HTTPS. You can also open `frontend/android` in Android Studio.

   If a phone browser also opens the resident site using the laptop's LAN address, add that exact origin, such as `http://192.168.1.50:5173`, to `ALLOWED_ORIGINS` as well. Recreate the backend after changing the value. The Android WebView origin is `http://localhost`, not the LAN API URL. Open the LAN `/health` endpoint on the phone to check connectivity; a healthy endpoint alone does not prove that CORS is configured.

The GPS test (below) does **not** need the backend, so you can skip steps 1-2 and use any `VITE_API_BASE_URL` to test tracking alone.

### Install on the POCO X6 Pro

1. Settings → About phone → tap the HyperOS version 7 times to enable developer options.
2. Settings → Additional settings → Developer options → turn on **USB debugging** and **Install via USB** (Xiaomi may ask you to sign in to a Mi account).
3. Connect the phone by USB, accept the debugging prompt, then:

   ```powershell
   & "$env:ANDROID_HOME\platform-tools\adb.exe" devices
   & "$env:ANDROID_HOME\platform-tools\adb.exe" install -r frontend\android\app\build\outputs\apk\debug\app-debug.apk
   ```

   Alternatively copy `app-debug.apk` to the phone and open it, allowing installs from that app when asked.

### POCO / Xiaomi HyperOS settings (also shown inside the app)

Menu names vary a little between HyperOS versions.

1. **Location:** allow **Precise** location while using the app. Start the foreground service while the app is visible. This prototype does not request background location permission.
2. **Notifications:** allow them so the tracking notification is visible.
3. **Autostart:** Settings → Apps → Manage apps → RaastaSaathi → turn on **Autostart**.
4. **Battery:** Settings → Apps → Manage apps → RaastaSaathi → **Battery saver** → **No restrictions**.
5. **Lock in Recents:** open Recents, long-press the RaastaSaathi card, tap the lock icon.
6. Keep the global **Battery saver** off for the first test; repeat with it on to see the effect.

The app's **GPS test and diagnostics** section has buttons that open the relevant Android settings pages.

### Locked-screen test

1. Open the app, expand **GPS test and diagnostics**, tap **Start GPS test**, and allow **Precise** location and notifications. The state should change from **Starting** to **Tracking**, and a notification "RaastaSaathi is tracking your delivery" appears.
2. **Unplug the USB cable** (charging changes battery behaviour), press the power button to lock the screen, put the phone in your pocket and walk for 15 minutes. The lock-screen notification shows the last fix time and accuracy.
3. Unlock and open the app. Check the diagnostics: **Fixes received** should be roughly 300 for 15 minutes (one per ~3 s), **Gaps over 10 s** and **Longest gap** should be small, and **Out-of-order fixes** must be 0. If the WebView was suspended, the log shows "Delivered N buffered records in order".
4. Use **Copy log** to share the full log. First run the test with the default HyperOS settings to see the baseline, then repeat after applying the settings above.

Interruption checks: swipe the app away from Recents, turn Location off and on, enable airplane mode, reboot, or use Force stop; the log records each service event, and a stopped service is shown as "Tracking was interrupted".

### Demo checklist and known limitations

- On the resident website, create a location with a building, optional entrance, photos and an optional checkpoint; save it and share its delivery code.
- On the phone, open the code, start delivery, grant precise location and check the persistent tracking notification, map markers and route. Try English and Hindi voice or the typed fallback. Check nearby guidance and complete the delivery with confirmation.
- Test GPS with the screen locked and after reopening the app. Android and HyperOS can interrupt services; results on a physical phone are required before promising reliable background operation.
- Android cannot restart a location service after **Force stop** or some OEM task killers; the app detects this and asks the partner to start tracking again.
- If Android kills the app process while it is in the background, location access for a service restarted in the background may be refused (only "While using the app" permission). The log shows this and the app asks to resume when reopened.
- OpenStreetMap tiles may not load inside the app (the public tile server has usage limits and referrer rules); GPS coordinates and accuracy are always shown as text.
- Android partner speech uses a Capacitor bridge to Android `SpeechRecognizer` and `TextToSpeech`, not WebView Web Speech. The microphone is requested only when starting a voice turn. Recognition may require a network service and the service may interpret language preferences differently; install and enable the desired Indian language in the phone's recognition and text-to-speech settings. Missing services or voices produce an error and typed questions remain available. Resident voice input and desktop browsers still use Web Speech where supported.
- Proximity decisions and the speech queue run in the WebView, not the native GPS service. Native speech is stopped when the app is backgrounded, and announcements may pause while locked. A checkpoint is never a mandatory stop or proof of arrival.
- The road route is a driving estimate, not turn-by-turn navigation. Map tiles and OSRM need network access. The public OSRM endpoint is a demonstration service and receives the origin and destination.
- Codes and photographs are not authenticated, and the debug LAN configuration uses HTTP. Do not use real sensitive addresses for the demo. Location fixes are retained on the phone and are not uploaded by the tracking system.

