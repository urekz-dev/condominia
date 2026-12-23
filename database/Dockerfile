# The local database: PostgreSQL 18 with pgvector, and pgTAP for database/tests/ (ADR-0024).
# pgvector: the version Neon has, and no newer (ADR-0032). constraints.test.sql checks it.
FROM pgvector/pgvector:0.8.7-pg18-trixie@sha256:ab49524d18df7200b74ac9a475e1db6297fc1eb57da4c214c63d10ecc4b754fa
RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-18-pgtap libtap-parser-sourcehandler-pgtap-perl \
  && rm -rf /var/lib/apt/lists/*
