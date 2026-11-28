# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Lilly's generic perfection judgment: a ledger of testimonies, not a verdict.

``judge(chrt, quesited_house, querent_house=1, context=None)`` walks William
Lilly's general method for "whether a thing demanded will be brought to
perfection" (Christian Astrology I, Ch. XXI, with the Ch. XIX definitions and
the Considerations before Judgment) and returns every testimony it finds,
including the ones that are overruled, each with the reason and the Lilly
passage it rests on.  It exists so a reader can see how a judgment comes
together; the ``summary`` describes how the testimonies stand and is never a
ruling.

Procedure (tiers, no numeric weights beyond Lilly's own fortitude table):

1. significators: lord of the querent house, the Moon as co-significator,
   lord of the quesited house, and planets in either house;
2. paths: direct application (all five aspects), translation, collection,
   mutual reception, and the dwelling of the quesited lord in the querent's
   house with the Moon's transfer;
3. hindrances on each path: refranation, prohibition, frustration, and the
   aspect conditions Lilly attaches to the square and the opposition, each of
   which overrules only that path;
4. quality of the paths that stand (house class, dignity, aspect class);
5. condition of each significator (Lilly's table) and the considerations
   before judgment, which are recorded and never overrule anything.

Every relation is judged in the Lilly pack's own ``[semantics]`` frame
(Regiomontanus with the 5-degree rule, moiety orbs, Lilly dignities, the
``lilly_across_sign`` perfection policy).  Output keys are stable machine
keys; wording belongs to the presentation layer.
"""

from __future__ import annotations

import astrology
import corpus_loader
import corpus_predicates as cp
import corpus_semantics
import horary_rules  # noqa: F401  (registers the horary discipline)
import rule_engine


SCHEMA = 'lilly_perfection_judgment/1'
LILLY_PACK_ID = 'lilly'
HOUSE_FRAME = 'regiomontanus_5deg'
ORB = 6.0
# The shared hindrance predicates default to this allowance; under the Lilly
# moiety policy the moieties decide, so the value only mirrors the predicates.
HINDRANCE_ORB = 8.0
ASPECTS = {
    0.0: 'conjunction', 60.0: 'sextile', 90.0: 'square',
    120.0: 'trine', 180.0: 'opposition',
}
ASPECT_ANGLES = tuple(ASPECTS)
CLASSICAL = (
    astrology.SE_SUN, astrology.SE_MOON, astrology.SE_MERCURY,
    astrology.SE_VENUS, astrology.SE_MARS, astrology.SE_JUPITER,
    astrology.SE_SATURN,
)
MALEFICS = (astrology.SE_MARS, astrology.SE_SATURN)
ANGULAR = frozenset({1, 4, 7, 10})
SUCCEDENT = frozenset({2, 5, 8, 11})
CADENT = frozenset({3, 6, 9, 12})
# Houses Lilly's table of fortitudes counts as debilities (CA I p.115).
ILL_HOUSES = frozenset({6, 8, 12})
ESSENTIAL_DIGNITIES = (
    'domicile', 'exaltation', 'triplicity', 'term', 'face',
    'mutual_reception_domicile', 'mutual_reception_exaltation',
)
ESSENTIAL_DEBILITIES = ('detriment', 'fall', 'peregrine')
SOLAR_FACTORS = ('combust', 'under_beams', 'cazimi')

STATES = (
    'perfection_stands_easy', 'perfection_stands_hard', 'perfection_impeded',
    'no_perfection_found', 'testimonies_conflict', 'not_applicable',
    'unresolved',
)

_VOL1 = 'lilly-ca-vol1.txt'


def _cite(first, last, topic):
    return {'file': _VOL1, 'lines': [first, last], 'topic': topic}


# Every testimony type rests on these passages of CA I (file + line range).
CITES = {
    'querent_significator': _cite(12381, 12382, 'sign_ascending_and_lord'),
    'quesited_significator': _cite(12383, 12385, 'house_of_the_matter'),
    'moon_cosignificator': _cite(12400, 12402, 'moon_co_significator'),
    'tenants': _cite(12376, 12378, 'planet_in_the_ascendant'),
    'turned_houses': _cite(12500, 12509, 'turned_houses'),
    'four_ways': _cite(12414, 12415, 'four_ways_of_perfection'),
    'conjunction': _cite(12422, 12429, 'perfection_by_conjunction'),
    'sextile_trine': _cite(12430, 12433, 'perfection_by_sextile_trine'),
    'square': _cite(12434, 12436, 'perfection_by_square'),
    'opposition': _cite(12436, 12446, 'perfection_by_opposition'),
    'translation': _cite(12447, 12466, 'perfection_by_translation'),
    'translation_definition': _cite(11458, 11467, 'translation_defined'),
    'collection': _cite(12467, 12475, 'perfection_by_collection'),
    'emplacement': _cite(12476, 12494, 'dwelling_in_houses'),
    'separation': _cite(12487, 12494, 'separation_is_privation'),
    'separation_definition': _cite(11401, 11425, 'separation_defined'),
    'prohibition': _cite(11426, 11451, 'prohibition_defined'),
    'combustion_greatest': _cite(11442, 11444, 'bodily_prohibition_combustion'),
    'refranation': _cite(11452, 11457, 'refranation_defined'),
    'frustration': _cite(11500, 11512, 'frustration_defined'),
    'reception': _cite(11474, 11485, 'reception_defined'),
    'peregrine': _cite(11486, 11495, 'peregrine_defined'),
    'combustion': _cite(11521, 11532, 'combustion_defined'),
    'under_beams': _cite(11533, 11534, 'under_sunbeams_defined'),
    'cazimi': _cite(11535, 11538, 'cazimi_defined'),
    'retrograde': _cite(11571, 11573, 'retrograde_stationary_defined'),
    'fortitude_table': _cite(11578, 11687, 'table_of_fortitudes'),
    'considerations': _cite(12309, 12367, 'considerations_before_judgment'),
    'balanced': _cite(12365, 12367, 'equal_testimonies_defer'),
}
# Considerations before judgment, one sub-range per authored Lilly rule.
CAUTION_CITES = {
    'consideration_chart_not_radical': (12310, 12329),
    'consideration_asc_early_degrees': (12330, 12333),
    'consideration_asc_early_exception_unassessed': (12330, 12333),
    'consideration_asc_early_exception_applies': (12330, 12333),
    'consideration_asc_late_degrees': (12334, 12337),
    'consideration_asc_late_exception_unassessed': (12334, 12337),
    'consideration_asc_late_exception_applies': (12334, 12337),
    'consideration_moon_late_any_sign': (12338, 12339),
    'consideration_moon_via_combusta': (12338, 12340),
    'consideration_moon_void': (12341, 12343),
    'consideration_l7_retrograde': (12344, 12348),
    'consideration_l7_artist_exception_unassessed': (12344, 12348),
    'consideration_l7_artist_exception_applies': (12344, 12348),
    'consideration_saturn_in_asc': (12349, 12352),
    'consideration_saturn_in_7th': (12359, 12360),
    'consideration_l1_combust': (12361, 12362),
    'consideration_testimonies_balanced': (12365, 12367),
}

_RANK_ORDER = {'principal': 0, 'secondary': 1}
_KIND_ORDER = {
    'perfection': 0, 'reception': 1, 'impediment': 2, 'condition': 3,
    'caution': 4,
}


def _name(pid):
    return cp.planet_name_from_id(int(pid))


def _num(value):
    return None if value is None else round(float(value), 6)


def _house_class(house):
    if house in ANGULAR:
        return 'angular'
    if house in SUCCEDENT:
        return 'succedent'
    if house in CADENT:
        return 'cadent'
    return None


def _lilly_pack():
    return rule_engine._ensure_packs_loaded().get(LILLY_PACK_ID)


def judge(chrt, quesited_house, querent_house=1, context=None):
    """Return Lilly's perfection ledger for one question (JSON-serialisable).

    ``context`` may carry ``question_kind`` (``'perfection'`` by default;
    any other value records the question as not a perfection question) and
    the considerations' question facts (``early_asc_exception``,
    ``late_asc_exception``, ``matter_concerns_7``).
    """
    pack = _lilly_pack()
    if pack is None:
        return {
            'schema': SCHEMA, 'querent_house': int(querent_house),
            'quesited_house': int(quesited_house), 'significators': {},
            'testimonies': [], 'sections': _empty_sections(),
            'summary': {
                'state': 'unresolved', 'decided_by': [],
                'reason': 'lilly_pack_unavailable', 'cautions_in_force': [],
                'unresolved': [], 'notes': [],
            },
        }
    with cp.semantic_scope(pack.semantic_defaults):
        return _Judgment(
            chrt, int(querent_house), int(quesited_house),
            dict(context or {}), pack,
        ).run()


def _empty_sections():
    return {'for': [], 'against': [], 'overruled': [], 'neutral': [],
            'unresolved': []}


class _Judgment:
    def __init__(self, chrt, querent_house, quesited_house, context, pack):
        self.chrt = chrt
        self.querent_house = querent_house
        self.quesited_house = quesited_house
        self.context = context
        self.pack = pack
        self.testimonies = []
        self._by_id = {}
        self._relations = {}
        self._fortitude = {}
        self.roles = {}
        self.notes = []

    # ── ledger plumbing ────────────────────────────────────────────────

    def add(self, tid, kind, polarity, rank, cite, **fields):
        row = {
            'id': tid, 'kind': kind, 'polarity': polarity, 'rank': rank,
            'route': False, 'standing': 'stands', 'overruled_by': None,
            'reason': None,
            'cite': list(cite) if isinstance(cite, (list, tuple)) else [cite],
        }
        row.update(fields)
        self.testimonies.append(row)
        self._by_id[tid] = row
        return row

    def overrule(self, row, by_id, reason):
        row['standing'] = 'overruled'
        row['overruled_by'] = by_id
        row['reason'] = reason

    def unresolved(self, tid, kind, rank, cite, exc=None, reason=None,
                   **fields):
        extra = {}
        if exc is not None:
            extra['error'] = type(exc).__name__
            extra['detail'] = str(exc)[:200]
        row = self.add(tid, kind, 'neutral', rank, cite, **fields, **extra)
        row['standing'] = 'unresolved'
        row['reason'] = reason or ('exception' if exc else 'unresolved')
        return row

    def role_of(self, pid):
        for role in ('querent_lord', 'quesited_lord', 'moon'):
            if self.roles.get(role) == pid:
                return role
        return _name(pid)

    def bodies(self, *pids):
        return [{'role': self.role_of(pid), 'body': _name(pid)}
                for pid in pids]

    # ── shared primitives (memoised per call) ─────────────────────────

    def relation(self, a, b, directions):
        key = (a, b, directions)
        if key not in self._relations:
            self._relations[key] = cp._body_relation_state(
                self.chrt, a, b, aspects=ASPECT_ANGLES,
                directions=directions, orb=ORB, orb_policy='lilly_moiety',
                aspect_frame='degree',
            )
        return self._relations[key]

    def fortitude(self, pid):
        if pid not in self._fortitude:
            self._fortitude[pid] = cp._lilly_fortitude_event(self.chrt, pid)
        return self._fortitude[pid]

    def house_of(self, pid):
        body = cp._planet(self.chrt, pid)
        if body is None:
            return None
        return cp._house_of_frame(self.chrt, cp._lon(body), HOUSE_FRAME)

    def reception(self, received, receiver):
        return list(cp._reception_levels_of(
            self.chrt, received, receiver, dignity_frame='lilly',
        ))

    # ── 1. significators ──────────────────────────────────────────────

    def significators(self):
        chrt = self.chrt
        lq = cp._lord_of_house(chrt, self.querent_house, HOUSE_FRAME)
        lqd = cp._lord_of_house(chrt, self.quesited_house, HOUSE_FRAME)
        moon = astrology.SE_MOON
        self.roles = {'querent_lord': lq, 'quesited_lord': lqd, 'moon': moon}
        tenants = {}
        for house in sorted({self.querent_house, self.quesited_house}):
            tenants[str(house)] = [
                _name(pid) for pid in CLASSICAL if self.house_of(pid) == house
            ]
        out = {
            'querent_house': self.querent_house,
            'quesited_house': self.quesited_house,
            'querent_lord': None if lq is None else _name(lq),
            'quesited_lord': None if lqd is None else _name(lqd),
            'moon': 'moon',
            'tenants': tenants,
            'house_frame': HOUSE_FRAME,
            'same_lord': lq is not None and lq == lqd,
            'moon_is_querent_lord': lq == moon,
            'moon_is_quesited_lord': lqd == moon,
            'houses': {
                role: self.house_of(pid)
                for role, pid in self.roles.items() if pid is not None
            },
            'cite': [CITES['querent_significator'],
                     CITES['quesited_significator'],
                     CITES['moon_cosignificator'], CITES['tenants'],
                     CITES['turned_houses']],
        }
        return out

    # ── 2-4. direct paths and their hindrances ───────────────────────

    def direct_path(self, a, b, rank):
        ra, rb = self.role_of(a), self.role_of(b)
        tid = f'path.direct.{ra}.{rb}'
        try:
            state = self.relation(a, b, ('applying', 'exact'))
        except Exception as exc:  # recorded, never swallowed
            self.unresolved(tid, 'perfection', rank, CITES['four_ways'], exc,
                            bodies=self.bodies(a, b))
            return
        status = state.get('status')
        if status in ('not_applying', 'not_related', 'phase_mismatch',
                      'not_exact'):
            return
        perfection = dict(state.get('perfection') or {})
        if status not in ('perfects', 'exact_now', 'blocked'):
            self.unresolved(tid, 'perfection', rank, CITES['four_ways'],
                            reason=f'relation_{status}',
                            bodies=self.bodies(a, b))
            return
        angle = float(perfection.get('angle', (state.get('relation') or {})
                                     .get('angle', -1.0)))
        aspect = ASPECTS.get(angle)
        cite_key = {'conjunction': 'conjunction', 'sextile': 'sextile_trine',
                    'trine': 'sextile_trine', 'square': 'square',
                    'opposition': 'opposition'}.get(aspect, 'four_ways')
        row = self.add(
            tid, 'perfection', 'for', rank, CITES[cite_key], route=True,
            route_type='direct', bodies=self.bodies(a, b), aspect=aspect,
            angle=angle,
            applicators=[_name(pid) for pid in
                         perfection.get('applicator_pids') or ()],
            timing=self.timing(perfection, exact_now=status == 'exact_now'),
            houses={ra: self.house_of(a), rb: self.house_of(b)},
            reception={
                f'{rb}_receives_{ra}': self.reception(a, b),
                f'{ra}_receives_{rb}': self.reception(b, a),
            },
        )
        if status == 'blocked':
            self.blocked(row, perfection, a, b, rank)
            return
        self.quality(row, a, b, aspect, rank)
        if status == 'exact_now':
            return
        self.hindrances(row, a, b, aspect, perfection, rank)

    def timing(self, perfection, exact_now=False):
        crossings = []
        for item in tuple(perfection.get('crosses_sign') or ()):
            crossings.append({
                'body': _name(item['pid']),
                'from_sign': item.get('from_sign'),
                'to_sign': item.get('to_sign'),
            })
        return {
            'exact_now': bool(exact_now),
            'days': _num(perfection.get('days', 0.0 if exact_now else None)),
            'exact_jd': _num(perfection.get('exact_jd')),
            'crosses_sign': crossings,
        }

    def blocked(self, row, perfection, a, b, rank):
        reason = perfection.get('stop_reason')
        stopper = perfection.get('blocker_pid')
        ra, rb = self.role_of(a), self.role_of(b)
        if reason == 'station':
            hid = f'hindrance.refranation.{ra}.{rb}'
            self.add(
                hid, 'impediment', 'against', rank, CITES['refranation'],
                hindrance='refranation', bodies=self.bodies(a, b),
                stationing_body=None if stopper is None else _name(stopper),
                days_to_station=_num(perfection.get('days')),
                projected_exact_days=_num(perfection.get('exact_days')),
                hinders=row['id'],
            )
            self.overrule(row, hid, 'refranation')
        else:
            # Only the engine's sign boundary can stop a present application
            # here; Lilly's frame lets it cross, so record it plainly.
            hid = f'hindrance.boundary.{ra}.{rb}'
            self.add(
                hid, 'impediment', 'against', rank, CITES['four_ways'],
                hindrance=str(reason or 'blocked'), bodies=self.bodies(a, b),
                hinders=row['id'],
            )
            self.overrule(row, hid, str(reason or 'blocked'))

    def quality(self, row, a, b, aspect, rank):
        ha, hb = row['houses'].values()
        classes = [_house_class(ha), _house_class(hb)]
        fa, fb = self.fortitude(a), self.fortitude(b)
        if rank == 'secondary':
            # Ch. XXI states its conditions for the principal significators;
            # for the Moon only the aspect class is recorded.
            row['quality'] = ('hard' if aspect in ('square', 'opposition')
                              else 'easy')
            row['quality_basis'] = 'aspect_class_only'
            return
        if aspect == 'conjunction':
            row['house_classes'] = classes
            if 'cadent' in classes:
                row['quality'] = 'hard'
                row['quality_basis'] = 'conjunction_cadent_loss_of_time'
            elif 'succedent' in classes:
                row['quality'] = 'easy'
                row['quality_basis'] = 'conjunction_succedent_not_as_soon'
            else:
                row['quality'] = 'easy'
                row['quality_basis'] = 'conjunction_angular'
            return
        good_houses = not ({ha, hb} & ILL_HOUSES)
        if aspect in ('sextile', 'trine'):
            dignified = (fa.get('essential_total', 0) > 0
                         and fb.get('essential_total', 0) > 0)
            unmet = [key for key, ok in (('good_houses', good_houses),
                                         ('essentially_dignified', dignified))
                     if not ok]
            row['conditions_unmet'] = unmet
            row['quality'] = 'hard' if unmet else 'easy'
            row['quality_basis'] = ('sextile_trine_conditions_unmet'
                                    if unmet else 'sextile_trine_conditions_met')
            return
        if aspect == 'square':
            has_dignity = all(
                any(level in f.get('essential_factors', {})
                    for level in ESSENTIAL_DIGNITIES)
                for f in (fa, fb)
            )
            unmet = [key for key, ok in (('dignity_in_degrees', has_dignity),
                                         ('good_houses', good_houses))
                     if not ok]
            row['conditions_unmet'] = unmet
            row['quality'] = 'hard'
            row['quality_basis'] = 'square'
            if unmet:
                self.condition_overrule(row, a, b, rank, 'square', unmet)
            return
        if aspect == 'opposition':
            mutual_house = ('domicile' in self.reception(a, b)
                            and 'domicile' in self.reception(b, a))
            moon_sep = self.moon_separates_from_quesited()
            unmet = [key for key, ok in (
                ('mutual_reception_by_house', mutual_house),
                ('friendly_houses', good_houses),
                ('moon_separating_from_quesited_lord', moon_sep),
            ) if not ok]
            row['conditions_unmet'] = unmet
            row['quality'] = 'hard'
            row['quality_basis'] = 'opposition_perfects_but_regretted'
            if unmet:
                self.condition_overrule(row, a, b, rank, 'opposition', unmet)

    def moon_separates_from_quesited(self):
        lqd = self.roles.get('quesited_lord')
        moon = astrology.SE_MOON
        if lqd is None or lqd == moon:
            return False
        state = self.relation(moon, lqd, ('separating',))
        return bool(state.get('matched'))

    def condition_overrule(self, row, a, b, rank, aspect, unmet):
        hid = (f'hindrance.{aspect}_conditions.'
               f'{self.role_of(a)}.{self.role_of(b)}')
        self.add(
            hid, 'impediment', 'against', rank, CITES[aspect],
            hindrance=f'{aspect}_conditions_unmet', unmet=list(unmet),
            bodies=self.bodies(a, b), hinders=row['id'],
        )
        if row['standing'] == 'stands':
            self.overrule(row, hid, f'{aspect}_conditions_unmet')

    def hindrances(self, row, a, b, aspect, perfection, rank):
        days = float(perfection.get('days') or 0.0)
        ra, rb = self.role_of(a), self.role_of(b)
        applicators = list(perfection.get('applicator_pids') or ())
        applicant = (applicators[0] if len(applicators) == 1
                     else max((a, b), key=self.abs_speed))
        found = []
        try:
            for item in cp._prohibition_candidates(
                    self.chrt, a, b, days, ASPECT_ANGLES, HINDRANCE_ORB,
                    first_only=False):
                pc = int(item['pid'])
                first, second = item['first'], item['second']
                bodily = (float(first['angle']) == 0.0
                          and float(second['angle']) == 0.0)
                contact_applicant = first if applicant == a else second
                contact_other = second if applicant == a else first
                cite = [CITES['prohibition']]
                if pc == astrology.SE_SUN and bodily:
                    cite.append(CITES['combustion_greatest'])
                if pc in MALEFICS and aspect in ('sextile', 'trine'):
                    cite.append(CITES['sextile_trine'])
                swifter = self.abs_speed(pc) > self.abs_speed(applicant)
                applicant_first = (float(contact_applicant['days'])
                                   < float(contact_other['days']))
                # Both of Lilly's examples (CA I 11436-11450) give the same
                # sequence: a swifter planet overtakes the applicant first,
                # then reaches the other.  Another order of contacts is kept
                # in the ledger as a neutral interposed contact.
                lilly_sequence = swifter and applicant_first
                if lilly_sequence:
                    hid = f'hindrance.prohibition.{ra}.{rb}.{_name(pc)}'
                    found.append((max(float(first['days']),
                                      float(second['days'])), hid))
                    polarity = 'against'
                else:
                    hid = f'contact.interposed.{ra}.{rb}.{_name(pc)}'
                    polarity = 'neutral'
                self.add(
                    hid, 'impediment', polarity, rank, cite,
                    hindrance=('prohibition' if lilly_sequence
                               else 'interposed_contact'),
                    bodies=self.bodies(a, b),
                    interposer=_name(pc),
                    mode='bodily' if bodily else 'by_aspect',
                    interposer_is_malefic=pc in MALEFICS,
                    sun_bodily=pc == astrology.SE_SUN and bodily,
                    applicant=_name(applicant),
                    interposer_swifter_than_applicant=swifter,
                    contacts_applicant_first=applicant_first,
                    contacts=[
                        {'with': self.role_of(a),
                         'aspect': ASPECTS.get(float(first['angle'])),
                         'days': _num(first['days'])},
                        {'with': self.role_of(b),
                         'aspect': ASPECTS.get(float(second['angle'])),
                         'days': _num(second['days'])},
                    ],
                    path_days=_num(days), hinders=row['id'],
                )
            if aspect == 'conjunction':
                ponderous = b if applicant == a else a
                for item in cp._frustration_candidates(
                        self.chrt, applicant, ponderous, days, ASPECT_ANGLES,
                        HINDRANCE_ORB, first_only=False):
                    pc = int(item['pid'])
                    event = item['event']
                    hid = f'hindrance.frustration.{ra}.{rb}.{_name(pc)}'
                    found.append((float(event['days']), hid))
                    self.add(
                        hid, 'impediment', 'against', rank,
                        CITES['frustration'], hindrance='frustration',
                        bodies=self.bodies(a, b), frustrater=_name(pc),
                        swift=_name(applicant), ponderous=_name(ponderous),
                        contact_aspect=ASPECTS.get(float(event['angle'])),
                        contact_days=_num(event['days']),
                        path_days=_num(days), hinders=row['id'],
                    )
        except Exception as exc:  # recorded, never swallowed
            self.unresolved(f'hindrance.unresolved.{ra}.{rb}', 'impediment',
                            rank, CITES['prohibition'], exc,
                            hinders=row['id'])
            return
        if found:
            # The definitions turn on which contact comes first, so the
            # earliest hindrance is the one that stops this path.
            first_hid = min(found)[1]
            hindrance = self._by_id[first_hid]['hindrance']
            # A path already overruled by its aspect conditions keeps that
            # reason; the hindrances stand beside it.
            if row['standing'] == 'stands':
                self.overrule(row, first_hid, hindrance)

    def abs_speed(self, pid):
        body = cp._planet(self.chrt, pid)
        return abs(float(cp._speed(body))) if body is not None else 0.0

    def separation(self, a, b):
        ra, rb = self.role_of(a), self.role_of(b)
        tid = f'impediment.separation.{ra}.{rb}'
        try:
            state = self.relation(a, b, ('separating',))
        except Exception as exc:
            self.unresolved(tid, 'impediment', 'principal',
                            CITES['separation'], exc)
            return
        if not state.get('matched'):
            return
        relation = state.get('relation') or {}
        self.add(
            tid, 'impediment', 'against', 'principal',
            [CITES['separation'], CITES['separation_definition']],
            bodies=self.bodies(a, b),
            aspect=ASPECTS.get(float(relation.get('angle', -1.0))),
        )

    # ── third-party routes ────────────────────────────────────────────

    def translations(self, lq, lqd):
        principals_separating = self.principals_separating_soft(lq, lqd)
        for pid in CLASSICAL:
            if pid in (lq, lqd):
                continue
            for received in (True, False):
                try:
                    witness = cp._translation_witness(
                        self.chrt, principal_pids=(lq, lqd),
                        principal_labels=('querent_lord', 'quesited_lord'),
                        translator=_name(pid), aspects=ASPECT_ANGLES,
                        reception_levels=('domicile', 'triplicity', 'term'),
                        require_reception=received, direction='either',
                        orb=ORB,
                    )
                except Exception as exc:
                    self.unresolved(f'path.translation.{_name(pid)}',
                                    'perfection', 'principal',
                                    CITES['translation'], exc)
                    break
                if witness is None:
                    continue
                target = witness['target_event']
                common = dict(
                    bodies=self.bodies(lq, lqd), translator=_name(pid),
                    translator_role=self.role_of(pid),
                    from_role=self.role_of(witness['first_lord']),
                    to_role=self.role_of(witness['second_lord']),
                    separating_aspect=ASPECTS.get(
                        float(witness['separating_angle'])),
                    target_aspect=ASPECTS.get(float(target['angle'])),
                    reception_levels=list(witness['reception_levels']),
                    principals_separated_from_soft_aspect=(
                        principals_separating),
                    timing=self.timing(target),
                )
                if received:
                    self.add(
                        f'path.translation.{_name(pid)}', 'perfection', 'for',
                        'principal', CITES['translation'], route=True,
                        route_type='translation', quality='unqualified',
                        quality_basis='translation_text_unqualified',
                        **common,
                    )
                else:
                    # Ch. XIX defines translation without reception; Ch. XXI
                    # (the perfection chapter) asks for it.  Both stand side
                    # by side; only the received form is a route.
                    self.add(
                        f'path.translation_unreceived.{_name(pid)}',
                        'perfection', 'for', 'principal',
                        [CITES['translation_definition'],
                         CITES['translation']],
                        route_type='translation_unreceived', **common,
                    )
                break

    def principals_separating_soft(self, lq, lqd):
        state = self.relation(lq, lqd, ('separating',))
        if not state.get('matched'):
            return False
        angle = float((state.get('relation') or {}).get('angle', -1.0))
        return angle in (0.0, 60.0, 120.0)

    def collection(self, lq, lqd):
        try:
            witness = cp._collection_witness(
                self.chrt, principal_pids=(lq, lqd),
                principal_labels=('querent_lord', 'quesited_lord'),
                aspects=ASPECT_ANGLES, require_reception=True, orb=ORB,
            )
        except Exception as exc:
            self.unresolved('path.collection', 'perfection', 'principal',
                            CITES['collection'], exc)
            return
        if witness is None:
            return
        collector = witness['collector']
        self.add(
            f'path.collection.{_name(collector)}', 'perfection', 'for',
            'principal', CITES['collection'], route=True,
            route_type='collection', quality='unqualified',
            quality_basis='collection_text_unqualified',
            bodies=self.bodies(lq, lqd), collector=_name(collector),
            aspects={
                'querent_lord': ASPECTS.get(float(witness['event_a']['angle'])),
                'quesited_lord': ASPECTS.get(
                    float(witness['event_b']['angle'])),
            },
            reception={
                'querent_lord_receives_collector': list(witness['reception_a']),
                'quesited_lord_receives_collector': list(
                    witness['reception_b']),
            },
            timing={
                'querent_lord_days': _num(witness['event_a'].get('days')),
                'quesited_lord_days': _num(witness['event_b'].get('days')),
            },
        )

    def receptions(self, lq, lqd):
        moon = astrology.SE_MOON
        pairs = [(lq, lqd, 'principal')]
        if moon not in (lq, lqd):
            pairs.append((moon, lqd, 'secondary'))
        for a, b, rank in pairs:
            ra, rb = self.role_of(a), self.role_of(b)
            a_by_b = self.reception(a, b)
            b_by_a = self.reception(b, a)
            for receiver, received, levels in ((b, a, a_by_b), (a, b, b_by_a)):
                if levels:
                    self.add(
                        f'reception.{self.role_of(receiver)}_receives_'
                        f'{self.role_of(received)}', 'reception', 'for', rank,
                        CITES['reception'],
                        bodies=self.bodies(receiver, received),
                        levels=list(levels),
                    )
            if a_by_b and b_by_a:
                self.add(
                    f'reception.mutual.{ra}.{rb}', 'reception', 'for', rank,
                    CITES['reception'], route=rank == 'principal',
                    route_type='mutual_reception', quality='easy',
                    quality_basis='mutual_reception_without_great_trouble',
                    bodies=self.bodies(a, b),
                    levels={f'{rb}_receives_{ra}': list(a_by_b),
                            f'{ra}_receives_{rb}': list(b_by_a)},
                )

    def emplacement(self, lq, lqd):
        if self.house_of(lqd) != self.querent_house:
            return
        tid = 'emplacement.quesited_lord_in_querent_house'
        self.add(
            tid, 'perfection', 'neutral', 'principal', CITES['emplacement'],
            bodies=self.bodies(lqd), house=self.querent_house,
            lilly_note='holds_not_alone',
        )
        if astrology.SE_MOON in (lq, lqd):
            return
        try:
            witness = cp._translation_witness(
                self.chrt, principal_pids=(lqd, lq),
                principal_labels=('quesited_lord', 'querent_lord'),
                translator='moon', aspects=ASPECT_ANGLES,
                require_reception=False, direction='from_to', orb=ORB,
            )
        except Exception as exc:
            self.unresolved('path.emplacement_moon_transfer', 'perfection',
                            'principal', CITES['emplacement'], exc)
            return
        if witness is None:
            return
        target = witness['target_event']
        self.add(
            'path.emplacement_moon_transfer', 'perfection', 'for',
            'principal', CITES['emplacement'], route=True,
            route_type='emplacement_moon_transfer', quality='unqualified',
            quality_basis='emplacement_with_moon_transfer',
            bodies=self.bodies(lqd, lq), supports=tid,
            separating_aspect=ASPECTS.get(float(witness['separating_angle'])),
            target_aspect=ASPECTS.get(float(target['angle'])),
            timing=self.timing(target),
        )

    # ── 5. condition and considerations ───────────────────────────────

    def conditions(self):
        seen = set()
        for role in ('querent_lord', 'moon', 'quesited_lord'):
            pid = self.roles.get(role)
            if pid is None or pid in seen:
                continue
            seen.add(pid)
            self.condition_of(pid)

    def condition_of(self, pid):
        role = self.role_of(pid)
        try:
            event = self.fortitude(pid)
        except Exception as exc:
            self.unresolved(f'condition.{role}.net', 'condition', 'secondary',
                            CITES['fortitude_table'], exc)
            return
        essential = dict(event.get('essential_factors') or {})
        accidental = dict(event.get('accidental_factors') or {})
        net = int(event.get('net', 0))
        row = self.add(
            f'condition.{role}.net', 'condition',
            'for' if net > 0 else 'against' if net < 0 else 'neutral',
            'secondary', CITES['fortitude_table'], bodies=self.bodies(pid),
            net=net, essential_total=int(event.get('essential_total', 0)),
            accidental_total=int(event.get('accidental_total', 0)),
            essential_factors=essential, accidental_factors=accidental,
            strength=abs(net), complete=bool(event.get('complete')),
        )
        if not event.get('complete'):
            row['standing'] = 'unresolved'
            row['reason'] = 'fortitude_incomplete'
        for factor in ESSENTIAL_DIGNITIES + ESSENTIAL_DEBILITIES:
            if factor in essential:
                points = int(essential[factor])
                cite = [CITES['fortitude_table']]
                if factor == 'peregrine':
                    cite.append(CITES['peregrine'])
                self.add(
                    f'condition.{role}.{factor}', 'condition',
                    'for' if points > 0 else 'against', 'secondary', cite,
                    bodies=self.bodies(pid), factor=factor, points=points,
                    strength=abs(points),
                )
        for factor in ('retrograde',) + SOLAR_FACTORS:
            if factor in accidental:
                points = int(accidental[factor])
                cite_key = 'combustion' if factor == 'combust' else (
                    factor if factor in CITES else 'retrograde')
                self.add(
                    f'condition.{role}.{factor}', 'condition',
                    'for' if points > 0 else 'against', 'secondary',
                    [CITES['fortitude_table'], CITES[cite_key]],
                    bodies=self.bodies(pid), factor=factor, points=points,
                    strength=abs(points),
                )
        motion = event.get('motion') or {}
        if motion.get('stationary'):
            self.add(f'condition.{role}.stationary', 'condition', 'neutral',
                     'secondary', CITES['retrograde'],
                     bodies=self.bodies(pid), factor='stationary')
        house = self.house_of(pid)
        house_class = _house_class(house)
        if house_class in ('angular', 'cadent'):
            # Ch. XXI: in an angle without let; in cadent houses with loss of
            # time.  The table's own house points sit in the net testimony.
            self.add(
                f'condition.{role}.{house_class}', 'condition',
                'for' if house_class == 'angular' else 'against',
                'secondary', [CITES['conjunction'], CITES['fortitude_table']],
                bodies=self.bodies(pid), factor=house_class, house=house,
                points=accidental.get(f'house_{house}'),
                strength=abs(int(accidental.get(f'house_{house}', 0))),
            )

    def cautions(self):
        rules = self.pack.rules.get(('horary', 'considerations'), [])
        context = {
            'querent_house': self.querent_house,
            'quesited_house': self.quesited_house,
        }
        if 7 in (self.querent_house, self.quesited_house):
            context['matter_concerns_7'] = 'yes'
        for key in ('early_asc_exception', 'late_asc_exception',
                    'matter_concerns_7'):
            if key in self.context:
                context[key] = self.context[key]
        packs = {LILLY_PACK_ID: self.pack}
        core = rule_engine.question_context_fields('horary', 'considerations')
        for rule in rules:
            data = rule.data
            rule_id = str(data.get('id') or '')
            if (not rule_id.startswith('consideration_')
                    or data.get('kind') not in ('predicate_verdict',
                                                'predicate_condition')):
                continue
            lines = CAUTION_CITES.get(rule_id, (12309, 12367))
            cite = _cite(lines[0], lines[1], 'considerations_before_judgment')
            tid = f'caution.{rule_id}'
            try:
                fired = self.rule_fires(rule, packs, context, core)
            except Exception as exc:
                self.unresolved(tid, 'caution', 'secondary', cite, exc)
                continue
            if not fired:
                continue
            status = str(data.get('status') or 'caution')
            self.add(
                tid, 'caution',
                'against' if status in ('caution', 'avoid') else 'neutral',
                'secondary', cite, rule_id=rule_id, rule_status=status,
                overrules=False,
            )

    def rule_fires(self, rule, packs, context, core):
        data = rule.data
        rule_context = corpus_loader._rule_evaluation_context(
            packs, 'horary', 'considerations', rule, context, {}, core,
        )
        args = corpus_semantics.resolve_predicate_args(
            data.get('args') or {}, None, rule.semantic_defaults,
        )
        rule_context['_corpus_semantics'] = {
            field: args[field]
            for field in (*corpus_semantics.SEMANTIC_FIELDS,
                          *corpus_semantics.SOURCE_DOCTRINE_FIELDS)
            if field in args
        }
        fn = cp.PREDICATES[data['predicate']]
        with cp.semantic_scope(args, rule_context, root=True):
            return bool(fn(self.chrt, **{**args, 'context': rule_context}))

    # ── assembly ──────────────────────────────────────────────────────

    def run(self):
        sig = self.significators()
        lq, lqd = self.roles['querent_lord'], self.roles['quesited_lord']
        moon = astrology.SE_MOON
        question_kind = str(self.context.get('question_kind') or 'perfection')
        if lq is None or lqd is None:
            self.unresolved('significators.unresolved', 'condition',
                            'principal', CITES['quesited_significator'],
                            reason='lord_unresolved')
        elif lq == lqd:
            self.add('significators.same_lord', 'condition', 'neutral',
                     'principal', [CITES['querent_significator'],
                                   CITES['quesited_significator']],
                     bodies=self.bodies(lq), lilly_note='text_silent')
            if moon != lq:
                self.direct_path(moon, lqd, 'secondary')
            self.conditions()
        else:
            self.direct_path(lq, lqd, 'principal')
            if not any(t['id'].startswith('path.direct.') for t in
                       self.testimonies):
                self.separation(lq, lqd)
            if moon not in (lq, lqd):
                self.direct_path(moon, lqd, 'secondary')
            self.translations(lq, lqd)
            self.collection(lq, lqd)
            self.receptions(lq, lqd)
            self.emplacement(lq, lqd)
            if not any(t['route'] or (t['standing'] == 'unresolved'
                                      and t['id'].startswith('path.'))
                       for t in self.testimonies):
                self.add('path.none', 'impediment', 'against', 'principal',
                         [CITES['four_ways'], CITES['separation']])
            self.conditions()
        self.cautions()
        summary = self.summary(question_kind)
        return {
            'schema': SCHEMA,
            'frame': dict(self.pack.semantic_defaults),
            'querent_house': self.querent_house,
            'quesited_house': self.quesited_house,
            'question_kind': question_kind,
            'significators': sig,
            'testimonies': self.testimonies,
            'sections': self.sections(),
            'summary': summary,
        }

    def sections(self):
        def key(row):
            return (_RANK_ORDER.get(row['rank'], 9),
                    _KIND_ORDER.get(row['kind'], 9),
                    0 if row.get('route') else 1,
                    0 if row.get('quality') in ('easy', 'unqualified') else 1,
                    -int(row.get('strength') or 0), row['id'])
        rows = sorted(self.testimonies, key=key)
        out = _empty_sections()
        for row in rows:
            if row['standing'] == 'overruled':
                out['overruled'].append({
                    'id': row['id'], 'overruled_by': row['overruled_by'],
                    'reason': row['reason'],
                })
            elif row['standing'] == 'unresolved':
                out['unresolved'].append(row['id'])
            elif row['polarity'] in ('for', 'against'):
                out[row['polarity']].append(row['id'])
            else:
                out['neutral'].append(row['id'])
        return out

    def summary(self, question_kind):
        rows = self.testimonies
        cautions = [t['id'] for t in rows
                    if t['kind'] == 'caution' and t['polarity'] == 'against'
                    and t['standing'] == 'stands']
        unresolved = [t['id'] for t in rows if t['standing'] == 'unresolved']
        base = {'cautions_in_force': cautions, 'unresolved': unresolved,
                'notes': self.notes}
        if question_kind != 'perfection':
            return {**base, 'state': 'not_applicable', 'decided_by': [],
                    'reason': 'not_a_perfection_question'}
        if 'significators.same_lord' in self._by_id:
            return {**base, 'state': 'not_applicable',
                    'decided_by': ['significators.same_lord'],
                    'reason': 'querent_and_quesited_share_lord'}
        if 'significators.unresolved' in self._by_id:
            return {**base, 'state': 'unresolved',
                    'decided_by': ['significators.unresolved'],
                    'reason': 'lord_unresolved'}
        routes = [t for t in rows if t['route']]
        standing = [t for t in routes if t['standing'] == 'stands']
        route_unresolved = [
            t['id'] for t in rows if t['standing'] == 'unresolved'
            and t['id'].startswith(('path.', 'hindrance.'))
        ]
        if not standing:
            if route_unresolved:
                return {**base, 'state': 'unresolved',
                        'decided_by': route_unresolved,
                        'reason': 'path_unresolved'}
            if routes:
                return {**base, 'state': 'perfection_impeded',
                        'decided_by': sorted({t['overruled_by']
                                              for t in routes}),
                        'reason': 'every_path_overruled'}
            decided = [t['id'] for t in rows
                       if t['id'] == 'path.none'
                       or t['id'].startswith('impediment.separation.')]
            return {**base, 'state': 'no_perfection_found',
                    'decided_by': decided, 'reason': 'no_path'}
        overruled_direct = [t for t in routes if t['standing'] == 'overruled']
        if any(t['route_type'] == 'mutual_reception' for t in standing) and \
                overruled_direct:
            self.notes.append('mutual_reception_stands_where_aspects_deny')
        principal = [t for t in standing if t['rank'] == 'principal']
        if principal:
            easy = [t['id'] for t in principal
                    if t.get('quality') in ('easy', 'unqualified')]
            if easy:
                return {**base, 'state': 'perfection_stands_easy',
                        'decided_by': easy, 'reason': 'principal_path_easy'}
            return {**base, 'state': 'perfection_stands_hard',
                    'decided_by': [t['id'] for t in principal],
                    'reason': 'principal_path_hard'}
        secondary = [t['id'] for t in standing]
        principal_against = [
            t['id'] for t in rows
            if t['standing'] == 'stands' and t['polarity'] == 'against'
            and t['rank'] == 'principal' and t['kind'] == 'impediment'
        ]
        if principal_against:
            # Lilly does not order the Moon's own application against a
            # hindrance or separation of the principal significators.
            return {**base, 'state': 'testimonies_conflict',
                    'decided_by': secondary + principal_against,
                    'reason': 'moon_route_against_principal_impediment'}
        return {**base, 'state': 'perfection_stands_hard',
                'decided_by': secondary, 'reason': 'moon_route_only'}
