import { registerPlugin } from "@capacitor/core";

import type { LocationTrackerPlugin } from "./trackerTypes";
import type { WebLocationTracker } from "./webTracker";

let webTracker: Promise<WebLocationTracker> | undefined;

/**
 * On Android this talks to the native foreground service (LocationTrackerPlugin.java).
 * In a normal browser it falls back to foreground-only browser GPS so the website keeps working.
 */
export const LocationTracker = registerPlugin<LocationTrackerPlugin>("LocationTracker", {
  web: () => {
    if (!webTracker) {
      webTracker = import("./webTracker").then((module) => new module.WebLocationTracker()).catch((error: unknown) => {
        webTracker = undefined;
        throw error;
      });
    }
    return webTracker;
  },
});
