"""Excel 与 Markdown 的词库交换格式。导入先校验，再由页面去重和入库。"""
from html import escape, unescape
from io import BytesIO
from zipfile import ZipFile

from openpyxl import Workbook, load_workbook

HEADERS = ("维度", "分类", "词条")
LIMIT = 5000


def validate(rows):
    """验证统一的三列表格格式，返回清理后的词条行。"""
    rows = [tuple(row) for row in rows if any(value not in (None, "") for value in row)]
    if not rows or rows[0] != HEADERS:
        raise ValueError("表头应为：维度、分类、词条。")
    if len(rows) > LIMIT + 1:
        raise ValueError("一次最多导入 5000 条。")
    result = []
    for number, row in enumerate(rows[1:], 2):
        if len(row) != 3 or any(not isinstance(value, str) or not value.strip() or
                               len(value.strip()) > 100 or len(value.splitlines()) != 1 for value in row):
            raise ValueError(f"第 {number} 行需要三个非空文本字段，每项最多 100 字。")
        result.append([value.strip() for value in row])
    return result


def read_terms(content, kind):
    """读取首个工作表或 Markdown 表格，并限制解包体积和记录数量。"""
    if kind == "xlsx":
        stream = BytesIO(content)
        with ZipFile(stream) as archive:
            if sum(item.file_size for item in archive.infolist()) > 32_000_000:
                raise ValueError("Excel 解包后体积过大。")
        workbook = load_workbook(stream, read_only=True, data_only=True, keep_links=False)
        try:
            return validate(workbook.worksheets[0].iter_rows(max_row=LIMIT + 2, max_col=3, values_only=True))
        finally:
            workbook.close()

    rows = []
    for line in content.decode("utf-8-sig").splitlines():
        line = line.strip()
        if not (line.startswith("|") and line.endswith("|")):
            continue
        cells = [unescape(cell.strip()) for cell in line[1:-1].split("|")]
        if all(cell.strip(":- ") == "" for cell in cells):
            continue
        rows.append(cells)
    return validate(rows)


def write_terms(rows, kind):
    """输出可重新导入的表格，Excel 单元格始终按文本写入。"""
    cleaned = validate([HEADERS, *rows])
    if kind == "md":
        lines = [HEADERS, ("---",) * 3, *cleaned]
        return ("\n".join("| " + " | ".join(escape(value).replace("|", "&#124;") for value in row) + " |"
                          for row in lines) + "\n").encode("utf-8")
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "词库"
    for row in [HEADERS, *cleaned]:
        sheet.append(row)
        for cell in sheet[sheet.max_row]:
            cell.data_type = "s"
    sheet.freeze_panes = "A2"
    for column in ("A", "B", "C"):
        sheet.column_dimensions[column].width = 24
    stream = BytesIO()
    workbook.save(stream)
    workbook.close()
    return stream.getvalue()
