import copy
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from artwork_store import ArtworkStore


class ArtworkStoreTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.store = ArtworkStore(self.directory.name)

    def test_seed_and_bilingual_word_updates_survive_reopen(self):
        seeds = self.store.terms()
        self.assertGreater(len(seeds), 80)
        term = self.store.add_term({"module": "style", "zh": "测试画风", "en": "test style"})
        updated = self.store.add_term({"module": "style", "zh": "测试画风二", "en": "test style two"}, term["id"])
        self.assertEqual(updated["created_at"], term["created_at"])
        self.assertGreaterEqual(updated["updated_at"], term["updated_at"])
        reopened = ArtworkStore(self.directory.name)
        self.assertEqual(len(reopened.terms()), len(seeds) + 1)
        self.assertIn(updated, reopened.terms())
        self.assertEqual(reopened.add_term({"module": "style", "zh": "测试画风二", "en": "test style two"})["id"], term["id"])
        with self.assertRaises(ValueError):
            reopened.add_term({"module": "style", "zh": "只有中文", "en": ""})

    def test_workspace_rejects_mismatched_or_duplicate_edges(self):
        def node(identifier, kind):
            return {"id": identifier, "type": kind, "fields": {"style": {"zh": "像素画", "en": "pixel art", "terms": []}}}
        state = {"project": {"schema": 1, "name": "test", "nodes": [node("a", "character"), node("b", "effect")],
                             "edges": [{"from": "a", "to": "b"}]}, "history": [], "activeId": "test", "active": True}
        self.store.write("test", 0, state)
        mismatch = copy.deepcopy(state)
        mismatch["project"]["nodes"][1]["fields"]["style"]["en"] = "cel shading"
        with self.assertRaises(ValueError):
            self.store.write("test", 1, mismatch)
        duplicate = copy.deepcopy(state)
        duplicate["project"]["edges"].append({"from": "b", "to": "a"})
        with self.assertRaises(ValueError):
            self.store.write("test", 1, duplicate)
        self.assertEqual(self.store.read("test")["state"], state)

