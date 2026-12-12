# Bruk offisiell Python 3.12 slim image
FROM python:3.12-slim

# Sett working directory
WORKDIR /app

# Kopier requirements og installer avhengigheter
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Eigen uprivilegert brukar. Fast UID/GID, slik at prod og staging (som deler
# /shared-volumet) eig filene som same brukar. /data og /shared blir oppretta
# her, så eit tomt volum arvar rett eigar, og `make run` utan volum fungerer.
RUN groupadd --system --gid 10001 kryss \
    && useradd --system --uid 10001 --gid kryss --no-create-home --shell /usr/sbin/nologin kryss \
    && mkdir -p /data /shared \
    && chown kryss:kryss /data /shared

# Kopier server, src-moduler og public folder
COPY server.py .
COPY src/ ./src/
COPY public/ ./public/
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# Eksponer port 3000
EXPOSE 3000

# Helsesjekk mot /health - PORT-en varierer per miljø (satt via env, se .env)
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD python3 -c "import os,sys,urllib.request; p=os.environ.get('PORT','3000'); sys.exit(0 if urllib.request.urlopen(f'http://localhost:{p}/health', timeout=3).status==200 else 1)"

# Entrypoint rettar eigarskap på eksisterande volum (oppretta medan
# containeren køyrde som root) og byter så til brukaren `kryss`.
ENTRYPOINT ["docker-entrypoint.sh"]

# Kjør serveren
CMD ["python3", "server.py"]
