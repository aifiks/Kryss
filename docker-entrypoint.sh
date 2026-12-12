#!/bin/sh
# Startar Kryss som den uprivilegerte brukaren `kryss` (sjå Dockerfile).
#
# Volum som vart oppretta før containeren slutta å køyra som root, er eigde av
# root. Me rettar difor eigarskapen på filer i /data og /shared som ikkje alt
# høyrer til `kryss`, før me slepp root-rettane. `find ... ! -user` gjer at
# ein vanleg omstart ikkje rører filer som alt er rette.
set -e

if [ "$(id -u)" = '0' ]; then
  for d in /data /shared; do
    if [ -d "$d" ]; then
      find "$d" ! -user kryss -exec chown kryss:kryss {} +
    fi
  done
  exec setpriv --reuid=kryss --regid=kryss --init-groups "$@"
fi

exec "$@"
