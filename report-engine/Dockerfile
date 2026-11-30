FROM python:3.11-slim-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends nginx libpq5 \
    && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir --timeout 90 --retries 6 --progress-bar off \
    apache-superset==6.1.0 fastmcp==3.4.11 \
    Flask-Caching==2.3.1 cachelib==0.13.0 \
    duckdb==2.0.1 duckdb-engine==0.17.0 gunicorn==27.0.1 psycopg2-binary

WORKDIR /app
COPY engine/ ./engine/
COPY operations/ ./operations/
COPY nginx.conf start.sh seed_workspace_report.py ./
COPY workspace-report/ ./workspace-report/
RUN python operations/demo_data.py && python operations/cloud_demo_channels.py /app/operations/bookln.duckdb \
    && mkdir -p /var/lib/shulianke-superset \
    && useradd --system --no-create-home --home-dir /var/lib/shulianke-superset superset \
    && chown -R superset:superset /app /var/lib/shulianke-superset /usr/local/lib/python3.11/site-packages/superset/static/assets
ENV PYTHONPATH=/app SUPERSET_CONFIG_PATH=/app/engine/superset_config.py SUPERSET_HOME=/var/lib/shulianke-superset
USER superset
EXPOSE 8080
ENTRYPOINT ["/bin/bash"]
CMD ["/app/start.sh"]
