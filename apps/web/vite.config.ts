import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3900",
        changeOrigin: true,
      },
      "/sandbox": {
        target: "http://127.0.0.1:3900",
        changeOrigin: true,
      },
      "/healthz": {
        target: "http://127.0.0.1:3900",
        changeOrigin: true,
      },
      "/ws": {
        target: "ws://127.0.0.1:3900",
        ws: true,
      },
    },
  },
});
