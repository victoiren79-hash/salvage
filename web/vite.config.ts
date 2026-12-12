/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173 },
  test: {
    environment: "jsdom",
    // jsdom gives an opaque origin without a URL, and `localStorage` is only
    // available on an origin that has one. The session tests need real storage.
    environmentOptions: { jsdom: { url: "http://localhost:5173" } },
    setupFiles: ["src/test/setup.ts"],
    globals: true,
    css: false,
  },
});
