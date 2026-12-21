"""
Kryss – Python-modular.

Inneheld:
- api_handlers: Eksterne API-kall til Artsobservasjoner og Nominatim
- html_templates: HTML-generering for statistikk, deling og admin
"""

from .api_handlers import handle_species_search, handle_reverse_geocoding, handle_ao_sites_search
from .html_templates import generate_stats_page, generate_error_page

__all__ = [
    'handle_species_search',
    'handle_reverse_geocoding',
    'handle_ao_sites_search',
    'generate_stats_page',
    'generate_error_page',
]
