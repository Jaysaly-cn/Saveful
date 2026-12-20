"""Local mention anchors and conservative subject identity across saved videos."""
import hashlib
import re
import unicodedata


def clean(value):
    return " ".join(unicodedata.normalize("NFKC", value or "").casefold().split())


def subject_key(entry):
    kind, fields = entry["kind"], entry["fields"]
    name = clean(entry["name"])
    if kind == "product":
        brand = clean(fields.get("brand"))
        # Keep Pro, Pro Max, generation and meaningful model suffixes intact.
        # Bundles and storage options with the same marketed name remain separate offers.
        name = re.sub(r"(?:\s+standard(?: edition| version)?|标准版)$", "", name).strip() or name
        if brand and name.startswith(brand + " "):
            name = name[len(brand):].strip()
        model = clean(fields.get("model"))
        if brand and model.startswith(brand + " "):
            model = model[len(brand):].strip()
        model = re.sub(r"\s+(?:creator (?:kit|edition)|satellite (?:communication )?edition|standard edition)$", "", model)
        if re.fullmatch(r"[\d.\s+gktb/]+", model):
            model = ""
        return kind, brand, name, model if model and model != name else "", clean(fields.get("version"))
    if kind == "place" and not (fields.get("address") or fields.get("branch") or fields.get("city")):
        return kind, entry["id"]
    if kind in ("tip", "moment", "other"):
        return kind, entry["id"]
    identifiers = {
        "place": ("country", "city", "address", "branch"),
        "author": ("identity", "birth_year"),
        "media": ("artist", "creator", "author", "year", "version"),
        "recipe": ("variant", "version", "method"),
        "workout": ("equipment", "variation", "variant"),
    }
    return kind, name, *(clean(fields.get(k)) for k in identifiers.get(kind, ()))


_STORAGE = re.compile(r"(?:(?:\d+(?:\.\d+)?\s*[gmt]b?)(?:\s*[\+/]\s*)?)+", re.I)


def configuration(entry):
    fields = entry["fields"]
    for field in ("version", "model", "variant"):
        value = fields.get(field, "").strip()
        if _STORAGE.fullmatch(value):
            return value
    return ""


def product_key(entry):
    """Group storage configurations of the same branded model, never just a series."""
    if not entry or entry["kind"] != "product":
        return None
    _, brand, name, model, version = subject_key(entry)
    if not brand or brand in {"unknown", "generic", "n/a", "other"}:
        return None
    variant = clean(entry["fields"].get("variant"))
    # A model can appear as the name, a short SKU or a storage size in legacy analyses.
    if model and (model == name or name.endswith(" " + model) or _STORAGE.fullmatch(model)):
        model = ""
    if not name or name == brand or name in {"phone", "camera", "headphones", "smartphone", "手机", "相机"}:
        return None
    if re.search(r"\b(series|range|lineup)\b|系列", name):
        return None
    parts = (brand, name, model, "" if _STORAGE.fullmatch(version) else version,
             "" if _STORAGE.fullmatch(variant) else variant)
    canonical = "|".join(re.sub(r"\s+", "", p) for p in parts)
    return hashlib.sha256(canonical.encode()).hexdigest()[:24]


def _move_name(name):
    # Match numbered poses in common scripts without conflating pose numbers.
    base = clean(name).replace("-", " ")
    base = re.sub(r"\s*\((?:vi?ra|vīra|viparita|utthita|adho|anjali)[^()]*\)$", "", base)
    base = re.sub(r"^(?:warrior(?: pose)?\s*|virabhadrasana\s*|战士|戰士)([123]|i{1,3}|[一二三])(?:式| pose)?$",
                  lambda m: "warrior " + {"i": "1", "ii": "2", "iii": "3", "一": "1", "二": "2", "三": "3"}.get(m[1], m[1]), base)
    return base


def review_key(entry):
    """Only group well identified subjects. Uncertain names stay video-local."""
    if not entry:
        return None
    kind, f = entry["kind"], entry["fields"]
    if kind == "product":
        return product_key(entry)
    name = clean(entry["name"])
    if not name or name in ("unknown", "untitled", "other", "未知"):
        return None
    if kind == "workout":
        parts = (_move_name(name), clean(f.get("variation")), clean(f.get("variant")), clean(f.get("equipment")))
    elif kind == "place":
        if not (f.get("address") or f.get("branch")):
            return None
        parts = subject_key(entry)
    elif kind == "media":
        if not any(f.get(k) for k in ("artist", "author", "creator", "year")):
            return None
        parts = subject_key(entry)
    elif kind in ("recipe", "author", "knowledge"):
        parts = subject_key(entry)
    else:
        return None
    return hashlib.sha256("|".join([kind, *parts]).encode()).hexdigest()[:24]


def related(card, entry):
    """An author's explicitly credited works are also evidence about that author."""
    ids = {anchor(entry)}
    if entry["kind"] == "author":
        names = {clean(entry["name"]), clean(entry["fields"].get("original_name"))} - {""}
        for e in card["entries"]:
            if e["kind"] != "media":
                continue
            writers = {clean(w) for w in re.split(r"[;；、]", e["fields"].get("author", ""))}
            if names & writers:
                ids.add(anchor(e))
    return ids


def annotate(entries):
    anchors = {}
    for entry in entries:
        subject = review_key(entry)
        if subject:
            entry["review_key"] = subject
        entry["compare_id"] = anchors.setdefault(subject or subject_key(entry), entry["id"])


def anchor(entry):
    return entry.get("compare_id") or entry["id"]


def members(card, entry):
    return [e for e in card["entries"] if anchor(e) == anchor(entry)]


def mentions(card, text):
    """Return subjects mentioned independently. Avoid the 'Air' inside 'Air Pro'."""
    spans = []
    text = clean(text)
    for other in card["entries"]:
        names = {other["name"], other["fields"].get("model"), other["fields"].get("original_name")}
        if other["kind"] == "product":
            # Multi-word shorthand can be resolved when only one model owns it.
            suffix = re.search(r"\b(pro max|pro plus|pro ultra|mini pro|ultra max)$", clean(other["name"]))
            if suffix:
                names.add(suffix[1])
        for name in names:
            name = clean(name)
            if len(name) < 2 or _STORAGE.fullmatch(name):
                continue
            pattern = re.escape(name)
            if name[0].isascii() and name[0].isalnum():
                pattern = r"(?<![a-z0-9])" + pattern
            if name[-1].isascii() and name[-1].isalnum():
                pattern += r"(?![a-z0-9])"
            spans.extend((*m.span(), anchor(other)) for m in re.finditer(pattern, text))
    return {subject for start, end, subject in spans if not any(
        a <= start and b >= end and (a < start or b > end) for a, b, _ in spans)}
