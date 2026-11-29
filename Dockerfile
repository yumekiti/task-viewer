FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

ARG INSTALL_DEV=false

COPY requirements.txt requirements-dev.txt /tmp/
RUN python3 -m pip install --no-cache-dir -r /tmp/requirements.txt \
    && if [ "$INSTALL_DEV" = "true" ]; then python3 -m pip install --no-cache-dir -r /tmp/requirements-dev.txt; fi

COPY . /app

CMD ["uvicorn", "task_viewer.api:app", "--host", "0.0.0.0", "--port", "80"]
