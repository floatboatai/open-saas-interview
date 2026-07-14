FROM mcr.microsoft.com/playwright:v1.55.1-noble

RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY animation-renderer/package*.json ./animation-renderer/
RUN cd animation-renderer && npm ci --omit=dev

COPY animation-renderer ./animation-renderer
COPY app/src/animation/runtime.ts ./app/src/animation/runtime.ts

RUN useradd --create-home --uid 10001 renderer \
  && chown -R renderer:renderer /app
USER renderer

WORKDIR /app/animation-renderer
ENV NODE_ENV=production
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "--import", "tsx", "src/index.ts"]
