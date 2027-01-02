import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.nasaemalharamain.app",
  appName: "Nasaem Al-Haramain",
  webDir: "www",
  server: {
    androidScheme: "https",
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    // Native networking (not the WebView's fetch) so the session cookie
    // reliably survives an app restart — see www/js/api.js.
    CapacitorHttp: {
      enabled: true,
    },
    Keyboard: {
      resize: "native",
    },
    // Status bar: dark icons on white, like the header. Capacitor 8's
    // SystemBars (edge-to-edge) leaves the bar transparent on Android 15+ and
    // the page paints the white strip itself (.status-scrim, sized by
    // --safe-area-inset-top); on older versions StatusBar's backgroundColor
    // below paints it natively.
    SystemBars: {
      insetsHandling: "css",
      style: "LIGHT",
      initialViewportFitValueHint: "cover",
    },
    StatusBar: {
      overlaysWebView: false,
      style: "LIGHT",
      backgroundColor: "#ffffff",
    },
    SplashScreen: {
      launchShowDuration: 500,
      launchAutoHide: true,
      backgroundColor: "#ffffff",
      androidSplashResourceName: "splash",
      androidScaleType: "CENTER",
      showSpinner: false,
    },
  },
};

export default config;
