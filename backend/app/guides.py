"""Suggest one tool from the existing video analysis, without making a second model call."""
import hashlib
import json
import math
import re


_REVIEW = re.compile(r"\b(?:review|comparison|compare|versus|vs|buy(?:er'?s|ing) guide|hands[- ]on)\b"
                     r"|测评|评测|对比|横评|选购|上手", re.I)
_TUTORIAL = re.compile(r"\b(?:tutorial|how to|step[- ]by[- ]step|walkthrough|routine|instructions?)\b"
                       r"|教程|步骤|教学|操作流程|制作方法|如何|手把手", re.I)
# A list of two commands alone can just describe one continuous move. Don't split
# physical training, time-critical or hazardous demonstrations into self-paced tasks.
_REFERENCE = re.compile(
    r"\b(?:dry ice|liquid nitrogen|fire|flame|stove|skillet|simmer\w*|boil\w*|hot oil|deep[- ]fry\w*|"
    r"steam(?:ed|ing)?|continuous\w*|without stopping|immediately|yoga|workout|dose|voltage|bleach)\b"
    r"|干冰|液氮|明火|油锅|沸腾|加热|蒸汽|连续|立即|不间断|瑜伽|健身|剂量|高压|漂白剂", re.I)
_ACTION = re.compile(
    r"^(?:(?:step\s*)?\d+[.:)、）]\s*|第[一二三四五六七八九十\d]+步[：:、 ]*)?"
    r"(?:(?:first|next|then|finally|gently|carefully|slowly)[, ]+)*"
    r"(?:\b(?:add|apply|arrange|attach|blend|brush|check|choose|click|close|combine|connect|cover|create|"
    r"cut|draw|enter|export|fill|fold|garnish|insert|install|layer|lay|line|make|mark|massage|measure|"
    r"mix|open|paint|paste|peel|pick|place|pour|prepare|press|put|remove|rinse|roll|save|select|set|"
    r"slide|smooth|spoon|spread|sprinkle|stir|tap|thread|tie|top|turn|type|unfold|use|wash|wrap)\b"
    r"|(?:首先|先|然后|接着|再|最后|轻轻|慢慢)?[，、 ]*(?:将|把|加|倒|取|选|点击|打开|关闭|设置|输入|"
    r"保存|安装|创建|导出|放|摆|折|对折|展开|剪|画|贴|撒|涂|抹|按摩|搅|混合|铺|切|洗|清洗|准备|盖|装饰))", re.I)
_GENERIC = set("""into from with over next then after before gently carefully slowly each both hand hands
using fresh whole center side through beside under first finally place placed left right across""".split())


def _tokens(text):
    # Only use caption terms that discriminate this action from the other steps.
    words = set(re.findall(r"[a-z]{4,}", text.casefold())) - _GENERIC
    for run in re.findall(r"[\u3400-\u9fff]+", text):
        words.update(run[i:i + 2] for i in range(len(run) - 1))
    return words


def _timed(row, duration):
    s = row.get("start_s")
    return (isinstance(s, (int, float)) and math.isfinite(s) and s >= 0 and
            (not duration or s < duration))


def _guide(card):
    points = card["key_points"]
    if not 2 <= len(points) <= 12 or card["type"] == "workout":
        return None
    dishes = card.get("recipes", [])
    if len(dishes) > 1:
        return None  # never turn a collection of dishes into one continuous guide
    fields = card["type_fields"]
    if dishes and fields.get("recipes"):
        fields = {"steps": dishes[0]["steps"], "ingredients": [p["text"] for p in dishes[0]["prep"]]}
    title = card["title"] + " " + card["summary"]
    recipe = card["type"] == "recipe" and isinstance(fields.get("steps"), list) and len(fields["steps"]) >= 2
    if not recipe and not _TUTORIAL.search(title):
        return None
    frames, duration = card["frames"], card["video"]["duration"]
    actions = [str(p["text"] or "").strip() for p in points]
    if (not all(_timed(p, duration) for p in points)
            or any(p["start_s"] >= q["start_s"] for p, q in zip(points, points[1:]))
            or len(set(a.casefold() for a in actions)) != len(actions)
            or not all(_ACTION.match(a) for a in actions)):
        return None
    captions = [f["caption"] or "" for f in frames]
    context = [title, *actions, *captions, json.dumps(fields, ensure_ascii=False)]
    if _REFERENCE.search(" ".join(context)):
        return None

    # Nearby is not sufficient. Even a same-second frame needs a matching clue.
    tokens = [_tokens(a) for a in actions]
    frame_words = [_tokens(c) for c in captions]
    steps = []
    for i, point in enumerate(points):
        candidates = []
        for j, frame in enumerate(frames):
            if not _timed(frame, duration):
                continue
            gap = abs(frame["start_s"] - point["start_s"])
            shared = tokens[i] & frame_words[j]
            if gap > 1 or not shared or not frame.get("url"):
                continue
            # A combination can be distinctive even if its words individually recur.
            if any(shared <= words for k, words in enumerate(tokens) if k != i):
                continue
            if any(k != i and abs(frame["start_s"] - other["start_s"]) <= gap
                   for k, other in enumerate(points)):
                continue
            candidates.append((gap, -len(shared), j))
        frame_index = min(candidates)[2] if candidates else None
        steps.append({"action": actions[i], "point_index": i, "frame_index": frame_index})

    guide = {"steps": steps}
    ingredients = fields.get("ingredients")
    if recipe and isinstance(ingredients, list):
        prep = [s.strip() for s in ingredients if isinstance(s, str) and s.strip()]
        if prep:
            guide["prep"] = list(dict.fromkeys(prep))
    evidence = json.dumps([card["source_version"], guide], ensure_ascii=False)
    guide["version"] = hashlib.sha256(evidence.encode()).hexdigest()[:24]
    return guide


def annotate(card):
    """Use the same derived recommendation for receipts, detail and library rows."""
    card["tool"] = "replay"
    if card["status"] != "done" or card["title_only"] or card["depth"] != "full":
        return
    kinds = {e["kind"] for e in card["entries"]}
    if kinds - {"moment", "tip", "other"} and _REVIEW.search(card["title"]):
        card["tool"] = "compare"
    elif guide := _guide(card):
        card["tool"], card["guide"] = "guide", guide
    elif (kinds - {"moment", "other"} or card["type"] == "knowledge") and any(
            _timed(p, card["video"]["duration"]) for p in card["key_points"]):
        card["tool"] = "moments"
