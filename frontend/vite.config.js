
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),

    VitePWA({
      registerType: "prompt",

      includeAssets: [],

      
manifest: {
  id: "/",
  name: "Track My Street",
  short_name: "Track My Street",
  description:
    "AI-powered road damage reporting and monitoring application.",

  theme_color: "#38218f",
  background_color: "#ffffff",

  display: "standalone",
  orientation: "portrait",
  start_url: "/",
  scope: "/",

  categories: ["utilities", "productivity"],

  icons: [
    {
      src: "/icon-192.png",
      sizes: "192x192",
      type: "image/png",
    },
    {
      src: "/icon-512.png",
      sizes: "512x512",
      type: "image/png",
    },
  ],
},


      workbox: {
        globPatterns: [
          "**/*.{js,css,html,ico,png,svg,woff2}",
        ],

        navigateFallback: "/index.html",

        cleanupOutdatedCaches: true,
      },

      devOptions: {
        enabled: false,
      },
    }),
  ],
});
