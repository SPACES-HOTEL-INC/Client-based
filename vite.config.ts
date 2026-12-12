import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  tanstackStart: {
    server: { entry: "server" },
    spa: { enabled: true },
  },
  vite: {
    server: {
      proxy: {
        "/api": {
          target: process.env.VITE_API_BASE || "http://localhost:8000",
          changeOrigin: true,
          secure: false,
        },
      },
    },
  },
});