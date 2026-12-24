"""SQLite vocabulary for the bilingual artwork specifications."""
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from workflow_store import WorkflowStore


SPEC = json.loads((Path(__file__).with_name("artwork-spec.json")).read_text(encoding="utf-8"))


def module_specs():
    yield "style", SPEC["style"]
    for artwork_type, definition in SPEC["types"].items():
        for module in definition["modules"]:
            yield f"{artwork_type}.{module['key']}", module


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


class ArtworkStore(WorkflowStore):
    def __init__(self, directory):
        super().__init__(directory)
        self.modules = dict(module_specs())
        with self.connect() as database:
            database.execute("""CREATE TABLE IF NOT EXISTS artwork_terms (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                module TEXT NOT NULL, zh TEXT NOT NULL, en TEXT NOT NULL,
                seed_key TEXT UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                UNIQUE(module, zh, en)
            )""")
            if "deleted" not in {row[1] for row in database.execute("PRAGMA table_info(artwork_terms)")}:
                database.execute("ALTER TABLE artwork_terms ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0")
            now = timestamp()
            for module, definition in self.modules.items():
                database.executemany("""INSERT OR IGNORE INTO artwork_terms
                    (module, zh, en, seed_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)""",
                    [(module, zh, en, f"{module}:{index}", now, now)
                     for index, (zh, en) in enumerate(definition["terms"])])

    def write(self, workspace, revision, state, checkpoint=False, reason="手动备份"):
        from workflow_store import validate_state
        validate_state(state)
        for project in [state['project'], *(entry['project'] for entry in state['history'])]:
            anchors = {}
            for node in project['nodes']:
                if not isinstance(node, dict) or not isinstance(node.get('id'), str) or node['id'] in anchors:
                    raise ValueError("原画节点标识无效。")
                if node.get('type') not in SPEC['types'] or not isinstance(node.get('fields'), dict):
                    raise ValueError("原画节点类型或字段无效。")
                style = node['fields'].get('style', {})
                if not isinstance(style, dict) or not isinstance(style.get('terms'), list) or len(style['terms']) > 1:
                    raise ValueError("画风锚点格式无效。")
                pair = style['terms'][0] if style['terms'] else style
                if not isinstance(pair, dict) or any(not isinstance(pair.get(key), str) for key in ('zh', 'en')):
                    raise ValueError("画风锚点需要中英文。")
                if style['terms'] and (style.get('zh') or style.get('en')):
                    raise ValueError("画风锚点只允许使用一项预置词或自定义输入。")
                anchors[node['id']] = (pair['zh'].strip(), pair['en'].strip())
            edges = project.get('edges')
            if not isinstance(edges, list):
                raise ValueError("原画连线格式无效。")
            connected = set()
            for edge in edges:
                if not isinstance(edge, dict) or any(not isinstance(edge.get(key), str) for key in ('from', 'to')):
                    raise ValueError("原画连线格式无效。")
                first, second = edge['from'], edge['to']
                link = frozenset((first, second))
                if first == second or first not in anchors or second not in anchors or link in connected:
                    raise ValueError("原画连线端点无效或重复。")
                if not all(anchors[first]) or anchors[first] != anchors[second]:
                    raise ValueError("画风锚点不一致，无法连线。")
                connected.add(link)
        return super().write(workspace, revision, state, checkpoint, reason)

    def terms(self):
        with self.connect() as database:
            database.row_factory = sqlite3.Row
            return [dict(row) for row in database.execute("SELECT * FROM artwork_terms WHERE deleted=0 ORDER BY id")]

    def add_term(self, body, term_id=None):
        if not isinstance(body, dict) or not isinstance(body.get("module"), str) or body['module'] not in self.modules:
            raise ValueError("请选择有效的原画模块。")
        module = body["module"]
        zh, en = (body.get(key) for key in ("zh", "en"))
        if any(not isinstance(value, str) or not 0 < len(value.strip()) <= 2000 for value in (zh, en)):
            raise ValueError("请填写对应的中文和英文词汇，各不超过 2000 字。")
        zh, en = zh.strip(), en.strip()
        now = timestamp()
        with self.connect() as database:
            database.execute("BEGIN IMMEDIATE")
            database.row_factory = sqlite3.Row
            existing = database.execute("SELECT * FROM artwork_terms WHERE module=? AND zh=? AND en=?",
                                        (module, zh, en)).fetchone()
            if existing and term_id is None and existing['deleted']:
                database.execute("UPDATE artwork_terms SET deleted=0, updated_at=? WHERE id=?", (now, existing['id']))
                return dict(database.execute("SELECT * FROM artwork_terms WHERE id=?", (existing['id'],)).fetchone())
            if existing and not existing['deleted'] and (term_id is None or term_id == existing['id']):
                return dict(existing)
            if existing:
                raise ValueError("该模块中已有相同的中英文词条。")
            if term_id is None:
                term_id = database.execute("""INSERT INTO artwork_terms
                    (module, zh, en, created_at, updated_at) VALUES (?, ?, ?, ?, ?)""",
                    (module, zh, en, now, now)).lastrowid
            else:
                updated = database.execute("UPDATE artwork_terms SET zh=?, en=?, updated_at=? WHERE id=? AND module=? AND deleted=0",
                                           (zh, en, now, term_id, module))
                if not updated.rowcount:
                    raise ValueError("词条不存在或所属模块不匹配。")
            return dict(database.execute("SELECT * FROM artwork_terms WHERE id=?", (term_id,)).fetchone())

    def delete_term(self, term_id):
        with self.connect() as database:
            updated = database.execute("UPDATE artwork_terms SET deleted=1, updated_at=? WHERE id=? AND deleted=0",
                                       (timestamp(), term_id))
            if not updated.rowcount:
                raise ValueError("词条不存在或已删除。")
        return {"id": term_id}
