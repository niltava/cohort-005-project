import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, loadEnv } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig(({ mode }) => {
  // Vite keeps .env out of process.env, so load the server-side Knock and app
  // URL vars on purpose. Server code reads them via process.env.
  const env = loadEnv(mode, process.cwd(), ["KNOCK_", "APP_URL"]);
  for (const [key, value] of Object.entries(env)) {
    process.env[key] ??= value;
  }

  return {
    plugins: [tailwindcss(), reactRouter(), tsconfigPaths()],
  };
});
