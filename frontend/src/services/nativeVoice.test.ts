import { expect, it, vi } from "vitest";

const capacitor = vi.hoisted(() => ({
  getPlatform: vi.fn(),
  registerPlugin: vi.fn(() => ({ listen: vi.fn() })),
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: capacitor.getPlatform },
  registerPlugin: capacitor.registerPlugin,
}));

it("registers the Android bridge and selects it only on Android", async () => {
  vi.resetModules();
  const { isNativeVoice, NativeVoice } = await import("./nativeVoice");
  expect(capacitor.registerPlugin).toHaveBeenCalledWith("NativeVoice");
  expect(NativeVoice.listen).toBeTypeOf("function");
  capacitor.getPlatform.mockReturnValue("android");
  expect(isNativeVoice()).toBe(true);
  capacitor.getPlatform.mockReturnValue("web");
  expect(isNativeVoice()).toBe(false);
  capacitor.getPlatform.mockReturnValue("ios");
  expect(isNativeVoice()).toBe(false);
});
