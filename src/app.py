"""本地 HTTP 入口，提供页面、提示词拼装、词库文件转换及工作流存储 API。"""
import json
import os
import sqlite3
from urllib.parse import urlsplit
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zipfile import BadZipFile
from xml.etree.ElementTree import ParseError

from openpyxl.utils.exceptions import InvalidFileException

from workflow_store import WorkflowStore, RevisionConflict
from artwork_store import ArtworkStore

from term_files import read_terms, write_terms

ROOT = Path(__file__).resolve().parent
FIELDS = {
    "subject": "主体", "hair": "头发", "action": "姿态与动作", "scene": "场景",
    "style": "风格", "frame": "构图", "light": "光线与色彩", "text": "画面文字",
    "reference": "参考图要求", "motion": "镜头运动", "sequence": "动作过程",
    "sound": "声音", "duration": "时长", "ratio": "画幅",
}
TARGETS = {
    "nano": ("image", "生成一张图片。"),
    "gpt": ("image", "创作一张符合以下画面要求的图片。"),
    "video": ("video", "生成一段视频，保持主体与场景在镜头中的连贯性。"),
}
VIDEO_FIELDS = {"motion", "sequence", "sound", "duration"}


def compose(data):
    """按所选媒体类型拼装文本，图片输出会略过视频专属字段。"""
    target = data.get("target", "nano")
    mode, instruction = TARGETS.get(target, TARGETS["nano"])
    idea = data.get("idea", "").strip()
    details = [
        f"{label}：{data[key].strip()}"
        for key, label in FIELDS.items()
        if (mode == "video" or key not in VIDEO_FIELDS) and data.get(key, "").strip()
    ]
    negative = data.get("negative", "").strip()
    positive = "\n".join([instruction, *([idea] if idea else []), *details]) if idea or details else ""
    combined = "\n\n".join(filter(None, [positive, f"画面中请避免：{negative}" if negative else ""]))
    return {"positive": positive, "negative": negative, "combined": combined}


