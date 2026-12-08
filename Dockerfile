# The IDX Exchange web chat for the team deployment (D120; runbook: deploy/README.md).
# One image: Node 24 runs the server with tsx, as on a developer machine; Python 3.12 runs the analytics and
# search workers; the built page is served by the same server. No secrets and no data are in the image:
# settings come from deploy/*.env at run time, and the database and search indexes live in volumes.

# The page, built for the live chat.
FROM node:24-bookworm-slim AS page
WORKDIR /build/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
# The page shares two modules with the server (inline result pages, D162; primer lessons, Issues-2 D163); neither
# imports anything else.
COPY src/presentation/result-page.ts /build/src/presentation/result-page.ts
COPY src/presentation/primer-lessons.ts /build/src/presentation/primer-lessons.ts
RUN VITE_IDX_CLIENT=live npm run build

# The server's Node packages (tsx runs the TypeScript directly).
FROM node:24-bookworm-slim AS node-deps
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM python:3.12-slim-bookworm AS app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    IDX_PYTHON=/opt/venv/bin/python \
    NODE_ENV=production
COPY --from=node-deps /usr/local/bin/node /usr/local/bin/node
COPY requirements.txt /tmp/requirements.txt
RUN python -m venv /opt/venv \
 && /opt/venv/bin/pip install --no-cache-dir -r /tmp/requirements.txt \
 && rm /tmp/requirements.txt \
 && useradd --create-home --uid 10001 idx

WORKDIR /app
COPY --from=node-deps /build/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src ./src
COPY python ./python
COPY prompts ./prompts
COPY knowledge ./knowledge
COPY --from=page /build/web/dist ./web/dist
# The volumes mount here; created now so they belong to the app's user.
RUN mkdir -p /app/data/embeddings /app/data/logs /app/.sessions && chown -R idx:idx /app/data /app/.sessions

USER idx
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["/app/node_modules/.bin/tsx", "src/app/web.ts"]
