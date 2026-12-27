import { plugin } from "@earendil-works/pi-roam/v1";

export const sidebarPlugin = plugin("sidebar.tabs");

/** The Chrome extension's origin, fixed by the `key` in extension/manifest.json: the only one that may frame Pi. */
export const EXTENSION_ORIGIN = "chrome-extension://cejdfkpabgpdkelcpcdfaageclhnchca";
