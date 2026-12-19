import { defineConfig, loadEnv } from "vite";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
const root = fileURLToPath(new URL("..", import.meta.url));
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, root, ""), ...process.env };
  const target = env.VITE_BACKEND_URL || `http://127.0.0.1:${env.PORT || 8000}`;
  return {
    plugins: [tailwindcss()],
    server: { proxy: { "/api": target, "/ws": { target, ws: true } } },
  };
});
