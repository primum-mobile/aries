# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Aries About-dialog metadata.

The daemon owns product identity, release metadata, licensing links, and the
contributor credits. React owns the localized presentation. Help is
served through its native, current-app boundary and is intentionally not part
of this service.
"""
from __future__ import annotations

from typing import Optional

import astrology
import build_info


_BRAND = 'Aries'
_PRIMARY_AUTHOR = 'Max Lange'
_PRIMARY_CONTACT = 'contact@maxlange.cc'
_COPYRIGHT_YEAR = 2026

_WEBSITE_URL = 'https://aries.sh/'
_SOURCE_REPOSITORY = 'https://github.com/primum-mobile/aries'

_CONTRIBUTORS = (
    'Thomas Bikeev',
    'Alberto Forero',
)

# Morinus lineage, one inline line: names sharing a role are grouped; a
# Morinus release line is a version label, every other role a locale key.
_MORINUS_CREDITS = (
    {'names': ['Robert Nagy'], 'roleKey': 'about.morinusRole.originalAuthor'},
    {'names': ['Roberto Luporini'], 'version': '7.x'},
    {'names': ['Elías D. Molins'], 'version': '8.x'},
    {'names': ['Shin Ji-Hyeon', 'James Ren'], 'version': '9.x'},
    {'names': ['Philippe Epaud'], 'roleKey': 'about.morinusRole.frenchTranslation'},
    {
        'names': ['Margherita Fiorello'],
        'roleKey': 'about.morinusRole.astrologyAndItalianTranslation',
    },
    {'names': ['Martin Gansten', 'Petr Radek'], 'roleKey': 'about.morinusRole.astrology'},
    {
        'names': ['Jaime Chica Londoño'],
        'roleKey': 'about.morinusRole.spanishTranslation',
    },
    {
        'names': ['Endre Csaba Simon'],
        'roleKey': 'about.morinusRole.programmingAndAstrology',
    },
    {'names': ['Václav Jan Špirhanzl'], 'roleKey': 'about.morinusRole.macosVersion'},
    {
        'names': ['Denis Steinhoff'],
        'roleKey': 'about.morinusRole.astrologyAndRussianTranslation',
    },
)


def _release_version() -> str:
    return (getattr(build_info, 'RELEASE_VERSION', '') or '').strip() or 'dev'


def _build_stamp() -> Optional[str]:
    stamp = (getattr(build_info, 'BUILD_STAMP', '') or '').strip()
    return stamp or None


def _public_source_commit() -> Optional[str]:
    commit = (getattr(build_info, 'PUBLIC_SOURCE_COMMIT', '') or '').strip()
    if len(commit) == 40 and all(char in '0123456789abcdef' for char in commit):
        return commit
    return None


def _source_links() -> tuple[str, str, str]:
    revision = _public_source_commit()
    if revision:
        return (
            f'{_SOURCE_REPOSITORY}/tree/{revision}',
            f'{_SOURCE_REPOSITORY}/blob/{revision}/COPYRIGHT.txt',
            f'{_SOURCE_REPOSITORY}/blob/{revision}/THIRD_PARTY_NOTICES.txt',
        )
    return (
        _SOURCE_REPOSITORY,
        f'{_SOURCE_REPOSITORY}/blob/main/COPYRIGHT.txt',
        f'{_SOURCE_REPOSITORY}/blob/main/THIRD_PARTY_NOTICES.txt',
    )


def _swiss_ephemeris_version() -> str:
    try:
        return str(astrology.swe_version())
    except Exception:
        return ''


class AboutService:
    """Stateless product and attribution payload builder."""

    def get_about(self) -> dict:
        source_url, license_url, notices_url = _source_links()
        return {
            'brand': _BRAND,
            'version': _release_version(),
            'buildStamp': _build_stamp(),
            'primaryAuthor': _PRIMARY_AUTHOR,
            'primaryContact': _PRIMARY_CONTACT,
            'copyrightYear': _COPYRIGHT_YEAR,
            'taglineKey': 'about.tagline',
            'copyrightKey': 'about.copyright',
            'swissEphemerisKey': 'about.swissEphemerisVersion',
            'swissEphemerisVersion': _swiss_ephemeris_version(),
            'websiteUrl': _WEBSITE_URL,
            'sourceUrl': source_url,
            'licenseUrl': license_url,
            'noticesUrl': notices_url,
            'creditsHeadingKey': 'about.creditsHeading',
            'licenseNameKey': 'about.licenseName',
            'contributorsHeadingKey': 'about.ariesContributorsHeading',
            'contributors': list(_CONTRIBUTORS),
            'morinusCreditsKey': 'about.morinusCredits',
            'morinusCreditKey': 'about.morinusCredit',
            'morinusCredits': [
                {**credit, 'names': list(credit['names'])} for credit in _MORINUS_CREDITS
            ],
        }


about_service = AboutService()
