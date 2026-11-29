import { useEffect, useRef, useState } from "react";
import { distanceFromRouteMetres, distanceMetres, fetchRoadRoute, type RoadRoute, type RoutePoint } from "../services/roadRouting";
import type { FixRecord, TrackingStatus } from "./trackerTypes";
import { assessGpsFix, MAX_CURRENT_FIX_AGE_MS } from "./gpsQuality";

const MOVE_METRES = 100;
const DEBOUNCE_MS = 4000;
const MIN_INTERVAL_MS = 15000;
const RETRY_MS = 60000;
const TIMEOUT_MS = 15000;
function usableFix(fix: FixRecord | null, status: TrackingStatus): fix is FixRecord {
  return status === "tracking" && !!fix && assessGpsFix(fix, Date.now()).fresh;
}

export function useRoadRoute(fix: FixRecord | null, status: TrackingStatus, destination: RoutePoint | null) {
  const [route, setRoute] = useState<RoadRoute | null>(null);
  const [routeUpdatedAt, setRouteUpdatedAt] = useState<number | null>(null);
  const [message, setMessage] = useState("Waiting for GPS: no current fix.");
  const [approximateOrigin, setApproximateOrigin] = useState(false);
  const [retry, setRetry] = useState(0);
  const latest = useRef({ fix, status, destination });
  latest.current = { fix, status, destination };
  const lastOrigin = useRef<(RoutePoint & { accuracy: number | null; timestamp: number }) | null>(null);
  const lastAttempt = useRef(0);
  const failed = useRef(false);
  const timer = useRef<number | null>(null);
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const previousDestination = useRef(destination);

  useEffect(() => () => {
    generation.current++;
    if (timer.current !== null) window.clearTimeout(timer.current);
    controller.current?.abort();
  }, []);

  useEffect(() => {
    if (!fix || !Number.isFinite(fix.timestamp)) return;
    const remaining = fix.timestamp + MAX_CURRENT_FIX_AGE_MS - Date.now();
    if (remaining < 0) return;
    const expiry = window.setTimeout(() => setRetry((value) => value + 1), remaining + 1);
    return () => window.clearTimeout(expiry);
  }, [fix]);

  useEffect(() => {
    if (destination?.latitude !== previousDestination.current?.latitude || destination?.longitude !== previousDestination.current?.longitude) {
      previousDestination.current = destination;
      generation.current++;
      controller.current?.abort();
      controller.current = null;
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      lastOrigin.current = null;
      failed.current = false;
      setRoute(null);
      setRouteUpdatedAt(null);
      setApproximateOrigin(false);
    }
    if (!destination || !usableFix(fix, status)) {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      if (controller.current) { generation.current++; controller.current.abort(); controller.current = null; }
      const quality = assessGpsFix(fix, Date.now());
      setMessage(!destination ? "Destination coordinates are unavailable."
        : status === "tracking" && quality.label === "GPS fix is stale" ? "GPS stale: waiting for a fresh fix."
          : "Waiting for GPS: no current fix.");
      return;
    }
    const origin = { latitude: fix.latitude, longitude: fix.longitude };
    const accuracy = assessGpsFix(fix, Date.now()).accuracy;
    const moved = !lastOrigin.current || distanceMetres(lastOrigin.current, origin) >= MOVE_METRES;
    const betterFix = !!lastOrigin.current && fix.timestamp > lastOrigin.current.timestamp && accuracy !== null
      && (lastOrigin.current.accuracy === null || accuracy < lastOrigin.current.accuracy);
    const offRoute = !!route && !!lastOrigin.current && fix.timestamp > lastOrigin.current.timestamp && accuracy !== null
      && distanceFromRouteMetres(origin, route.coordinates) > Math.max(50, accuracy * 2);
    if (!moved && !offRoute && !betterFix && !failed.current) {
      if (route && !controller.current && timer.current === null) setMessage("Route available.");
      return;
    }
    if (controller.current && (moved || offRoute)) {
      generation.current++;
      controller.current.abort();
      controller.current = null;
    }
    if (timer.current !== null || controller.current) return;
    if (!failed.current) setMessage("Calculating route.");
    const wait = lastOrigin.current ? Math.max(DEBOUNCE_MS, lastAttempt.current + (failed.current ? RETRY_MS : MIN_INTERVAL_MS) - Date.now()) : DEBOUNCE_MS;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      const current = latest.current;
      if (!current.destination || !usableFix(current.fix, current.status)) {
        setMessage(assessGpsFix(current.fix, Date.now()).label === "GPS fix is stale"
          ? "GPS stale: waiting for a fresh fix." : "Waiting for GPS: no current fix.");
        return;
      }
      const requestOrigin = { latitude: current.fix.latitude, longitude: current.fix.longitude };
      const requestAccuracy = assessGpsFix(current.fix, Date.now()).accuracy;
      lastOrigin.current = { ...requestOrigin, accuracy: requestAccuracy, timestamp: current.fix.timestamp };
      lastAttempt.current = Date.now();
      const id = ++generation.current;
      const request = new AbortController();
      controller.current = request;
      setMessage("Calculating route.");
      const timeout = window.setTimeout(() => request.abort(), TIMEOUT_MS);
      void fetchRoadRoute(requestOrigin, current.destination, request.signal).then((result) => {
        if (id !== generation.current) return;
        failed.current = false;
        setRoute(result);
        setRouteUpdatedAt(Date.now());
        setApproximateOrigin(requestAccuracy === null || requestAccuracy > 30);
        setMessage("Route available.");
      }).catch((error: unknown) => {
        if (id !== generation.current) return;
        failed.current = true;
        setMessage(error instanceof Error && error.name !== "AbortError" ? `Routing unavailable: ${error.message}` : "Routing unavailable. Retrying later.");
        timer.current = window.setTimeout(() => { timer.current = null; setRetry((value) => value + 1); }, RETRY_MS);
      }).finally(() => {
        window.clearTimeout(timeout);
        if (id === generation.current) {
          controller.current = null;
          setRetry((value) => value + 1);
        }
      });
    }, wait);
  }, [fix, status, destination, retry, route]);

  return { route, routeUpdatedAt, routeFailed: failed.current, message, approximateOrigin };
}
