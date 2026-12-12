# Salvage API image. CPU-only ONNX inference; no torch needed at runtime.
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# The engine and the simulator are local packages; the API imports both.
COPY engine /app/engine
COPY sim /app/sim
COPY config /app/config
COPY ml/artifacts /app/ml/artifacts
COPY api /app/api

# Runtime dependencies come from api/requirements.txt, the same file the README
# and the clean-environment test use. Keeping one list means a package the app
# imports cannot be missing here only: `tests/test_runtime_dependencies.py`
# installs this exact list into a fresh environment and imports app.main.
RUN pip install --no-cache-dir \
        -e /app/engine \
        -e /app/sim \
        -r /app/api/requirements.txt

WORKDIR /app/api

# SQLite lives on a mounted volume in production; this is the default path.
ENV SALVAGE_DATA_DIR=/app/data

EXPOSE 8000
# $PORT is set by most free hosts; default to 8000 locally.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
