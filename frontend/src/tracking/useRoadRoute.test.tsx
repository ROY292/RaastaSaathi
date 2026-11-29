import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FixRecord } from "./trackerTypes";
import { useRoadRoute } from "./useRoadRoute";
import { distanceFromRouteMetres } from "../services/roadRouting";

const fetchRoute = vi.hoisted(() => vi.fn());
vi.mock("../services/roadRouting", async (original) => {
  const actual = await original<typeof import("../services/roadRouting")>();
  return { ...actual, fetchRoadRoute: fetchRoute };
});

const destination = { latitude: 12.91, longitude: 77.51 };
const route = { coordinates: [[12.9, 77.5], [12.91, 77.51]] as [number, number][], distance: 1250, duration: 300 };
const fix = (): FixRecord => ({ seq: 1, type: "fix", latitude: 12.9, longitude: 77.5, accuracy: 10, timestamp: Date.now() });

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-01")); fetchRoute.mockReset(); fetchRoute.mockResolvedValue(route); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("road route scheduling", () => {
  it("measures deviation from the actual route geometry", () => {
    const geometry: [number, number][] = [[12.9, 77.5], [12.9, 77.51]];
    expect(distanceFromRouteMetres({ latitude: 12.9, longitude: 77.505 }, geometry)).toBeLessThan(1);
    expect(distanceFromRouteMetres({ latitude: 12.901, longitude: 77.505 }, geometry)).toBeGreaterThan(100);
  });

  it("debounces the initial route, ignores small movements and recalculates after a significant move", async () => {
    const initial = fix();
    const { result, rerender } = renderHook(({ position }) => useRoadRoute(position, "tracking", destination), { initialProps: { position: initial } });
    await act(async () => { await vi.advanceTimersByTimeAsync(3999); });
    expect(fetchRoute).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(fetchRoute).toHaveBeenCalledOnce();
    expect(fetchRoute.mock.calls[0][0]).toEqual({ latitude: 12.9, longitude: 77.5 });
    expect(fetchRoute.mock.calls[0][1]).toEqual(destination);
    expect(result.current.route).toEqual(route);
    expect(result.current.routeUpdatedAt).toBe(Date.now());
    expect(result.current.routeFailed).toBe(false);
    rerender({ position: { ...initial, latitude: 12.9001, timestamp: Date.now() } });
    await act(async () => { await vi.advanceTimersByTimeAsync(16000); });
    expect(fetchRoute).toHaveBeenCalledOnce();
    rerender({ position: { ...initial, latitude: 12.902, timestamp: Date.now() } });
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(fetchRoute).toHaveBeenCalledTimes(2);
  });

  it("rejects stale responses and preserves the previous route after a failure", async () => {
    const initial = fix();
    let resolveOld!: (value: typeof route) => void;
    fetchRoute.mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; })).mockResolvedValueOnce(route);
    const { result, rerender } = renderHook(({ position }) => useRoadRoute(position, "tracking", destination), { initialProps: { position: initial } });
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    rerender({ position: { ...initial, latitude: 12.902, timestamp: Date.now() } });
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(fetchRoute).toHaveBeenCalledTimes(2);
    await act(async () => { resolveOld({ ...route, distance: 9999 }); });
    expect(result.current.route?.distance).toBe(1250);
    const lastSuccess = result.current.routeUpdatedAt;
    fetchRoute.mockRejectedValueOnce(new Error("offline"));
    rerender({ position: { ...initial, latitude: 12.904, timestamp: Date.now() } });
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(result.current.route?.distance).toBe(1250);
    expect(result.current.routeUpdatedAt).toBe(lastSuccess);
    expect(result.current.routeFailed).toBe(true);
    expect(result.current.message).toMatch(/routing unavailable.*offline/i);
  });

  it.each([5, 40, 119, null])("routes a fresh fix with accuracy %s", async (accuracy) => {
    const position: FixRecord = { ...fix(), accuracy };
    const { result } = renderHook(() => useRoadRoute(position, "tracking", destination));
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(fetchRoute).toHaveBeenCalledOnce();
    expect(result.current.route).toEqual(route);
    expect(result.current.approximateOrigin).toBe(accuracy === null || accuracy > 30);
    expect(result.current.message).toBe("Route available.");
  });

  it("does not route without a fresh valid fix or destination", async () => {
    const stale: FixRecord = { ...fix(), timestamp: Date.now() - 61_000 };
    const { rerender } = renderHook(({ position, target }) => useRoadRoute(position, "tracking", target), {
      initialProps: { position: stale, target: destination as typeof destination | null },
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    rerender({ position: { ...fix(), latitude: 91 }, target: destination });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    rerender({ position: fix(), target: null });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(fetchRoute).not.toHaveBeenCalled();
  });

  it("refreshes for a newer better fix after the request interval and retains the old route meanwhile", async () => {
    const initial = { ...fix(), accuracy: 119 };
    const { result, rerender } = renderHook(({ position }) => useRoadRoute(position, "tracking", destination), { initialProps: { position: initial } });
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(result.current.approximateOrigin).toBe(true);
    rerender({ position: { ...initial, accuracy: 10, timestamp: Date.now() } });
    expect(result.current.route).toEqual(route);
    await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
    expect(fetchRoute).toHaveBeenCalledOnce();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(fetchRoute).toHaveBeenCalledTimes(2);
    expect(result.current.approximateOrigin).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(fetchRoute).toHaveBeenCalledTimes(2);
  });

  it("reports stale and absent fixes separately", () => {
    const { result, rerender } = renderHook(({ position }) => useRoadRoute(position, "tracking", destination), {
      initialProps: { position: null as FixRecord | null },
    });

    expect(result.current.message).toMatch(/waiting for GPS/i);
    rerender({ position: { ...fix(), timestamp: Date.now() - 61_000 } });
    expect(result.current.message).toMatch(/GPS stale/i);
  });

  it("does not abort an active route request just because accuracy improves", async () => {
    const initial = { ...fix(), accuracy: 119 };
    let resolveRequest!: (value: typeof route) => void;
    fetchRoute.mockReturnValueOnce(new Promise((resolve) => { resolveRequest = resolve; })).mockResolvedValue(route);
    const { result, rerender } = renderHook(({ position }) => useRoadRoute(position, "tracking", destination), { initialProps: { position: initial } });
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    const signal = fetchRoute.mock.calls[0][2] as AbortSignal;
    rerender({ position: { ...initial, accuracy: 10, timestamp: Date.now() } });
    expect(signal.aborted).toBe(false);
    await act(async () => { resolveRequest(route); });
    expect(result.current.approximateOrigin).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(fetchRoute).toHaveBeenCalledTimes(2);
    expect(result.current.approximateOrigin).toBe(false);
  });

  it("recalculates when the fix moves off route even before the movement threshold", async () => {
    const initial = fix();
    const { rerender } = renderHook(({ position }) => useRoadRoute(position, "tracking", destination), { initialProps: { position: initial } });
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(fetchRoute).toHaveBeenCalledOnce();
    rerender({ position: { ...initial, latitude: initial.latitude + 0.0005, longitude: initial.longitude - 0.0005, timestamp: Date.now() } });
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(fetchRoute).toHaveBeenCalledTimes(2);
    expect(fetchRoute.mock.calls[1][0]).toMatchObject({ latitude: initial.latitude + 0.0005, longitude: initial.longitude - 0.0005 });
  });
});
