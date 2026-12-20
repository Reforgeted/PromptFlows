import copy
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from workflow_store import RevisionConflict, WorkflowStore


class WorkflowStoreTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.store = WorkflowStore(self.directory.name)
        self.state = {"project": {"schema": 1, "name": "test", "nodes": []},
                      "history": [], "activeId": None, "active": False}

    def test_state_survives_reopen_and_conflict_cannot_overwrite(self):
        self.assertEqual(self.store.read("test")["revision"], 0)
        self.store.write("test", 0, self.state)
        reopened = WorkflowStore(self.directory.name)
        self.assertEqual(reopened.read("test")["state"], self.state)
        changed = copy.deepcopy(self.state)
        changed["project"]["name"] = "changed"
        with self.assertRaises(RevisionConflict):
            reopened.write("test", 0, changed)
        self.assertEqual(reopened.read("test")["state"], self.state)

    def test_backup_restoration_and_retention_preserve_original_snapshots(self):
        self.store.write("test", 0, self.state, True, "first")
        first = self.store.backups("test")[0]
        changed = copy.deepcopy(self.state)
        changed["project"]["name"] = "changed"
        self.store.write("test", 1, changed, True, "second")
        self.assertEqual(self.store.backup("test", first["id"]), self.state)
        self.store.write("test", 2, self.store.backup("test", first["id"]), True, "restore")
        self.assertEqual(self.store.read("test")["state"], self.state)
        for revision in range(3, 16):
            self.store.write("test", revision, changed, True, "retention")
        self.assertEqual(len(self.store.backups("test")), 20)
        self.assertEqual(self.store.backups("other"), [])

    def test_bad_input_does_not_replace_saved_state(self):
        self.store.write("test", 0, self.state)
        with self.assertRaises(ValueError):
            self.store.write("test", 1, {"project": {}}, True)
        self.assertEqual(self.store.read("test")["revision"], 1)
        self.assertEqual(self.store.backups("test"), [])
        with self.assertRaises(ValueError):
            self.store.read("../test")


if __name__ == "__main__":
    unittest.main()
