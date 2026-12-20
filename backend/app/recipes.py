"""Dish-level analysis and conservative recovery of older, flat recipe cards."""
import hashlib
import json
import re

_SPICE = re.compile(
    r'\b(?:salt|peppercorns?|(?:white|black|ground|sichuan) pepper|sugar|soy sauce|sauce|vinegar|oil|'
    r'wine|spices?|chili powder|cinnamon|paprika|star anise|msg|bouillon|essence|pepper flakes|cumin|'
    r'bay leaves|doubanjiang|seasoning|honey|syrup)\b|盐|食用油|酱油|生抽|老抽|料酒|蚝油|胡椒|白糖|味精|醋|八角|香油', re.I)


def _text(value):
    return value.strip() if isinstance(value, str) else ''


def _list(values):
    if isinstance(values, str):
        values = re.split(r'[;\n；]+', values)
    return list(dict.fromkeys(v.strip() for v in values if _text(v))) if isinstance(values, list) else []


def structured(fields):
    """Each named dish owns its quantities. Preserve first-seen order across video chunks."""
    rows = fields.get('recipes')
    grouped = {}
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict) or not (name := _text(row.get('dish'))):
            continue
        dst = grouped.setdefault(name.casefold(), {'dish': name, 'total_time': ''})
        dst['total_time'] = dst['total_time'] or _text(row.get('total_time'))
        for key in ('ingredients', 'seasonings', 'steps'):
            dst[key] = _list(dst.get(key, []) + _list(row.get(key)))
    return list(grouped.values())


def merge_parts(parts):
    rows = []
    for part in parts:
        if part.get('type') != 'recipe':
            continue
        fields = part.get('type_fields') or {}
        if explicit := structured(fields):
            rows.extend(explicit)
        elif _text(fields.get('dish')) and ';' not in fields['dish']:
            rows.append(fields)
    return structured({'recipes': rows})


def _terms(text):
    return set(re.findall(r'[a-z]{3,}', text.lower())) - {'with', 'the', 'and', 'for', 'fried', 'stir'}


def _chapters(entries):
    # Some old analyses repeat a chapter at a video chunk boundary. Only join
    # adjacent near-identical titles with corroboration in the original script.
    out = []
    for e in entries:
        alias = _text(e.get('fields', {}).get('original_name'))
        if out and alias and e.get('start_s') is not None and out[-1].get('start_s') is not None:
            prev = out[-1]
            old = _text(prev.get('fields', {}).get('original_name'))
            overlap = _terms(e['name']) & _terms(prev['name'])
            if (old and 0 <= e['start_s'] - prev['start_s'] <= 16 and len(overlap) >= 2
                    and (old in alias or alias in old or
                         (len(old) >= 4 and old[-3:] == alias[-3:] and _terms(prev['name']) <= _terms(e['name'])))):
                continue
        out.append(e)
    return out


def _ingredients(pool, evidence):
    # Never copy the collection's amounts or modifiers onto another dish.
    # Use a label only if that food appears in this chapter's own evidence.
    result = {}
    for item in pool:
        for token in re.split(r'[,/、，]', item):
            name = re.sub(r'\([^)]*\)|（[^）]*）', '', token).strip().lower()
            name = re.sub(r'^(?:(?:ripe|fresh|live|whole|regular|chopped|diced|minced|sliced|boiling|'
                          r'cooking|toasted|shanghai|dried|finely|plain|ground|lean|white(?= rice)|pork(?= spare ribs))\s+)+', '', name)
            if not name or re.search(r'\d|^(.|slices|powder|minced|chopped|sliced)$', name):
                continue
            name = re.sub(r' slices$', '', name)
            if name == 'rice' and not re.search(r'\brice\b(?! wine| vinegar)', evidence, re.I):
                continue
            if name in ('potatoes', 'potato') and not re.search(r'(?<!sweet )\bpotato(?:es)?\b', evidence, re.I):
                continue
            if re.search('[a-z]', name):
                if name in ('crucian carp', 'green peppers', 'minced pork') and name not in evidence.lower():
                    name = name.split()[-1]
                stem = re.sub(r'oes$', 'o', name) if name.endswith('oes') else name.rstrip('s')
                if not stem or not re.search(r'\b' + re.escape(stem) + r'(?:s|es)?\b', evidence, re.I):
                    continue
            elif name not in evidence:
                continue
            result.setdefault(name, 'MSG' if name == 'msg' else name.capitalize())
    return [label for key, label in result.items() if not any(
        other.endswith(' ' + key) or other in (key + ' belly', key + ' powder')
        for other in result if other != key)]


