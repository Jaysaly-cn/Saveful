"""Search regressions with synthetic cards and a private SQLite file."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import db, library
from app.config import settings
from app.search import Query, matches


class SearchTests(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(settings, "db_path", Path(folder) / "search.db"))
        self.addCleanup(library.reset_user, library.set_user("owner"))
        db.init_db()

    def save(self, title, *, frames=(), note="", transcript="", owner="owner", depth="full", **analysis):
        with db.tx() as c:
            vid = c.execute("INSERT INTO videos(url_key,duration) VALUES(hex(randomblob(8)),90)").lastrowid
            iid = c.execute("INSERT INTO items(user_id,video_id,status,instruction) VALUES(?,?,'done',?)",
                            (owner, vid, note)).lastrowid
        library.save_video_analysis(vid, dict(title=title, **analysis), transcript, depth,
                                    [dict(start_s=t, caption=text, path=f"{t}.jpg") for t, text in frames])
        library.index_item(iid, owner)
        return iid

    def test_noise_and_bilingual_visual_evidence(self):
        target = self.save("Workshop", frames=[(17, "Holding a blue bottle")])
        self.save("Blue bottle", transcript="A bottle with a blue label")
        self.save("Holding the door")
        self.save("Holding a blue bottle", owner="other")
        for q in ("帮我找上次收藏的那个拿着蓝色水瓶的视频", "Can you find that clip with someone holding a blue bottle?"):
            cards = library.list_cards(q)
            self.assertEqual(cards[0]["id"], target)
            hit = cards[0]["matches"][0]
            self.assertEqual((hit["kind"], hit["t"], hit["frame_url"]), ("visual", "00:17", "/media/17.jpg"))
            self.assertEqual(set(hit["terms"]), {"holding", "blue", "bottle"})
            self.assertEqual(library.search_ids(q, 1), [target])

    def test_cross_field_and_phrase_beats_repetition(self):
        phrase = self.save("Cedar grove", frames=[(5, "Cedar grove trail")])
        split = self.save("Cedar", note="grove trail")
        reverse = self.save("Trail grove cedar")
        lone = self.save("Cedar " * 30)
        self.assertEqual(library.search_ids("cedar grove trail"), [phrase, reverse, split, lone])

    def test_unsegmented_substring_and_reverse_aliases(self):
        target = self.save("静谧的山谷风光", frames=[(9, "小狗在草坪上跳跃")])
        self.assertEqual(library.search_ids("我记得那个山谷的视频"), [target])
        self.assertEqual(library.list_cards("jumping puppy")[0]["matches"][0]["t"], "00:09")

    def test_no_generic_or_embedded_short_word_hits(self):
        self.save("The credit catalog", note="I saved this video")
        for q in ("cat", "red", "what was that video I saved", "之前收藏的那个视频", '*** " ()'):
            self.assertEqual(library.list_cards(q), [])

    def test_untimed_and_caption_only(self):
        self.save("Garden", note="orchids", transcript="noise " * 90 + "hydrangeas", depth="caption",
                  key_points=[{"t": "00:11", "text": "Daffodils"}])
        for q, kind in (("orchids", "note"), ("hydrangeas", "video"), ("daffodils", None)):
            card = library.list_cards(q)[0]
            self.assertNotIn("transcript", card)
            hit = card["matches"][0]
            self.assertIn(q, hit["text"].lower())
            self.assertIsNone(hit["t"])
            self.assertIsNone(hit["frame_url"])
            if kind:
                self.assertEqual(hit["kind"], kind)

    def test_moment_dedup_and_limit(self):
        self.save("Home", frames=[(2, "Red chair"), (3, "Red chair"), (4, "Red desk"),
                                  (6, "Red wall"), (8, "Red jacket")],
                  key_points=[{"text": "Red chair nearby", "t": "00:02"}])
        hits = library.list_cards("red")[0]["matches"]
        self.assertEqual([h["t"] for h in hits], ["00:02", "00:04", "00:06"])

    def test_filters_before_card_loading(self):
        iid = self.save("Wicker", type="product")
        self.save("Wicker", owner="other")
        self.save("Wicker")
        self.save("Unrelated")
        with db.tx() as c:
            cid = library.ensure_collection(c, "Ideas")
            c.execute("INSERT INTO item_collections VALUES(?,?,0.1,0)", (iid, cid))
        with patch.object(library, "get_card", wraps=library.get_card) as load:
            cards = library.list_cards("wicker", "product", cid, True)
            self.assertEqual([card["id"] for card in cards], [iid])
            self.assertEqual(load.call_count, 1)

    def test_rank_timed_point_before_limiting_and_qa_cutoff(self):
        first = self.save("Studio", entries=[{"name": "Bench", "kind": "product"}],
                          key_points=[{"t": "00:21", "text": "Bronze sculpture"}])
        with db.tx() as c:
            for _ in range(59):
                iid = c.execute("INSERT INTO items(user_id,status) VALUES('owner','done')").lastrowid
                c.execute("INSERT INTO items_fts(item_id,title) VALUES(?, 'Bronze sculpture')", (iid,))
        self.assertEqual(library.search_ids("bronze sculpture", 1), [first])
        self.assertEqual(len(library.qa_context("bronze sculpture")), 60)
        with db.tx() as c:
            c.execute("INSERT INTO items(user_id,status) VALUES('owner','done')")
        context = library.qa_context("bronze sculpture")
        self.assertEqual(context[0]["item_id"], first)
        self.assertLessEqual(len(context), 35)

    def test_shared_video_separate_notes(self):
        mine = self.save("Workshop", note="anniversary")
        with db.tx() as c:
            other = c.execute("INSERT INTO items(user_id,status,instruction,video_id) "
                              "SELECT 'other','done','graduation',video_id FROM items WHERE id=?", (mine,)).lastrowid
        library.index_item(other, owner="other")
        self.assertEqual(library.search_ids("anniversary"), [mine])
        self.assertEqual(library.search_ids("graduation"), [])
        self.addCleanup(library.reset_user, library.set_user("other"))
        self.assertEqual(library.search_ids("anniversary"), [])
        self.assertEqual(library.search_ids("graduation"), [other])

    def test_visual_match_keeps_entry_navigation(self):
        self.save("Product", frames=[(6, "Desk lamp with a blue shade")],
                  entries=[{"kind": "product", "name": "Desk lamp", "t": "00:06"}])
        card = library.list_cards("blue shade")[0]
        self.assertEqual(card["matches"][0]["kind"], "visual")
        self.assertEqual(card["matches"][0]["entry_id"], card["entries"][0]["id"])

    def test_fraction_is_one_clue_and_not_a_number_from_another_value(self):
        target = self.save("Camera outdoors", frames=[
            (1, "Shutter speed 1/640s"), (14, "Shutter speed 1/250s")],
            entries=[{"name": "Shutter speed", "t": "00:01", "description": "Try 1/250s."}])
        wrong = self.save("Camera shutter", frames=[
            (3, "1/2500 s"), (6, "11/250s"), (7, "250s"), (8, "1/250 min"), (9, "1/25 s and 250 g")])
        for q in ("相机快门调成二百五十分之一秒", "1/250秒", "1 / 250 seconds", "1/250s"):
            with self.subTest(q=q):
                cards = library.list_cards(q)
                self.assertEqual(cards[0]["id"], target)
                hit = cards[0]["matches"][0]
                self.assertEqual((hit["t"], hit["proof"], hit["frame_url"]), ("00:14", "f1", "/media/14.jpg"))
                self.assertIn("1/250s", hit["terms"])
                self.assertFalse(any(h.get("proof") for c in cards if c["id"] == wrong for h in c["matches"]))
        self.assertEqual(library.list_cards("250 seconds")[0]["matches"][0]["t"], "00:07")
        self.assertFalse(library.search_ids("1/275s"))

    def test_spoken_fractions_and_unicode_slash_in_both_directions(self):
        self.save("Recipe", key_points=[{"t": 4, "text": "倒入三分之二毫升香精"},
                                       {"t": 8, "text": "Add ¼ kg of flour"}])
        for q, time in (("2/3 ml", "00:04"), ("四分之一公斤", "00:08")):
            with self.subTest(q=q):
                self.assertEqual(library.list_cards(q)[0]["matches"][0]["t"], time)

    def test_device_in_transcript_does_not_hide_a_timed_instruction(self):
        target = self.save("Notifications", transcript="电脑上可以去掉通知角标",
                           key_points=[{"t": 5, "text": "Open the menu."},
                                       {"t": 28, "text": "Dismiss notification badges by tapping twice."}])
        self.save("Computer", frames=[(12, "A clear computer screen with a red wallpaper.")])
        cards = library.list_cards("上次电脑上消掉小红点的方法")
        self.assertEqual([card["id"] for card in cards], [target])
        hit = cards[0]["matches"][0]
        self.assertEqual((hit["proof"], hit["t"], hit["frame_url"]), ("p1", "00:28", None))

    def test_ambiguous_single_hit_without_context_never_claims_a_moment(self):
        self.save("Branding", frames=[(7, "A silver badge on a jacket")])
        self.assertEqual(library.list_cards("badge")[0]["matches"][0]["proof"], "f0")
        hit = library.list_cards("怎么清空电脑上的角标")[0]["matches"][0]
        self.assertEqual(hit["strength"], "related")
        self.assertNotIn("proof", hit)
        self.assertIsNone(hit["frame_url"])
        self.assertIsNone(hit["t"])

    def test_dish_actions_and_photography_angles_cross_languages(self):
        fruit = self.save("Breakfast", frames=[(6, "Fruit placed in a bowl"), (13, "Berries placed in a fruit bowl")])
        flat = self.save("Studio", frames=[(9, "Flat lay of a jacket against a cream backdrop")])
        self.save("Jacket in a studio", frames=[(18, "Jacket close-up with a cream backdrop")])
        for q, iid, proof in [("水果碗最后放了什么", fruit, "f1"), ("俯拍外套的布景", flat, "f0")]:
            card = library.list_cards(q)[0]
            self.assertEqual((card["id"], card["matches"][0]["proof"]), (iid, proof))

    def test_proof_indices_are_original_and_never_borrow_a_rounded_frame(self):
        self.save("Workshop", frames=[(6.2, "A workbench"), (9, "Desk lamp")],
                  entries=[{"kind": "tip", "name": "Preparation"}],
                  key_points=[{"t": 6.4, "text": "Wire the socket"}, {"t": 9, "text": "Check voltage"}],
                  entities=[{"name": "Main Street", "t": 2}, {"name": "Larkspur", "t": 12}])
        for q, proof, frame in [("wire", "p0", None), ("voltage", "p1", "/media/9.jpg"),
                                ("larkspur", "e1", None), ("lamp", "f1", "/media/9.jpg")]:
            hit = library.list_cards(q)[0]["matches"][0]
            self.assertEqual((hit["proof"], hit["frame_url"]), (proof, frame))

    def test_same_frame_ambiguous_entry_and_invalid_sources(self):
        iid = self.save("Lighting", frames=[(5, "A red light on the wall")],
                        entries=[{"name": "Lamp", "t": 5}, {"name": "Chair", "t": 5}])
        card = library.get_card(iid)
        for e in card["entries"]:
            e["frame_url"] = card["frames"][0]["url"]
        self.assertIsNone(matches(card, Query("red"))[0]["entry_id"])
        card["frames"][0]["start_s"] = 5.25
        self.assertIsNone(matches(card, Query("chair"))[0]["frame_url"])
        self.assertIsNone(matches(card, Query("red"))[0]["entry_id"])
        for value in (None, float("nan"), 35, -2):
            card["frames"][0]["start_s"] = value
            hit = matches(card, Query("red"))[0]
            self.assertNotIn("proof", hit)
            self.assertIsNone(hit["frame_url"])
            self.assertIsNone(hit["t"])
