FROM python:3.15-slim

WORKDIR /app
ENV PYTHONUNBUFFERED=1

# Runtime deps only — Poetry stays on the host (lock → export → this file).
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

ARG CACHE_BUST=1
COPY app ./app
COPY scripts ./scripts

EXPOSE 8088

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8088"]
