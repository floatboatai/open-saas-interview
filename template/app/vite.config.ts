import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { wasp } from "wasp/client/vite";

export default defineConfig({
  plugins: [wasp(), tailwindcss()],
  server: {
    open: true,
    port: Number(process.env.WASP_CLIENT_PORT || 3000),
    proxy: {
      "/sitemap.xml": "http://localhost:3001",
    },
  },
});