class Handler(BaseHTTPRequestHandler):
    def send_content(self, status, content, mime):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        request_path = urlsplit(self.path).path
        if request_path == "/api/artwork/terms":
            self.artwork_terms_request()
            return
        if request_path.startswith(("/api/workspaces/", "/api/artwork/workspaces/")):
            self.workspace_request()
            return
        if request_path == "/":
            self.send_content(200, (ROOT / "index.html").read_bytes(), "text/html; charset=utf-8")
        elif request_path in {"/game-model.mjs", "/game-workflow.mjs", "/game-canvas.mjs", "/game-spec.mjs", "/game-storage.mjs",
                              "/artwork-model.mjs", "/artwork-workflow.mjs"}:
            self.send_content(200, (ROOT / request_path[1:]).read_bytes(), "text/javascript; charset=utf-8")
        elif request_path == "/artwork-spec.json":
            self.send_content(200, (ROOT / request_path[1:]).read_bytes(), "application/json; charset=utf-8")
        elif request_path == "/artwork.css":
            self.send_content(200, (ROOT / request_path[1:]).read_bytes(), "text/css; charset=utf-8")
        else:
            self.send_error(404)

    def do_PUT(self):
        if urlsplit(self.path).path.startswith("/api/artwork/terms/"):
            self.artwork_terms_request()
        else:
            self.workspace_request()

    def do_DELETE(self):
        if urlsplit(self.path).path.startswith("/api/artwork/terms/"):
            self.artwork_terms_request()
        else:
            self.send_error(404)

    def artwork_terms_request(self):
        try:
            store = self.server.artwork_store
            if self.command == "GET":
                result = store.terms()
            elif self.command == "DELETE":
                result = store.delete_term(int(urlsplit(self.path).path.rsplit("/", 1)[-1]))
            else:
                if self.headers.get_content_type() != "application/json":
                    self.send_error(415)
                    return
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 32000:
                    raise ValueError("词库请求体积无效。")
                term_id = int(urlsplit(self.path).path.rsplit("/", 1)[-1]) if self.command == "PUT" else None
                result = store.add_term(json.loads(self.rfile.read(size)), term_id)
            self.send_content(200, json.dumps(result, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
        except (ValueError, UnicodeError) as error:
            self.send_content(400, json.dumps({"error": str(error)}, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
        except sqlite3.Error:
            self.send_content(503, '{"error":"原画词库数据库暂时不可用。"}'.encode("utf-8"), "application/json; charset=utf-8")

    def workspace_request(self):
        """分派工作区读写和备份请求，冲突返回 409，存储异常返回 503。"""
        try:
            parts = urlsplit(self.path).path.strip("/").split("/")
            store = self.server.workflow_store
            if parts[:3] == ["api", "artwork", "workspaces"]:
                store = self.server.artwork_store
                parts.pop(1)
            if len(parts) < 3 or parts[:2] != ["api", "workspaces"]:
                self.send_error(404)
                return
            workspace = parts[2]
            if self.command == "GET" and len(parts) == 3:
                result = store.read(workspace)
            elif self.command == "GET" and len(parts) == 4 and parts[3] == "backups":
                result = store.backups(workspace)
            elif self.command == "GET" and len(parts) == 5 and parts[3] == "backups":
                result = store.backup(workspace, int(parts[4]))
            elif self.command == "PUT" and len(parts) == 3:
                if self.headers.get_content_type() != "application/json":
                    self.send_error(415)
                    return
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 64_000_000:
                    raise ValueError("工作区请求须小于 64 MB。")
                body = json.loads(self.rfile.read(size))
                if not isinstance(body, dict) or not isinstance(body.get("checkpoint", False), bool):
                    raise ValueError("存储请求格式无效。")
                reason = body.get("reason", "手动备份")
                if not isinstance(reason, str):
                    raise ValueError("备份说明格式无效。")
                result = store.write(workspace, body.get("revision"), body.get("state"),
                                                          body.get("checkpoint", False), reason)
            else:
                self.send_error(404)
                return
            self.send_content(200, json.dumps(result, ensure_ascii=False).encode("utf-8"),
                              "application/json; charset=utf-8")
        except RevisionConflict as error:
            self.send_content(409, json.dumps({"error": str(error)}, ensure_ascii=False).encode("utf-8"),
                              "application/json; charset=utf-8")
        except (ValueError, UnicodeError) as error:
            self.send_content(400, json.dumps({"error": str(error)}, ensure_ascii=False).encode("utf-8"),
                              "application/json; charset=utf-8")
        except sqlite3.Error:
            self.send_content(503, '{"error":"本机数据库暂时无法写入，请导出备份后重试。"}'.encode("utf-8"),
                              "application/json; charset=utf-8")

    def do_POST(self):
        if urlsplit(self.path).path == "/api/artwork/terms":
            self.artwork_terms_request()
            return
        if self.path in {"/api/terms/import/md", "/api/terms/import/xlsx",
                         "/api/terms/export/md", "/api/terms/export/xlsx"}:
            self.transfer_terms()
            return
        if self.path != "/api/compose":
            self.send_error(404)
            return
        if self.headers.get_content_type() != "application/json":
            self.send_error(415)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 65536:
                self.send_error(413)
                return
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict) or any(not isinstance(value, str) for value in data.values()):
                raise ValueError("Expected an object of strings")
        except (ValueError, UnicodeError):
            self.send_error(400)
            return
        encoded = json.dumps(compose(data), ensure_ascii=False).encode("utf-8")
        self.send_content(200, encoded, "application/json; charset=utf-8")


    def transfer_terms(self):
        """限制输入体积并转换文件，解析错误以可显示的 JSON 信息返回。"""
        _, _, _, action, kind = self.path.split("/")
        expected = "application/json" if action == "export" else "application/octet-stream"
        if self.headers.get_content_type() != expected:
            self.send_error(415)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 2_000_000:
                raise ValueError("文件或导出请求须小于 2 MB。")
            content = self.rfile.read(size)
            if action == "import":
                body = json.dumps(read_terms(content, kind), ensure_ascii=False).encode("utf-8")
                mime = "application/json; charset=utf-8"
            else:
                rows = json.loads(content)
                if not isinstance(rows, list) or any(not isinstance(row, list) for row in rows):
                    raise ValueError("导出数据格式不正确。")
                body = write_terms(rows, kind)
                mime = ("text/markdown; charset=utf-8" if kind == "md" else
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        except (ValueError, BadZipFile, ParseError, InvalidFileException, KeyError, IndexError) as error:
            message = str(error) if isinstance(error, ValueError) and not isinstance(error, UnicodeError) else "文件格式无法读取。"
            body = json.dumps({"error": message}, ensure_ascii=False).encode("utf-8")
            self.send_content(400, body, "application/json; charset=utf-8")
            return
        self.send_content(200, body, mime)


if __name__ == "__main__":
    print("PromptFlows: http://127.0.0.1:8765", flush=True)
    with ThreadingHTTPServer(("127.0.0.1", 8765), Handler) as server:
        data_dir = Path(os.environ.get("PROMPTFLOWS_DATA_DIR", ROOT.parent / "data"))
        server.workflow_store = WorkflowStore(data_dir)
        server.artwork_store = ArtworkStore(data_dir / "artwork")
        server.serve_forever()
