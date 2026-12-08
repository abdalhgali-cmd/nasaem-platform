// Servers the app may sign in to. Only staging until the owner approves
// production. No keys or tokens here: staff sign in with their own account
// and the session token is issued at runtime.
export const CONFIG = {
  appVersion: "2.0.0-dev",
  servers: [
    { id: "staging", label: "Staging (اختبار)", apiBaseUrl: "https://adaptable-quietude-staging.up.railway.app/api" },
  ],
  autoSyncMinutes: 30,
  feedDays: 3,
};
