# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Reading and writing lot lists: settings, export files, and the old format.

The old format (Morinus rows and its JSON export) numbered every formula term
0-43 and referred to other lots by row number, by name, or by copying their
formula. ``read`` turns any stored list into the dicts ``lots`` uses; nothing
else in the app reads the old format.
"""
import chart_points
import lots

MAX_LOTS = 359  # the old editor's limit, counting Fortune as one more row

_OLD_CUSPS = ('ASC', 'HC2', 'HC3', 'IC', 'HC5', 'HC6', 'DESC', 'HC8', 'HC9', 'MC', 'HC11', 'HC12')
_OLD_PLANETS = ('SUN', 'MOON', 'MERCURY', 'VENUS', 'MARS', 'JUPITER', 'SATURN')
# Old term number -> (old export name, term). 'degree' and 'lot' take their
# value from the formula's reference slot.
_OLD_TERMS = (
	[(name, chart_points.cusp_id(n + 1)) for n, name in enumerate(_OLD_CUSPS)]
	+ [(name, 'planet:' + name.lower()) for name in _OLD_PLANETS]
	+ [(name + '!', 'ruler:' + chart_points.cusp_id(n + 1)) for n, name in enumerate(_OLD_CUSPS)]
	+ [('LOF', 'point:lof'), ('LOF!', 'ruler:point:lof'), ('SYZ', 'point:syzygy'),
	   ('SYZ!', 'ruler:point:syzygy'), ('DEG', 'degree'), ('DEG!', 'ruler:degree'),
	   ('RE', 'lot'), ('RE!', 'ruler:lot'), ('ASC_NODE', 'planet:asc_node'),
	   ('DESC_NODE', 'planet:desc_node'), ('URANUS', 'planet:uranus'),
	   ('NEPTUNE', 'planet:neptune'), ('PLUTO', 'planet:pluto')]
)
_OLD_CODE_BY_NAME = {name: code for code, (name, _term) in enumerate(_OLD_TERMS)}


def read(stored):
	"""Settings dicts for any stored lot list (new dicts or old rows)."""
	stored = list(stored or ())
	if all(isinstance(item, dict) for item in stored):
		return [lots.from_json(item).to_json() for item in stored]
	return [lot.to_json() for lot in _OldList(stored).lots()]


def export(stored):
	return [lots.from_json(item).to_json() for item in stored or ()]


def import_file(data, existing):
	"""Lots from an export file (new or old format) to add to *existing*.

	Returns (new settings dicts, added, skipped, unresolved): a lot whose
	name is taken or whose formula cannot be read is skipped; a reference to a
	lot that exists nowhere is counted unresolved.
	"""
	if not isinstance(data, list):
		raise ValueError('Invalid format: expected a JSON array.')
	existing = [lots.from_json(item) for item in existing or ()]
	names = {lot.name for lot in existing}
	if any(isinstance(item, dict) and _is_old_export(item) for item in data):
		rows = [row for row in (_old_export_row(item) for item in data) if row is not None]
		skipped = len(data) - len(rows)
		candidates = [lot for lot in _OldList(rows).lots(known_names=names)]
	else:
		candidates, skipped = [], 0
		for item in data:
			try:
				candidates.append(lots.from_json(item))
			except (TypeError, ValueError):
				skipped += 1
	added = []
	for lot in candidates:
		if lot.name in names or len(existing) + len(added) >= MAX_LOTS:
			skipped += 1
			continue
		names.add(lot.name)
		added.append(lot)
	unresolved = sum(
		1 for lot in added for kind in lots.FORMULA_KINDS for term in (getattr(lot, kind) or ())
		if _referenced_lot(term) not in (None, *names)
	)
	return [lot.to_json() for lot in added], len(added), skipped, unresolved


def _referenced_lot(term):
	while term.startswith('ruler:'):
		term = term[6:]
	return term[4:] if term.startswith('lot:') else None


def _is_old_export(item):
	return any(isinstance(term, int) or (isinstance(term, str) and ':' not in term)
	           for term in item.get('formula') or ())


def _old_export_row(item):
	"""One old export entry as an old settings row, or None when unreadable."""
	try:
		codes = [_old_code(term) for term in item['formula']]
		row = [str(item['name']).strip(), codes, bool(item.get('diurnal', False)),
		       [_old_ref(ref) for ref in item.get('refdeg') or (0, 0, 0)],
		       bool(item.get('active', True)), bool(item.get('gendered', False)), None, None, None, None]
		for slot, formula_key, refs_key in ((6, 'female_formula', 'female_refdeg'),
		                                    (8, 'nocturnal_formula', 'nocturnal_refdeg')):
			if isinstance(item.get(formula_key), list):
				row[slot] = [_old_code(term) for term in item[formula_key]]
				row[slot + 1] = [_old_ref(ref) for ref in item.get(refs_key) or (0, 0, 0)]
	except (KeyError, TypeError, ValueError):
		return None
	if not row[0] or len(codes) != 3:
		return None
	return row


def _old_code(term):
	code = term if isinstance(term, int) else _OLD_CODE_BY_NAME[term]
	if not 0 <= code < len(_OLD_TERMS):
		raise ValueError(term)
	return code


def _old_ref(ref):
	if isinstance(ref, dict):
		return [_old_code(term) for term in ref.get('formula') or ()] + [
			[_old_ref(sub) for sub in ref.get('refdeg') or (0, 0, 0)]]
	return ref if isinstance(ref, (str, list, tuple)) else int(ref or 0)


class _OldList:
	"""Old settings rows, read into LotDefs.

	Row layout: name, formula, by-day flag, reference slots, active, female
	swap, female formula and slots, night formula and slots. The oldest rows
	are (name, formula, slots, by-day flag).
	"""

	def __init__(self, rows):
		self.rows = [self._fields(row) for row in rows]
		self.extra = []

	@staticmethod
	def _fields(row):
		row = list(row)
		if len(row) >= 4 and isinstance(row[3], bool) and isinstance(row[2], (list, tuple)):
			row = [row[0], row[1], row[3], row[2]]
		row += [None] * (10 - len(row))
		name, codes, by_day, refs, active, female_swap, f_codes, f_refs, n_codes, n_refs = row[:10]
		return {
			'name': str(name),
			'formula': (_pack(codes, refs)),
			'female': _pack(f_codes, f_refs) if _triple(f_codes) else None,
			'night': _pack(n_codes, n_refs) if _triple(n_codes) else None,
			'byDay': bool(by_day),
			'active': True if active is None else bool(active),
			'femaleSwap': bool(female_swap),
		}

	def lots(self, known_names=()):
		self.known = set(known_names) | {row['name'] for row in self.rows}
		result = []
		for row in self.rows:
			result.append(lots.LotDef(
				name=row['name'],
				formula=self._terms(row['formula'], row['name']),
				night=self._terms(row['night'], row['name']) if row['night'] else None,
				female=self._terms(row['female'], row['name']) if row['female'] else None,
				reverse_at_night=row['byDay'] and not row['night'],
				reverse_for_female=row['femaleSwap'] and not row['female'],
				active=row['active'],
			))
		return result + self.extra

	def _terms(self, pack, owner):
		codes, refs = pack
		return tuple(self._term(code, ref, owner) for code, ref in zip(codes, refs))

	def _term(self, code, ref, owner):
		term = _OLD_TERMS[code][1]
		ruled = term.startswith('ruler:')
		base = term[6:] if ruled else term
		if base == 'degree':
			base = 'degree:%d' % (int(ref) % 360)
		elif base == 'lot':
			base = self._reference(ref, owner)
		return 'ruler:' + base if ruled else base

	def _reference(self, ref, owner):
		if isinstance(ref, str):
			return 'lot:' + ref
		if isinstance(ref, tuple):
			for row in self.rows:
				if ref in (row['formula'], row['night']):
					return 'lot:' + row['name']
			codes, refs = ref
			if codes[1] == codes[2] and refs[1] == refs[2]:
				return self._term(codes[0], refs[0], owner)  # A + B − B is A
			return 'lot:' + self._helper(ref, owner)
		number = int(ref)
		if 0 < number <= len(self.rows):
			return 'lot:' + self.rows[number - 1]['name']
		return 'point:lof'  # row 0 was Fortune

	def _helper(self, pack, owner):
		"""A formula copied into another lot becomes a lot of its own."""
		name = '%s (part)' % owner
		while name in self.known:
			name += "'"
		self.known.add(name)
		self.extra.append(lots.LotDef(name=name, formula=self._terms(pack, name), active=False))
		return name


def _triple(value):
	return isinstance(value, (list, tuple)) and len(value) >= 3


def _pack(codes, refs):
	"""Comparable (codes, slots) of one old formula, nested copies included."""
	codes = tuple(int(code) for code in list(codes)[:3])
	refs = list(refs) if isinstance(refs, (list, tuple)) else [0, 0, 0]
	refs = (refs + [0, 0, 0])[:3]
	return codes, tuple(_pack_ref(ref) for ref in refs)


def _pack_ref(ref):
	if isinstance(ref, str):
		return ref
	if isinstance(ref, (list, tuple)):
		if len(ref) < 3:
			return 0
		return _pack(ref[:3], ref[3] if len(ref) > 3 else (0, 0, 0))
	try:
		return int(ref)
	except (TypeError, ValueError):
		return 0
