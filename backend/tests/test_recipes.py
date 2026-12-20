"""Dish isolation for current analyses, old saves and per-library shopping state."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app import db, library, main, recipes
from app.ai.tasks import normalize_analysis
from app.config import settings
from app.pipeline.process import _merge_type_fields


def part(dish, ingredients, steps, seasonings=None):
    return normalize_analysis({"type": "recipe", "type_fields": {"recipes": [{
        "dish": dish, "ingredients": ingredients, "seasonings": seasonings or [], "steps": steps,
    }]}})


class RecipeTests(unittest.TestCase):
    def test_chunk_merge_keeps_dishes_and_amounts_separate(self):
        fields = _merge_type_fields([part("Soup", ["2 eggs"], ["Beat eggs"], ["Salt"]),
                                     part("Salad", ["1 egg"], ["Boil egg"], ["Oil"]),
                                     part("Soup", ["2 eggs"], ["Add eggs"])], "recipe")
        soup, salad = fields["recipes"]
        self.assertEqual(soup["steps"], ["Beat eggs", "Add eggs"])
        self.assertEqual(soup["ingredients"], ["2 eggs"])
        self.assertEqual(salad["seasonings"], ["Oil"])
        self.assertEqual(salad["ingredients"], ["1 egg"])

    def test_flat_chapters(self):
        card = {"type": "recipe", "status": "done", "source_version": "1", "title": "Dinner",
                "type_fields": {"ingredients": ["Eggs", "Salt", "Tomatoes", "Milk"]},
                "key_points": [{"start_s": 6, "text": "Beat eggs with salt."},
                               {"start_s": 40, "text": "Slice tomatoes."}],
                "entries": [{"kind": "recipe", "name": "Omelet", "start_s": 1},
                            {"kind": "recipe", "name": "Salad", "start_s": 40}]}
        recipes.annotate(card)
        egg, salad = card["recipes"]
        self.assertEqual(egg["steps"], ["Beat eggs with salt."])
        self.assertEqual(egg["prep"][1], {"text": "Salt", "seasoning": True})
        self.assertEqual(salad["prep"], [{"text": "Tomatoes", "seasoning": False}])
        # Ambiguous chapter boundaries must not leak pooled steps or ingredients.
        card["entries"][1]["start_s"] = 1
        recipes.annotate(card)
        self.assertTrue(all(not d["steps"] and not d["prep"] for d in card["recipes"]))

    def test_progress_private_per_save_and_revision(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(settings, "db_path", Path(tmp) / "app.db"))
        self.addCleanup(library.reset_user, library.set_user("reader"))
        db.init_db()
        with db.tx() as c:
            c.execute("INSERT INTO videos(id,url_key,analysis_json) VALUES(1,'upload:recipe',?)",
                      (json.dumps(part("Toast", ["Bread"], ["Toast it"], ["Salt"])),))
            c.execute("INSERT INTO items(id,video_id,user_id,status,created_at) VALUES(7,1,'reader','done','now')")
        card = library.get_card(7)
        v = card["recipe_version"]

        def set_checked(keys, value=True):
            return main.update_recipe_checks(7, main.RecipeUpdate(version=v, choices=keys, checked=value))

        set_checked(["0:prep:0", "0:menu"])
        set_checked(["0:steps:0"])
        self.assertEqual(set_checked(["0:prep:0"], False),
                         {"0:prep:0": False, "0:steps:0": True, "0:menu": True})
        self.assertEqual(library.get_card(7), card)
        with self.assertRaises(HTTPException) as error:
            set_checked(["0:prep:1", "2:prep:0"])
        self.assertEqual(error.exception.status_code, 422)
        self.assertNotIn("0:prep:1", main.recipe_checks(7, v))
        token = library.set_user("visitor")
        try:
            with self.assertRaises(HTTPException) as error:
                main.recipe_checks(7, v)
            self.assertEqual(error.exception.status_code, 404)
        finally:
            library.reset_user(token)
        with db.tx() as c:
            c.execute("UPDATE videos SET analysis_json=?", (json.dumps(part("Toast", ["Bread"], ["Spread"])),))
        with self.assertRaises(HTTPException) as error:
            set_checked(["0:prep:0"])
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(main.recipe_checks(7, library.get_card(7)["recipe_version"]), {})
        with db.tx() as c:
            c.execute("DELETE FROM items WHERE id=7")
            self.assertEqual(c.execute("SELECT COUNT(*) FROM recipe_checks").fetchone()[0], 0)
