"""Add two fictional examples to the local 'demo' library. No media or model needed."""
import json

from app import community, db, library
from app.ai.tasks import normalize_analysis

DISHES = [
    {"dish": "Peach iced tea", "ingredients": ["Black tea", "Peach", "Ice"],
     "seasonings": ["Honey"], "steps": ["Brew and cool the tea.", "Slice the peach.", "Pour over ice and stir in honey."]},
    {"dish": "Mint lemonade", "ingredients": ["Lemon", "Mint", "Ice", "Sparkling water"],
     "seasonings": ["Honey"], "steps": ["Squeeze the lemon.", "Stir in honey and mint.", "Top with sparkling water and ice."]},
]
EXAMPLES = [
    {"type": "recipe", "title": "Two drinks for a summer picnic", "summary": "Peach iced tea and mint lemonade share ice and honey.",
     "tags": ["picnic", "tea", "lemonade"], "type_fields": {"recipes": DISHES},
     "entries": [{"t": mark, "kind": "recipe", "name": d["dish"], "description": " ".join(d["steps"])}
                 for mark, d in zip(["00:04", "00:32"], DISHES)]},
    {"type": "product", "title": "Which travel camera fits a day bag?",
     "summary": "Three fictional compact cameras compared by weight and price.", "tags": ["camera", "travel"],
     "entries": [{"t": mark, "kind": "product", "name": name, "description": f"{weight} g, {price} USD.",
                  "fields": {"weight": f"{weight} g", "price": f"USD {price}"}}
                 for mark, name, weight, price in [("00:03", "Pine Mini", 165, 210), ("00:17", "Pine Air", 210, 260),
                                                    ("00:40", "Pine Pro", 340, 390)]]},
]


def seed():
    db.init_db()
    community.ensure_user("demo")
    ids = []
    with db.tx() as c:
        c.execute("BEGIN IMMEDIATE")
        for i, example in enumerate(EXAMPLES):
            key = f"saveful-example:v1:{i}"
            if c.execute("SELECT 1 FROM videos WHERE url_key=?", (key,)).fetchone():
                continue
            data = normalize_analysis(example)
            vid = c.execute("INSERT INTO videos(url_key,platform,title,author,duration,analysis_json,depth,created_at) "
                            "VALUES(?,?,?,?,?,?,?,?)", (key, "upload", example["title"], "Saveful example",
                                                      60, json.dumps(data), "full", db.now())).lastrowid
            ids.append(c.execute("INSERT INTO items(user_id,video_id,status,created_at,updated_at) VALUES(?,?,?,?,?)",
                                 ("demo", vid, "done", db.now(), db.now())).lastrowid)
    for item_id in ids:
        library.index_item(item_id, owner="demo")
    return ids


if __name__ == "__main__":
    print(f"Added {len(seed())} examples. Open Settings > Account and use the username demo.")
