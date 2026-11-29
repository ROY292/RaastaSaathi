import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.raastasaathi.partner",
  appName: "RaastaSaathi",
  webDir: "dist",
  server: {
    // Debug builds call the backend over plain HTTP on the local network. With the default
    // https scheme the WebView would block those calls as mixed content.
    androidScheme: "http",
  },
};

export default config;
