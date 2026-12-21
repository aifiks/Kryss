"""
Fasade for statistikk-lagring og -uthenting.

Skjuler for resten av appen korleis statistikken blir lagra i SQLite
(/data/stats.db på Synology NAS). Appkoden (server.py) kallar berre
funksjonane her.
"""
import logging

from src import sqlite_log

logger = logging.getLogger('kryss')

# Hendelsestyper i `exports`-tabellen. Den het opprinnelig bare «eksporter», men
# er i praksis en generell hendelseslogg — me gjenbruker den i stedet for å lage
# enda en tabell for to tellere.
EKSPORT_KOPIER = 'copy_open'       # kopiert til utklippstavla, åpnet AOs importside
EKSPORT_DIREKTE = 'direct'         # sendt direkte til AO fra appen
BILDE_VED_SENDING = 'photo_send'   # bilde fulgte med selve sendingen
BILDE_ETTERPA = 'photo_later'      # bilde lagt på et allerede publisert funn

KJENTE_HENDELSER = (EKSPORT_KOPIER, EKSPORT_DIREKTE, BILDE_VED_SENDING, BILDE_ETTERPA)


def log_view(ip: str, user_agent: str, device_id: str = '') -> bool:
    """Logg ei sidevising til SQLite. Returnerer True viss lagringa lukkast."""
    try:
        return sqlite_log.log_view(ip, user_agent, device_id=device_id)
    except Exception as e:
        logger.warning(f"[stats] SQLite-logging feila: {e}")
        return False


def log_export(export_type: str) -> bool:
    """Logg ei eksport-hending til SQLite."""
    try:
        return sqlite_log.log_export(export_type)
    except Exception as e:
        logger.warning(f"[stats] SQLite-eksportlogging feila: {e}")
        return False


def get_stats():
    """Hent aggregert statistikk frå SQLite.

    Returnerer (stats_dict, "SQLite"), eller (None, None) viss SQLite feilar.
    """
    try:
        sqlite_stats = sqlite_log.get_stats()
    except Exception as e:
        logger.warning(f"[stats] SQLite-uthenting feila: {e}")
        return None, None

    if sqlite_stats is not None:
        return sqlite_stats, "SQLite"
    return None, None
