"""Offline regression tests. Every test owns a fresh SQLite database."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError

from app import db, library, main
from app.config import settings
from app.pipeline import process


class RecallTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.enterContext(patch.object(settings, "db_path", Path(tmp.name) / "test.db"))
        self.enterContext(patch.object(settings, "mock_ai", True))
        self.addCleanup(library.reset_user, library.set_user("alice"))
        db.init_db()

    def add(self, entries=None, *, owner="alice", caption=False, legacy=False):
        with db.tx() as c:
            vid = c.execute("INSERT INTO videos(url_key,platform,source_url,duration) "
                            "VALUES (hex(randomblob(8)),'youtube','https://example.com/watch?v=A',40)").lastrowid
            iid = c.execute("INSERT INTO items(user_id,video_id,status,instruction) VALUES (?,?,?,?)",
                            (owner, vid, "partial" if caption else "done", "My private purpose")).lastrowid
        analysis = {"title": "Weekend", "summary": "Camera review",
                    "entries": entries or [{"kind": "product", "name": "Air", "t": "00:07",
                                            "fields": {"price": "$310", "original_name": "银色相机"}},
                                           {"kind": "tip", "name": "Focus lock", "t": "00:11"}]}
        if legacy:
            del analysis["entries"]
            analysis["entities"] = [{"kind": "place", "name": "Uji", "city": "Kyoto"}]
        frames = [] if caption else [{"start_s": 14, "path": "a.jpg", "caption": "Unfolding a magenta umbrella"}]
        library.save_video_analysis(vid, analysis, "", "caption" if caption else "full", frames)
        if not legacy:
            library.index_item(iid, owner=owner)
        return iid

    def test_frame_layout_migration_does_not_break_previous_sources(self):
        iid = self.add()
        original = library.get_card(iid)
        with db.tx() as c:
            c.execute("UPDATE frames SET width=720,height=1280")
        updated = library.get_card(iid)
        self.assertEqual(updated["frames"][0]["width"], 720)
        self.assertEqual(updated["source_version"], original["source_version"])
        with db.tx() as c:
            c.execute("UPDATE frames SET caption='New reading'")
        self.assertNotEqual(library.get_card(iid)["source_version"], original["source_version"])

    def test_shared_recap_excludes_personal_context_and_legacy_cache(self):
        iid = self.add()
        with db.tx() as c:
            c.execute("UPDATE items SET custom_answer='private answer'")
            c.execute("UPDATE videos SET recap_json=?", (json.dumps({"takeaway": "old private recap"}),))
        def generate(context):
            self.assertFalse({"saved_for", "my_note", "collections", "item_id"}.intersection(context))
            self.assertNotIn("private", json.dumps(context))
            return {"takeaway": "shared"}
        self.assertEqual(library.recap(iid, generate)["takeaway"], "shared")
        self.assertEqual(library.recap(iid, self.fail)["takeaway"], "shared")

    def target(self, iid, idx=0):
        return {"item_id": iid, "entry_id": library.get_card(iid)["entries"][idx]["id"]}

    def test_search_includes_visual_instruction_and_unspaced_original(self):
        iid = self.add()
        for term in ("magenta", "private purpose", "相机", "310"):
            self.assertEqual(library.search_ids(term), [iid])
        self.assertEqual(library.list_cards(q="magenta")[0]["matches"][0]["t"], "00:14")
        self.assertEqual(library.list_cards(q="相机")[0]["matches"][0]["entry_id"], self.target(iid)["entry_id"])
        reply = main.ask(main.AskBody(question="magenta umbrella"))
        self.assertEqual(reply["citations"][0]["t"], "00:14")
        self.assertTrue(reply["citations"][0]["frame_url"].endswith("a.jpg"))

    def test_legacy_index_upgrade_and_user_partition(self):
        iid = self.add(legacy=True)
        self.add(owner="bob", legacy=True)
        library.upgrade_search_index()
        library.upgrade_search_index()
        self.assertEqual(library.search_ids("Kyoto"), [iid])
        self.assertEqual(library.get_card(iid)["entries"][0]["name"], "Uji")
        with db.tx() as c:
            self.assertEqual(c.execute("SELECT count(*) FROM items_fts").fetchone()[0], 2)

    def test_oldest_hit_at_sixty_and_sixty_one_and_other_user_flood(self):
        iid = self.add()
        with db.tx() as c:
            c.executemany("INSERT INTO items(user_id,status) VALUES ('alice','done')", [()] * 59)
            for _ in range(35):
                other = c.execute("INSERT INTO items(user_id,status) VALUES ('bob','done')").lastrowid
                c.execute("INSERT INTO items_fts(item_id,title) VALUES (?, 'magenta magenta')", (other,))
        self.assertEqual(library.search_ids("magenta", 1), [iid])
        self.assertEqual(library.qa_context("magenta")[0]["item_id"], iid)
        with db.tx() as c:
            c.execute("INSERT INTO items(user_id,status) VALUES ('alice','done')")
        self.assertEqual(library.qa_context("magenta")[0]["item_id"], iid)

    def test_single_entry_isolated_and_comparison_keeps_both_sources(self):
        a, b = self.add(), self.add()
        pair = [self.target(a), self.target(b)]
        context = library.scoped_context("it", pair)
        self.assertNotIn("Focus lock", json.dumps(context))
        self.assertNotIn("private purpose", json.dumps(context))
        reply = main.ask(main.AskBody(question="And price?", scope=pair,
                         history=[{"question": "What is it?", "answer": "Air"}]))
        self.assertEqual([c["item_id"] for c in reply["citations"]], [a, b])
        self.assertEqual(reply["searched"], 2)
        self.assertTrue(reply["citations"][0]["open_url"].endswith("t=7s"))
        self.assertIsNone(reply["citations"][0]["frame_url"])

    def test_cite_the_fact_not_just_the_first_appearance(self):
        iid = self.add()
        with db.tx() as c:
            c.executemany("INSERT INTO segments(video_id,start_s,text) VALUES (1,?,?)", [
                (12, "Air costs $310"), (17, "Focus lock is enabled"), (21, "Air and Focus lock")])
        ctx = library.scoped_context("price", [self.target(iid)])
        self.assertEqual([p["t"] for p in ctx[0]["key_points"]], ["00:12"])
        for t, expected in [("00:12", "00:12"), ("00:17", "00:07"), ("00:22", "00:07")]:
            cite = library.enrich_citations([{"item_id": iid, "t": t}], ctx)[0]
            self.assertEqual(cite["t"], expected)
            self.assertEqual(cite["entry_id"], self.target(iid)["entry_id"])

    def test_reject_invalid_scopes_instead_of_widening(self):
        a, b, foreign = self.add(), self.add(), self.add(owner="bob")
        for scope, status in [([self.target(a), self.target(b, 1)], 400),
                              ([self.target(a)] * 2, 400), ([{"item_id": foreign}], 404),
                              ([{"item_id": a, "entry_id": "removed"}], 404)]:
            with self.assertRaises(HTTPException) as err:
                main.ask(main.AskBody(question="it", scope=scope))
            self.assertEqual(err.exception.status_code, status)
        with self.assertRaises(ValidationError):
            main.AskBody(question="it", scope=[self.target(a)] * 3)

    def test_citations_do_not_invent_moments_or_include_unselected_videos(self):
        a, b = self.add(), self.add(caption=True)
        ctx = library.scoped_context("what", [{"item_id": a}])
        cites = library.enrich_citations([{"item_id": b}, {"item_id": a, "t": "00:23"}], ctx)
        self.assertEqual(len(cites), 1)
        self.assertIsNone(cites[0]["t"])
        self.assertIsNone(cites[0]["frame_url"])
        ctx = library.scoped_context("what", [self.target(b)])
        self.assertIsNone(library.enrich_citations([{"item_id": b, "t": "00:07"}], ctx)[0]["t"])
        with patch.object(main.tasks, "answer", return_value={"found": True, "answer": "Unsupported",
                                                              "citations": [{"item_id": b}]}):
            self.assertFalse(main.ask(main.AskBody(question="it", scope=[self.target(a)]))["found"])

    def test_comparison_requires_evidence_from_both_sides(self):
        a, b = self.add(), self.add()
        with patch.object(main.tasks, "answer", return_value={"found": True, "answer": "Air wins",
                                                              "citations": [{"item_id": a}]}):
            result = main.ask(main.AskBody(question="price", scope=[self.target(a), self.target(b)]))
            self.assertFalse(result["found"])
            self.assertNotIn("wins", result["answer"])

    def test_optional_instruction_timeout_is_nonfatal(self):
        with patch.object(main.tasks, "apply_instruction", side_effect=TimeoutError):
            self.assertIsNone(process._personal_answer({}, "", "Remember this shot"))

    def test_foreign_delete_preserves_index_and_collections(self):
        iid = self.add()
        library.set_item_collections(iid, ["Trips"])
        cid = library.get_card(iid)["collections"][0]["id"]
        token = library.set_user("bob")
        try:
            for action, value in [(main.delete_item, iid), (main.delete_collection, cid)]:
                with self.assertRaises(HTTPException):
                    action(value)
        finally:
            library.reset_user(token)
        self.assertEqual(library.search_ids("magenta"), [iid])
        self.assertEqual(library.get_card(iid)["collections"][0]["name"], "Trips")

    def test_same_second_visual_and_spoken_fact_resolve_separately(self):
        iid = self.add()
        with db.tx() as c:
            c.execute("INSERT INTO segments(video_id,start_s,text) VALUES (1,14,'Price is $20')")
        context = library.qa_context("umbrella")
        citations = [{"item_id": iid, "t": "00:14"}]
        for question, note in [("umbrella", "Unfolding a magenta umbrella"), ("price", "Price is $20")]:
            result = library.enrich_citations(citations, context, question)[0]
            self.assertEqual(result["note"], note)
            self.assertEqual(result["frame_url"], "/media/a.jpg")

    def test_distinct_measurements_use_their_own_moments(self):
        iid = self.add([dict(kind="knowledge", name="Cabinet dimensions",
                             description="20 cm wide, 50 cm high", t="00:01")])
        with db.tx() as c:
            c.executemany("INSERT INTO segments(video_id,start_s,text) VALUES (1,?,?)",
                          [(3, "The cabinet is 20 cm wide"), (8, "Cabinet height is 50 cm"),
                           (12, "The stool is 20 cm wide")])
        ctx = library.scoped_context("dimensions", [self.target(iid)])
        cites = library.enrich_citations([{"item_id": iid, "t": "00:01"}], ctx,
                                        "How big?", "20 cm wide and 50 cm high")
        self.assertEqual([c["t"] for c in cites], ["00:03", "00:08"])

    def test_same_video_nested_names_keep_their_own_points_and_citations(self):
        iid = self.add([dict(kind="product", name=name, t=f"00:0{i + 1}")
                        for i, name in enumerate(["Air", "Air Pro", "Air Pro Max"])])
        with db.tx() as c:
            c.executemany("INSERT INTO segments(video_id,start_s,text) VALUES (1,?,?)",
                          [(5, "Air costs $10"), (7, "Air Pro costs $20"),
                           (9, "Air Pro Max costs $30"), (11, "Air and Air Pro cost $30")])
        scope = [dict(self.target(iid, i), compare=True) for i in range(3)]
        ctx = library.scoped_context("price", scope)
        self.assertEqual([[p["t"] for p in s["key_points"]] for s in ctx], [["00:05"], ["00:07"], ["00:09"]])
        self.assertTrue(all(not s["visuals"] for s in ctx))
        body = main.AskBody(question="price", scope=scope)
        with patch.object(main.tasks, "answer") as answer:
            answer.return_value = {"found": True, "answer": "Incomplete", "citations": scope[:2]}
            self.assertFalse(main.ask(body)["found"])
            answer.return_value = {"found": True, "answer": "All three", "citations": [
                dict(target, t=moment) for target, moment in zip(scope, ["00:05", "00:07", "00:09"])]}
            reply = main.ask(body)
            self.assertTrue(reply["found"])
            self.assertEqual(reply["searched"], 1)
            self.assertEqual([r["entry_id"] for r in reply["citations"]], [t["entry_id"] for t in scope])
            self.assertEqual([r["t"] for r in reply["citations"]], ["00:05", "00:07", "00:09"])

    def test_multi_video_comparison_is_bounded_and_excludes_notes(self):
        targets = [{"item_id": self.add(), "compare": True} for _ in range(7)]
        with self.assertRaises(ValidationError):
            main.AskBody(question="price", scope=targets)
        ctx = library.scoped_context("price", targets[:6])
        self.assertEqual(len(ctx), 6)
        self.assertNotIn("private purpose", json.dumps(ctx))
        self.assertTrue(all(card["visuals"] for card in ctx))
        with self.assertRaises(ValueError):
            library.scoped_context("price", [targets[0], dict(self.target(targets[0]["item_id"]), compare=True)])

    def test_plan_retrieval_respects_owner_and_scope_with_and_without_expansion(self):
        from app import planner
        entries = [dict(kind="tip", name="Basketball dribbling", t="00:03")]
        ours = [self.add(entries) for _ in range(10)]
        self.add(entries, owner="bob")
        self.add()
        with patch.object(main.tasks, "recall_terms", return_value=[]):
            result = planner.retrieve("basketball")["sources"]
            self.assertEqual(len(result), 8)
            self.assertTrue(all(r["item_id"] in ours and r["source_version"] for r in result))
            self.assertEqual(planner.retrieve("astrophysics")["sources"], [])
        with patch.object(main.tasks, "recall_terms", return_value=["basketball"]):
            self.assertTrue(planner.retrieve("投篮技巧")["sources"])

    def test_plan_chinese_goal_without_expansion_ignores_planning_verbs(self):
        from app import planner
        wanted = {self.add([dict(kind="tip", name="Basketball " + name, t="00:04")])
                  for name in ("dribbling", "layup", "slam dunk")}
        self.add([dict(kind="product", name="Bag", description="Steps and practice 包含步骤", t="00:04")])
        with patch.object(main.tasks, "recall_terms", return_value=[]):
            results = planner.retrieve("根据收藏里的篮球视频，安排一次练习，包含运球、上篮和扣篮，列出步骤")
        self.assertEqual({source["item_id"] for source in results["sources"]}, wanted)

    def test_subject_comparison_combines_mentions_but_not_models(self):
        from app import comparison
        iid = self.add([
            dict(kind="product", name="Nova 2", fields={"brand": "Nova", "model": "2", "price": "$400"}, t="00:02"),
            dict(kind="product", name="Nova 2 Pro", fields={"brand": "Nova", "model": "2 Pro", "price": "$700"}, t="00:06"),
            dict(kind="product", name="Nova 2 Standard Edition", fields={"brand": "nova", "model": "2",
                  "recommendation": "For travel"}, t="00:32"),
        ])
        with db.tx() as conn:
            conn.execute("UPDATE videos SET transcript='additional speech' WHERE id=1")
            conn.executemany("INSERT INTO segments(video_id,start_s,text) VALUES (1,?,?)", [
                (4, "Nova 2 costs $400"), (10, "Nova 2 Pro costs $700"),
                (24, "Nova 2 costs $300, while Nova 2 Pro costs $600"),
                (31, "Nova 2 Standard Edition is good for travel")])
        card = library.get_card(iid)
        a, b, later = card["entries"]
        self.assertEqual(a["compare_id"], later["compare_id"])
        self.assertNotEqual(a["compare_id"], b["compare_id"])
        targets = [dict(self.target(iid, i), compare=True, source_version=card["source_version"]) for i in range(3)]
        with self.assertRaises(ValueError):
            comparison.compare(targets)
        scope = targets[:2]
        with patch.object(settings, "mock_ai", False), patch.object(main.tasks, "_gateway") as gateway:
            gateway.return_value.chat.return_value = json.dumps({"rows": [
                ["Price", ["$400", 0], None],
                ["Offer", ["$300", 2], ["$600", 2]],
                ["Wrong model", ["$700", 1], None], ["Fabricated", ["$900", 0], None],
                ["Wrong source", None, ["Fact", 5000]]]})
            result = main.compare(main.CompareBody(scope=scope))
            self.assertEqual(result["mode"], "ai")
            rows = result["rows"]
            self.assertEqual([r["label"] for r in rows], ["Price", "Offer"])
            self.assertIn("$300", rows[0]["cells"][0]["value"])
            self.assertIn("$700", rows[0]["cells"][1]["value"])
            self.assertIn("$600", rows[0]["cells"][1]["value"])
            self.assertNotIn("$600", rows[0]["cells"][0]["value"])
            self.assertEqual(comparison.compare(scope), result)
            gateway.return_value.chat.assert_called_once()
            sent = gateway.return_value.chat.call_args.args[0][-1]["content"]
            self.assertNotIn("private purpose", sent)
            self.assertIn("additional speech", sent)
            self.assertIn("For travel", sent)
            ctx = library.scoped_context("Who?", scope)
            self.assertEqual(len(ctx[0]["entries"]), 2)
            self.assertEqual(ctx[1]["comparison_facts"][1]["value"], "$600")
            cited = library.enrich_citations([dict(scope[0], t="00:32"), dict(scope[1], t="00:24")], ctx)
            self.assertEqual([v["t"] for v in cited], ["00:32", "00:24"])
            self.assertTrue(library.covers_scope(cited, ctx))
            with self.assertRaises(LookupError):
                comparison.compare([dict(scope[0], source_version="changed"), scope[1]])
            token = library.set_user("bob")
            try:
                with self.assertRaises(LookupError):
                    comparison.compare(scope)
            finally:
                library.reset_user(token)

    def test_comparison_recovers_only_complete_rows_and_never_shifts_a_cell(self):
        from app import comparison
        partial = '{"rows":[["Display",["6.4",0],["6.9",1]],["Color",null],["Battery",['
        links = {i: {"columns": [i], "text": text} for i, text in enumerate(["6.4", "6.9"])}
        rows = comparison._rows(comparison._parse(partial), links, 2)
        self.assertEqual([r["label"] for r in rows], ["Display"])
        self.assertEqual(comparison._numbers("7,500mAh"), {"7500"})

    def test_comparison_groups_by_kind_and_qualifiers(self):
        from app import subjects
        data = [("workout", "Squat", {}), ("workout", "SQUAT", {}),
                ("workout", "Squat", {"equipment": "Dumbbells"}), ("recipe", "Soup", {}),
                ("recipe", "soup", {}), ("place", "Cafe", {"address": "Main Road"}),
                ("place", "Cafe", {"address": "Market Street"}), ("media", "Gold", {"year": "1990"}),
                ("media", "Gold", {"year": "2000"}), ("moment", "Turn", {}), ("moment", "Turn", {})]
        entries = [dict(kind=k, name=n, fields=f, id=str(i)) for i, (k, n, f) in enumerate(data)]
        subjects.annotate(entries)
        self.assertEqual([e["compare_id"] for e in entries], list(map(str, [0, 0, 2, 3, 3, 5, 6, 7, 8, 9, 10])))

    def test_move_names_match_across_languages_without_collapsing_variations(self):
        from app import subjects
        def move(name, **fields):
            return subjects.review_key({"name": name, "fields": fields, "kind": "workout"})
        pose = move("Warrior I (Virabhadrasana I)")
        self.assertEqual(pose, move("战士一式"))
        self.assertEqual(pose, move("Virabhadrasana I"))
        self.assertNotEqual(pose, move("Warrior II"))
        self.assertNotEqual(pose, move("Reverse Warrior"))
        self.assertNotEqual(pose, move("Warrior I", variation="chair-assisted"))

    def test_book_credit_is_not_uploader_or_another_author(self):
        from app import subjects, comparison
        work = dict(kind="media", name="The Ferry", fields={"author": "Writer A"}, t="00:05")
        a = self.add([work, dict(kind="book", name="The Sky", author="Writer B", t="00:08")])
        b = self.add([dict(kind="author", name="Writer A"), work])
        with db.tx() as c:
            c.execute("UPDATE videos SET author='Uploader' WHERE id IN (1,2)")
            c.executemany("INSERT INTO segments(video_id,start_s,text) VALUES (1,?,?)",
                          [(5, "The Ferry uses shifting narrators"), (8, "The Sky uses short sentences")])
        one, two = library.get_card(a), library.get_card(b)
        author = next(e for e in one["entries"] if e["name"] == "Writer A")
        self.assertEqual(author["kind"], "author")
        self.assertEqual(author["fields"]["works"], "The Ferry")
        self.assertEqual(len([e for e in two["entries"] if e["kind"] == "author"]), 1)
        self.assertFalse(any(e["name"] == "Uploader" for e in one["entries"]))
        self.assertEqual(author["review_key"], two["entries"][0]["review_key"])
        self.assertNotEqual(author["review_key"], one["entries"][0]["review_key"])
        self.assertEqual([p["t"] for p in library._entry_points(one, author, "writing")], ["00:05"])
        sources = [dict(item_id=x["id"], entry_id=author["id"], source_version=x["source_version"],
                        compare=True, reviews=True) for x in (one, two)]
        cards, columns = comparison._sources(sources)
        self.assertEqual(comparison._groups(columns), [[0, 1]])
        context = library.scoped_context("writing", sources)
        self.assertEqual(context[0]["reviewer"], "Uploader")
        self.assertEqual(context[0]["title"], "Writer A")
        records, _, _ = comparison._evidence(cards, columns)
        self.assertTrue(any("shifting" in r[-1] and r[1] == [0] for r in records))
        self.assertFalse(any("The Sky" in r[-1] for r in records))
        self.assertEqual(subjects.related(one, author), {author["id"], one["entries"][0]["id"]})

    def test_mixed_storage_models_preserve_price_and_source_per_video(self):
        from app import comparison
        def phone(model, price, version=""):
            return {"name": "Acme N10", "kind": "product", "fields": {
                "model": model, "brand": "Acme", "version": version, "price": price}, "t": "00:02"}
        first = self.add([phone("N10", "¥5999", "1TB")])
        second = self.add([phone("12GB+256GB", "¥4699")])
        with db.tx() as c:
            c.execute("INSERT INTO segments(video_id,start_s,text) VALUES (2,14,'Acme N10 priced at 4,699 RMB · 参考价4699元')")
        targets = [dict(self.target(i), source_version=library.get_card(i)["source_version"]) for i in [first, second]]
        cards, columns = comparison._sources(targets)
        self.assertEqual(comparison._groups(columns), [[0, 1]])
        rows = []
        comparison._preserve_offers(rows, columns)
        self.assertEqual([s["value"] for s in rows[0]["cells"]], ["¥5999 (1TB)", "¥4699 (12GB+256GB)"])
        self.assertEqual(rows[0]["cells"][1]["sources"][0]["t"], "00:14")
        self.assertFalse(rows[0]["cells"][0]["sources"][0]["t"])
        with self.assertRaises(ValueError):
            comparison._sources([targets[0], targets[0]])
