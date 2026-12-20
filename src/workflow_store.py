"""Transactional local storage for workflow drafts, named projects and backups."""
import json
import re
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path


class RevisionConflict(Exception):
    pass


def validate_state(state):
    """检查工作区外层结构，节点领域规则由前端共享模型完整校验。"""
    if not isinstance(state, dict) or not isinstance(state.get("project"), dict):
        raise ValueError("工作区缺少当前工作流。")
    if not isinstance(state.get("history"), list) or not isinstance(state.get("active"), bool):
        raise ValueError("工作区历史格式不正确。")
    if state.get("activeId") is not None and not isinstance(state["activeId"], str):
        raise ValueError("工作流标识格式不正确。")
    for project in [state["project"], *(entry.get("project") if isinstance(entry, dict) else None
                                        for entry in state["history"])]:
        if not isinstance(project, dict) or project.get("schema") != 1 or not isinstance(project.get("nodes"), list):
            raise ValueError("工作流格式不正确。")
        if len(project["nodes"]) > 120:
            raise ValueError("一个工作流最多可创建 120 个节点。")
    return json.dumps(state, ensure_ascii=False, separators=(",", ":"))


class WorkflowStore:
    def __init__(self, directory):
        self.directory = Path(directory)
        self.directory.mkdir(parents=True, exist_ok=True)
        self.path = self.directory / "workflows.sqlite3"
        with self.connect() as database:
            database.executescript("""
                CREATE TABLE IF NOT EXISTS workspaces (
                    id TEXT PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS backups (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL,
                    revision INTEGER NOT NULL, created INTEGER NOT NULL, reason TEXT NOT NULL, body TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS backup_workspace ON backups(workspace, id);
            """)

    @contextmanager
    def connect(self):
        """每次请求独立连接，退出时提交或回滚，并显式关闭文件句柄。"""
        database = sqlite3.connect(self.path, timeout=10)
        try:
            with database:
                yield database
        finally:
            database.close()

    @staticmethod
    def check_id(workspace):
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", workspace):
            raise ValueError("工作区标识无效。")

    def read(self, workspace):
        self.check_id(workspace)
        with self.connect() as database:
            row = database.execute("SELECT revision, body FROM workspaces WHERE id = ?", (workspace,)).fetchone()
        return {"revision": row[0], "state": json.loads(row[1])} if row else {"revision": 0, "state": None}

    def write(self, workspace, revision, state, checkpoint=False, reason="手动备份"):
        """同一事务内检查修订、写入状态及备份，防止并发请求丢失更新。"""
        self.check_id(workspace)
        if not isinstance(revision, int) or isinstance(revision, bool) or revision < 0:
            raise ValueError("存储版本无效。")
        body = validate_state(state)
        with self.connect() as database:
            database.execute("BEGIN IMMEDIATE")
            row = database.execute("SELECT revision, body FROM workspaces WHERE id = ?", (workspace,)).fetchone()
            actual = row[0] if row else 0
            if revision != actual:
                raise RevisionConflict("另一个页面已更新工作区。请先导出本页改动，再重新加载本机数据。")
            now = int(time.time() * 1000)
            if checkpoint and row:
                database.execute("INSERT INTO backups(workspace, revision, created, reason, body) VALUES (?, ?, ?, ?, ?)",
                                 (workspace, actual, now, "变更前备份", row[1]))
            database.execute("INSERT INTO workspaces(id,revision,body) VALUES (?,?,?) "
                             "ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,body=excluded.body",
                             (workspace, actual + 1, body))
            if checkpoint:
                database.execute("INSERT INTO backups(workspace, revision, created, reason, body) VALUES (?, ?, ?, ?, ?)",
                                 (workspace, actual + 1, now, reason[:100], body))
                database.execute("DELETE FROM backups WHERE workspace=? AND id NOT IN "
                                 "(SELECT id FROM backups WHERE workspace=? ORDER BY id DESC LIMIT 20)",
                                 (workspace, workspace))
        return {"revision": actual + 1}

    def backups(self, workspace):
        self.check_id(workspace)
        with self.connect() as database:
            rows = database.execute("SELECT id,revision,created,reason FROM backups WHERE workspace=? ORDER BY id DESC",
                                    (workspace,)).fetchall()
        return [{"id": row[0], "revision": row[1], "created": row[2], "reason": row[3]} for row in rows]

    def backup(self, workspace, backup_id):
        self.check_id(workspace)
        with self.connect() as database:
            row = database.execute("SELECT body FROM backups WHERE workspace=? AND id=?", (workspace, backup_id)).fetchone()
        if row is None:
            raise ValueError("备份不存在。")
        return json.loads(row[0])
