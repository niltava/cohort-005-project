// The public origin of the app, for links that leave it (Notification click
// targets, emails). Set APP_URL in production; dev defaults to the Vite port.
const DEV_APP_URL = "http://localhost:5173";

export function absoluteUrl(path: string): string {
  const origin = (process.env.APP_URL || DEV_APP_URL).replace(/\/+$/, "");
  return `${origin}${path.startsWith("/") ? path : `/${path}`}`;
}
