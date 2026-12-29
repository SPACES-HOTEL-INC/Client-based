
// @lovable.dev/vite-tanstack-config already includes the required plugins.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

const isAndroidBuild = process.env.CAPACITOR_BUILD === "1";

export default defineConfig({
  tanstackStart: {
    server: {
      entry: "server",
    },

    ...(isAndroidBuild
      ? {
          spa: {
            enabled: true,
            prerender: {
              outputPath: "/index.html",
            },
          },
        }
      : {}),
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
