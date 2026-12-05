FROM node:22-bookworm-slim AS web
WORKDIR /build
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci
COPY web ./web
RUN cd web && npm run build

FROM python:3.15-slim

WORKDIR /app
ENV PYTHONUNBUFFERED=1

# Runtime deps only — Poetry stays on the host (lock → export → this file).
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

ARG CACHE_BUST=1
COPY app ./app
COPY web/assets ./web/assets
COPY web/package.json ./web/package.json
COPY --from=web /build/web/dist ./web/dist

EXPOSE 8088

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8088"]