def _legacy(fields, chapters, points):
    pool = _list(fields.get('ingredients')) + _list(fields.get('seasonings'))
    boundaries = [e.get('start_s') for e in chapters]
    # An entry may identify a dish a few seconds after its preparation begins.
    # Move a boundary only across a clear gap with evidence naming the new subject.
    for i, entry in enumerate(chapters):
        start = boundaries[i]
        if not i or start is None or boundaries[i - 1] is None:
            continue
        near = [p for p in points if p.get('start_s') is not None and boundaries[i - 1] <= p['start_s'] < start]
        for j in range(1, len(near)):
            if (start - near[j]['start_s'] <= 15 and near[j]['start_s'] - near[j - 1]['start_s'] >= 32
                    and any(_terms(entry['name']) & _terms(p.get('text') or '') for p in near[j:])):
                boundaries[i] = near[j]['start_s']
                break
    for i, e in enumerate(chapters):
        start = boundaries[i]
        end = boundaries[i + 1] if i + 1 < len(chapters) else float('inf')
        attrs = e.get('fields') or {}
        steps = _list(attrs.get('steps'))
        timed = []
        if start is not None and end is not None and not any(
                other is not e and other.get('start_s') == start for other in chapters):
            timed = [_text(p['text']) for p in points if p.get('start_s') is not None
                     and start <= p['start_s'] < end and _text(p.get('text'))]
        content = ' '.join([e['name'], *steps, *timed])
        if len(timed) > len(steps):
            steps = timed
        quantities = _text(attrs.get('quantities'))
        named = _list(re.split(r',\s+(?![^()]*\))', quantities)) if quantities else []
        if len(named) < 2 or any(not re.search(r'[a-zA-Z\u3400-\u9fff]', n) for n in named):
            named = []
        yield {'dish': e['name'], 'ingredients': _list(attrs.get('ingredients')) or named or _ingredients(pool, content),
               'seasonings': _list(attrs.get('seasonings')), 'steps': steps, 'total_time': ''}, e


def annotate(card):
    if card.get('type') != 'recipe' or card.get('title_only') or card.get('status') not in ('done', 'partial'):
        return
    fields = card['type_fields']
    entries = _chapters([e for e in card['entries'] if e['kind'] == 'recipe'])
    explicit = structured(fields)
    inferred = not explicit and len(entries) > 1
    if explicit:
        pairs = [(r, next((e for e in entries if e['name'].casefold() == r['dish'].casefold()), {}))
                 for r in explicit]
    elif inferred:
        pairs = list(_legacy(fields, entries, card['key_points']))
    else:
        if ';' in _text(fields.get('dish')):
            return  # pooled legacy notes with no usable dish boundaries
        pairs = [(fields, entries[0] if entries else {})]
    dishes = []
    for row, entry in pairs:
        spices = _list(row.get('seasonings'))
        prep = _list(row.get('ingredients'))
        steps = _list(row.get('steps'))
        if len(pairs) == 1 and not (prep or spices or steps):
            continue
        image = entry.get('frame_url')
        if not image and len(pairs) == 1 and card.get('frames'):
            image = card['frames'][0]['url']
        if not image and entry.get('start_s') is not None:
            words = _terms(entry['name'])
            # A thumbnail needs both the chapter window and a matching subject.
            end = next((e['start_s'] for e in entries if e.get('start_s') is not None
                        and e['start_s'] > entry['start_s']), float('inf'))
            image = next((f['url'] for f in card.get('frames', []) if f.get('start_s') is not None
                          and entry['start_s'] <= f['start_s'] < end
                          and len(words & _terms(f.get('caption') or '')) >= 2), None)
        dishes.append({
            'image': image,
            'dish': _text(row.get('dish')) or entry.get('name') or card['title'],
            'original': _text(entry.get('fields', {}).get('original_name')),
            'entry_id': entry.get('id'), 'time': entry.get('t'),
            'total_time': _text(row.get('total_time')), 'inferred': inferred,
            'prep': [{'text': v, 'seasoning': v in spices or (not explicit and bool(_SPICE.search(v)))}
                     for v in dict.fromkeys(prep + spices)],
            'steps': steps,
        })
    if dishes:
        card['recipes'] = dishes
        data = json.dumps([card['source_version'], dishes], sort_keys=True, ensure_ascii=False)
        card['recipe_version'] = hashlib.sha256(data.encode()).hexdigest()[:24]


def allowed_keys(card):
    keys = set()
    for i, dish in enumerate(card.get('recipes', [])):
        keys.add(f'{i}:menu')
        for kind in ('prep', 'steps'):
            keys.update(f'{i}:{kind}:{j}' for j in range(len(dish[kind])))
    return keys
