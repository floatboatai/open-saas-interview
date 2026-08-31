import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

function localVideoStoragePlugin(): Plugin {
  const outputDir = path.resolve(__dirname, "../../../public/rendered-videos");

  return {
    name: "local-video-storage-plugin",
    configureServer(server) {
      if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
      }

      // API Endpoint to save locally rendered video to disk
      server.middlewares.use("/api/save-rendered-video", async (req, res) => {
        if (req.method === "POST") {
          try {
            const chunks: Buffer[] = [];
            req.on("data", (chunk) => chunks.push(chunk));
            req.on("end", () => {
              const buffer = Buffer.concat(chunks);
              const urlParams = new URL(
                req.url || "",
                `http://${req.headers.host}`,
              ).searchParams;
              const fileName =
                urlParams.get("fileName") || `video-${Date.now()}.webm`;
              const filePath = path.join(outputDir, fileName);

              fs.writeFileSync(filePath, buffer);
              console.log(
                `[LocalStorage] Video saved to disk: ${filePath} (${buffer.length} bytes)`,
              );

              const videoUrl = `http://localhost:3000/rendered-videos/${fileName}`;

              res.setHeader("Content-Type", "application/json");
              res.end(
                JSON.stringify({
                  success: true,
                  videoUrl,
                  filePath,
                  fileSize: buffer.length,
                }),
              );
            });
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : "Save failed";
            res.statusCode = 500;
            res.end(JSON.stringify({ error: message }));
          }
        } else {
          res.statusCode = 405;
          res.end("Method Not Allowed");
        }
      });

      // Static Video Streaming Middleware for /rendered-videos/
      server.middlewares.use("/rendered-videos", (req, res, next) => {
        const reqPath = decodeURIComponent(req.url || "").replace(/^\//, "");
        const filePath = path.join(outputDir, reqPath);

        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath).toLowerCase();
          const mimeType = ext === ".mp4" ? "video/mp4" : "video/webm";
          const stat = fs.statSync(filePath);
          const fileSize = stat.size;
          const range = req.headers.range;

          if (range) {
            // Support HTTP 206 Partial Content range requests for seamless video seeking
            const parts = range.replace(/bytes=/, "").split("-");
            const start = parseInt(parts[0], 10);
            const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
            const chunkSize = end - start + 1;
            const fileStream = fs.createReadStream(filePath, { start, end });

            res.writeHead(206, {
              "Content-Range": `bytes ${start}-${end}/${fileSize}`,
              "Accept-Ranges": "bytes",
              "Content-Length": chunkSize,
              "Content-Type": mimeType,
              "Access-Control-Allow-Origin": "*",
            });
            fileStream.pipe(res);
          } else {
            res.writeHead(200, {
              "Content-Length": fileSize,
              "Content-Type": mimeType,
              "Accept-Ranges": "bytes",
              "Access-Control-Allow-Origin": "*",
            });
            fs.createReadStream(filePath).pipe(res);
          }
        } else {
          next();
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localVideoStoragePlugin()],
  root: path.resolve(__dirname),
  publicDir: path.resolve(__dirname, "../../../public"),
  resolve: {
    alias: {
      "wasp/client/operations": path.resolve(__dirname, "./mockOperations.ts"),
      "wasp/entities": path.resolve(__dirname, "./mockEntities.ts"),
      "wasp/server": path.resolve(__dirname, "./mockServer.ts"),
      "@": path.resolve(__dirname, "../src"),
    },
  },
  server: {
    port: 3000,
  },
});
