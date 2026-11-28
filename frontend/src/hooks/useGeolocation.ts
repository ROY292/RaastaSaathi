import { useCallback, useEffect, useRef, useState } from "react";

import type { GeolocationError, GeolocationStatus, GeoPosition } from "../types/geolocation";

const geolocationOptions: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 15_000,
  maximumAge: 0,
};

function getError(error: GeolocationPositionError): GeolocationError {
  switch (error.code) {
    case error.PERMISSION_DENIED:
      return { code: error.code, message: "Location permission was denied. You can enter or select coordinates manually." };
    case error.POSITION_UNAVAILABLE:
      return { code: error.code, message: "Your location is currently unavailable. Check your device settings and try again." };
    case error.TIMEOUT:
      return { code: error.code, message: "Finding your location took too long. Please try again or enter coordinates manually." };
    default:
      return { code: error.code, message: "We could not determine your location. Please try again." };
  }
}

function toGeoPosition(position: GeolocationPosition): GeoPosition {
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracy: position.coords.accuracy,
    timestamp: position.timestamp,
  };
}

export function useGeolocation() {
  const watchIdRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const [status, setStatus] = useState<GeolocationStatus>(() =>
    typeof navigator !== "undefined" && navigator.geolocation ? "idle" : "unsupported",
  );
  const [position, setPosition] = useState<GeoPosition | null>(null);
  const [error, setError] = useState<GeolocationError | null>(null);

  const setFailure = useCallback((geolocationError: GeolocationPositionError) => {
    if (!mountedRef.current) return;
    const nextError = getError(geolocationError);
    setError(nextError);
    setStatus(
      geolocationError.code === geolocationError.PERMISSION_DENIED ? "permission-denied" :
      geolocationError.code === geolocationError.POSITION_UNAVAILABLE ? "position-unavailable" :
      geolocationError.code === geolocationError.TIMEOUT ? "timeout" : "error",
    );
  }, []);

  const requestCurrentPosition = useCallback(() => {
    if (!navigator.geolocation) {
      setStatus("unsupported");
      setError({ code: null, message: "This browser does not support location services. Enter or select coordinates manually." });
      return;
    }
    setError(null);
    setStatus("requesting");
    navigator.geolocation.getCurrentPosition(
      (nextPosition) => {
        if (!mountedRef.current) return;
        setPosition(toGeoPosition(nextPosition));
        setStatus("located");
      },
      setFailure,
      geolocationOptions,
    );
  }, [setFailure]);

  const stopWatching = useCallback(() => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (mountedRef.current) setStatus((current) => position ? "located" : current === "unsupported" ? "unsupported" : "idle");
  }, [position]);

  const startWatching = useCallback(() => {
    if (!navigator.geolocation) {
      setStatus("unsupported");
      setError({ code: null, message: "This browser does not support location services. Enter or select coordinates manually." });
      return;
    }
    if (watchIdRef.current !== null) return;
    setError(null);
    setStatus("locating");
    watchIdRef.current = navigator.geolocation.watchPosition(
      (nextPosition) => {
        if (!mountedRef.current) return;
        setPosition(toGeoPosition(nextPosition));
        setStatus("located");
      },
      (geolocationError) => {
        watchIdRef.current = null;
        setFailure(geolocationError);
      },
      geolocationOptions,
    );
  }, [setFailure]);

  useEffect(() => () => {
    mountedRef.current = false;
    if (watchIdRef.current !== null && navigator.geolocation) navigator.geolocation.clearWatch(watchIdRef.current);
  }, []);

  return { status, position, error, requestCurrentPosition, startWatching, stopWatching, isWatching: watchIdRef.current !== null };
}
