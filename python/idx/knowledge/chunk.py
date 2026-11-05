"""Unit chunks for the knowledge index (ADR-0008, D15-A).

One chunk per glossary row, Trestle field, schema column, metric, method rule,
primer subsection, or saved market summary. Each chunk carries a one-line
header naming its document and section so a short row still retrieves on its
document's context, plus the term it defines and the aliases users say for it.

The sources are the extracted text of the two PDFs (`knowledge/text/`), the
schema notes (`docs/data-schema.md`) and column lists, the metric definitions
exported from `src/agents/market-analytics/metrics.ts`, the hand-written
method rules (`knowledge/method.md`), and the dated summaries
(`knowledge/summaries/`). The training document is never a source.
"""

from __future__ import annotations

import json
import re
from collections import Counter
from dataclasses import asdict, dataclass, field
from pathlib import Path

from idx.db import REPO_ROOT

KNOWLEDGE_DIR = REPO_ROOT / "knowledge"
TEXT_DIR = KNOWLEDGE_DIR / "text"
CHUNK_DIR = KNOWLEDGE_DIR / "chunks"
SUMMARY_DIR = KNOWLEDGE_DIR / "summaries"
METHOD_PATH = KNOWLEDGE_DIR / "method.md"
METRICS_PATH = TEXT_DIR / "metrics.json"
COLUMNS_PATH = TEXT_DIR / "columns.json"
SCHEMA_DOC = REPO_ROOT / "docs" / "data-schema.md"

PRIMER_TITLE = "Real Estate Data Analyst Primer"
TRESTLE_TITLE = "Trestle Property field list (RESO standard)"
SCHEMA_TITLE = "IDX Exchange database schema"
METHOD_TITLE = "How this assistant computes its market numbers"
METRIC_TITLE = "Metric definition used by this assistant's market replies"

# Words users say for a term, applied to every chunk whose term matches (case-insensitive).
ALIASES: dict[str, list[str]] = {
    "DOM": ["days on market", "days-on-market", "time on market"],
    "CDOM": ["cumulative days on market", "CumulativeDaysOnMarket"],
    "Back on Market": ["BOM", "back-on-market"],
    "sale-to-list ratio": ["list-to-close ratio", "list to close", "sale to list", "close-to-list", "over asking", "list_to_close_pct"],
    "days on market": ["DOM", "avg_dom", "DaysOnMarket"],
    "AssociationFee": ["HOA fee", "HOA dues", "homeowners association fee"],
    "AssociationYN": ["HOA", "has an HOA"],
    "ClosePrice": ["sale price", "sold price", "closing price"],
    "ListPrice": ["asking price", "list price"],
    "OriginalListPrice": ["original asking price"],
    "LivingArea": ["square footage", "sq ft", "living area"],
    "BedroomsTotal": ["beds", "bedrooms"],
    "BathroomsTotalInteger": ["baths", "bathrooms"],
    "StandardStatus": ["status", "listing status"],
    "ListingKey": ["listing key", "primary key"],
    "PoolPrivateYN": ["pool"],
    "ViewYN": ["view"],
    "What Is an MLS?": ["MLS", "multiple listing service", "CRMLS"],
    "List Price vs. Close Price: Why the Difference Matters": ["sale-to-list ratio", "list-to-close ratio", "sale to list", "list to close", "list price", "close price", "over asking"],
    "Commission Structure and Agent Fields": ["commission", "commissions", "brokerage", "brokerages", "agent fields", "listing agent", "buyer's agent", "ListOfficeName", "BuyerOfficeName"],
    "How Agent Fees Are Actually Paid": ["agent fees", "who pays the agent", "commission paid"],
    "How to Interpret DOM": ["interpret DOM", "DOM interpreted", "high DOM", "low DOM", "DOM ranges", "what counts as high"],
    "How It Is Calculated": ["how DOM is calculated", "DOM calculated", "calculate DOM"],
    "Stage 3 — Purchase Agreement & Escrow": ["escrow", "contingency", "contingencies", "purchase agreement", "under contract"],
    "When Deals Fall Through": ["fall through", "fell through", "deal cancelled", "deal collapsed"],
    "Down Payment": ["PMI", "private mortgage insurance", "down payment"],
    "Single Family": ["SFR", "single-family", "single family residence", "SingleFamilyResidence"],
    "Condo": ["condominium", "Condominium"],
    "Multi-Family": ["multifamily", "MultiFamily", "duplex", "triplex"],
    "Manufactured": ["manufactured home", "ManufacturedOnLand", "mobile home"],
    "L_Keyword2": ["bedrooms", "beds"],
    "LM_Dec_3": ["bathrooms", "baths"],
    "LM_Int2_3": ["square footage", "living area", "sq ft"],
    "L_SystemPrice": ["asking price", "list price"],
    "L_Remarks": ["description", "remarks"],
    "price per square foot": ["ppsf", "price per sq ft", "$/sq ft", "avg_price_per_sqft"],
    "median sale price": ["median price", "median", "p50"],
    "average sale price": ["average price", "mean price", "avg_close_price"],
    "share sold over asking": ["over asking", "over_asking_pct", "bidding wars"],
    "closed sales": ["sold count", "sales volume", "sold_count"],
    "active listings": ["inventory", "homes for sale"],
    "price trend": ["trend", "price change", "momentum"],
    "price range": ["price bands", "quartiles", "p25", "p75"],
}

STOP_WORDS = {"a", "an", "the", "of", "and", "or", "to", "in", "on", "for", "is", "it", "with", "by", "as", "at", "from"}


@dataclass
class Chunk:
    chunk_id: str
    source: str  # primer | trestle | schema | method | metric | summary
    title: str  # document title for citations
    section: str
    term: str
    text: str
    aliases: list[str] = field(default_factory=list)
    meta: dict = field(default_factory=dict)

    @property
    def header(self) -> str:
        return f"{self.title}, {self.section}:" if self.section else f"{self.title}:"

    def embedding_text(self) -> str:
        return f"{self.header} {self.text}"

    def to_json(self) -> dict:
        d = asdict(self)
        d["header"] = self.header
        return d


def slug(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:60] or "x"


def squash(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def aliases_for(term: str, extra: list[str] | None = None) -> list[str]:
    out: list[str] = []
    for key, values in ALIASES.items():
        if key.lower() == term.lower():
            out.extend(values)
    for v in extra or []:
        if v and v.lower() != term.lower():
            out.append(v)
    seen: set[str] = set()
    unique = []
    for a in out:
        if a.lower() not in seen:
            seen.add(a.lower())
            unique.append(a)
    return unique


def split_long(text: str, max_words: int = 300) -> list[str]:
    """Split a long passage at sentence boundaries into pieces under max_words."""
    words = text.split()
    if len(words) <= max_words:
        return [text]
    sentences = re.split(r"(?<=[.!?])\s+", text)
    pieces, current = [], []
    for s in sentences:
        if current and len(" ".join(current).split()) + len(s.split()) > max_words:
            pieces.append(" ".join(current))
            current = []
        current.append(s)
    if current:
        pieces.append(" ".join(current))
    return pieces


# ---------------------------------------------------------------------------
# Primer: numbered sections, subsection headings, note boxes, three-column tables
# ---------------------------------------------------------------------------

SECTION_RE = re.compile(r"^(\d+)\.\s+(.+?)\s*$")
TABLE_HEADER_RE = re.compile(r"^\s*Field Name\s+Example Value\s+What It Means\s*$")
NOTE_RE = re.compile(r"^\s*([\U0001F300-\U0001FAFF☀-➿])\s*(.+?)\s*$")
BULLET_RE = re.compile(r"^\s*[•\-]\s+")


def _is_heading(line: str, prev_blank: bool) -> bool:
    if not prev_blank or line.startswith(" ") or BULLET_RE.match(line):
        return False
    text = line.strip()
    if not text or len(text) > 60 or text[-1] in ".,:;":
        return False
    if any(ch in text for ch in "$|=:") or re.search(r"\d{2,}", text):
        return False
    return True


def _column_starts(row: str) -> list[int]:
    return [m.start() for m in re.finditer(r"(?:^|(?<=\s{2}))\S", row)]


def _row_parts(line: str, starts: list[int]) -> list[str]:
    """Split a table line into the three columns by the first row's column starts."""
    parts = ["", "", ""]
    for m in re.finditer(r"\S(?:\S| (?! ))*", line):
        pos = m.start()
        col = 0
        for i, start in enumerate(starts):
            if pos >= start - 2:
                col = i
        parts[min(col, 2)] += (" " if parts[min(col, 2)] else "") + m.group(0)
    return parts


def parse_primer_table(lines: list[str]) -> list[dict]:
    """Rows of a Field Name / Example Value / What It Means table (wrapped cells joined)."""
    if not lines:
        return []
    starts = _column_starts(lines[0])
    if len(starts) < 3:
        starts = (starts + [0, 0, 0])[:3]
    rows: list[dict] = []
    for line in lines:
        parts = _row_parts(line, starts)
        if parts[0] and not line.startswith(" "):
            rows.append({"term": parts[0], "example": parts[1], "meaning": parts[2]})
        elif rows:
            for key, value in zip(("term", "example", "meaning"), parts):
                if value:
                    rows[-1][key] = squash(f"{rows[-1][key]} {value}")
    return rows


def _title_alias(example: str) -> str | None:
    words = example.split()
    if 1 <= len(words) <= 4 and all(w[:1].isupper() or w in STOP_WORDS for w in words) and re.fullmatch(r"[A-Za-z ]+", example):
        return example
    return None


def unique_id(chunk_id: str, taken: set[str]) -> str:
    """The same subsection can resume after a table; the second piece gets a suffix."""
    cid, n = chunk_id, 1
    while cid in taken:
        n += 1
        cid = f"{chunk_id}-{n}"
    taken.add(cid)
    return cid


def chunk_primer(text: str) -> list[Chunk]:
    lines = text.replace("\x0c", "").splitlines()  # form feeds mark page breaks inside tables
    chunks: list[Chunk] = []
    taken: set[str] = set()
    section_no, section_title, sub = 0, "", ""
    para: list[str] = []
    prev_blank = True
    i = 0

    def flush() -> None:
        nonlocal para
        body = squash(" ".join(para))
        para = []
        if not body or section_no == 0:
            return
        term = sub or section_title
        section = f"section {section_no} {section_title}"
        for n, piece in enumerate(split_long(body)):
            suffix = f"-{n + 1}" if n else ""
            cid = unique_id(f"primer:{section_no}:{slug(term)}{suffix}", taken)
            chunks.append(Chunk(cid, "primer", PRIMER_TITLE, f"{section}, {sub}" if sub else section, term, piece, aliases_for(term)))

    while i < len(lines):
        line = lines[i].rstrip()
        if not line.strip():
            prev_blank = True
            i += 1
            continue
        m = SECTION_RE.match(line)
        if m and not line.startswith(" "):
            flush()
            section_no, section_title, sub = int(m.group(1)), m.group(2), ""
            prev_blank = False
            i += 1
            continue
        if TABLE_HEADER_RE.match(line):
            flush()
            i += 1
            table: list[str] = []
            while i < len(lines) and lines[i].strip():
                table.append(lines[i].rstrip())
                i += 1
            for row in parse_primer_table(table):
                term = row["term"]
                alias = _title_alias(row["example"])
                body = f"{term}: {row['example']}. {row['meaning']}" if row["example"] else f"{term}: {row['meaning']}"
                section = f"section {section_no} {section_title}"
                chunks.append(Chunk(unique_id(f"primer:{section_no}:row-{slug(term)}", taken), "primer", PRIMER_TITLE, section, term, squash(body), aliases_for(term, [alias] if alias else None), {"example": row["example"]}))
            prev_blank = True
            continue
        note = NOTE_RE.match(line)
        if note:
            flush()
            sub = note.group(2)
            prev_blank = False
            i += 1
            continue
        if _is_heading(line, prev_blank):
            flush()
            sub = line.strip()
            prev_blank = False
            i += 1
            continue
        para.append(line.strip())
        prev_blank = False
        i += 1
    flush()
    return chunks


# ---------------------------------------------------------------------------
# Trestle: one field per block, description wrapped around the field line
# ---------------------------------------------------------------------------

PAGE_NOISE_RE = re.compile(r"^(Property\s+\d+/\d+/\d+|https://api-trestle\.corelogic\.com)")
FIELD_LINE_RE = re.compile(r"^ {6}([A-Z][A-Za-z0-9]*)(?:\s{2,}(.*))?$")
MARKERS = {"Key", "InKey"}
SIMPLE_TYPES = {"String", "Decimal", "Boolean", "DateTime", "Date", "Int32", "Int64", "Double", "Timestamp"}


PAGE_BREAK = "<<page>>"
DEFAULT_DESC_COL = 92


def _trestle_blocks(text: str) -> list[tuple[int, list[str]]]:
    """(page, lines) for every blank-separated block between the Fields and
    Expands headings; a page footer bumps the page so a description split by
    a page break can be rejoined to its field."""
    blocks: list[tuple[int, list[str]]] = []
    current: list[str] = []
    in_fields = False
    page = 1
    for raw in text.replace("\x0c", "").splitlines():
        line = raw.rstrip()
        stripped = line.strip()
        if stripped == "Fields" and line.startswith("    F"):
            in_fields = True
            continue
        if stripped == "Expands" and line.startswith("    E"):
            break
        if not in_fields:
            continue
        if PAGE_NOISE_RE.match(line):
            if current:
                blocks.append((page, current))
                current = []
            if line.startswith("https://"):
                page += 1
            continue
        if not stripped:
            if current:
                blocks.append((page, current))
                current = []
            continue
        current.append(line)
    if current:
        blocks.append((page, current))
    return _rejoin_orphans(blocks)


def _is_field_line(line: str) -> bool:
    m = FIELD_LINE_RE.match(line)
    return bool(m) and m.group(1) != "Field"


def _rejoin_orphans(blocks: list[tuple[int, list[str]]]) -> list[tuple[int, list[str]]]:
    """A block without a field line is description text cut off by a page break:
    at the end of a page it is the head of the next page's first field, at the
    start of a page it is the tail of the previous page's last field."""
    out: list[tuple[int, list[str]]] = []
    pending_head: list[str] = []
    for i, (page, block) in enumerate(blocks):
        if any(_is_field_line(l) for l in block):
            out.append((page, pending_head + block))
            pending_head = []
        elif i + 1 < len(blocks) and blocks[i + 1][0] != page:
            pending_head = block
        elif out:
            out[-1] = (out[-1][0], out[-1][1] + block)
    if pending_head and out:
        out[-1] = (out[-1][0], out[-1][1] + pending_head)
    return out


def _description_columns(blocks: list[tuple[int, list[str]]]) -> dict[int, int]:
    """Where the Description column starts on each page: the shallowest deep indentation seen there."""
    cols: dict[int, int] = {}
    for page, block in blocks:
        for l in block:
            if _is_field_line(l):
                continue
            indent = len(l) - len(l.lstrip())
            if indent >= 70:
                cols[page] = min(cols.get(page, indent), indent)
    return cols


def parse_trestle_fields(text: str) -> list[dict]:
    fields: list[dict] = []
    blocks = _trestle_blocks(text)
    desc_cols = _description_columns(blocks)
    for page, block in blocks:
        desc_col = desc_cols.get(page, DEFAULT_DESC_COL)
        field_idx = [i for i, l in enumerate(block) if _is_field_line(l)]
        # Each continuation line belongs to the nearest field line (descriptions are centered on it).
        for k, fi in enumerate(field_idx):
            lo = 0 if k == 0 else (field_idx[k - 1] + fi + 1) // 2
            hi = len(block) if k == len(field_idx) - 1 else (fi + field_idx[k + 1] + 1) // 2
            line = block[fi]
            name = FIELD_LINE_RE.match(line).group(1)
            region = line[len(name) + 6 : desc_col].split()
            first_desc = line[desc_col:].strip()
            above, below = [], []
            for j in range(lo, hi):
                if j == fi:
                    continue
                l = block[j]
                indent = len(l) - len(l.lstrip())
                if indent >= 70:
                    (above if j < fi else below).append(l.strip())
                    continue
                # Markers or a wrapped type sit left of the description column, possibly with description text after.
                region.extend(l[:desc_col].split())
                right = l[desc_col:].strip()
                if right:
                    (above if j < fi else below).append(right)
            markers = [t for t in region if t in MARKERS]
            tokens = [t for t in region if t not in MARKERS]
            size = tokens.pop() if tokens and re.fullmatch(r"\d+(\.\d+)?", tokens[-1]) else None
            description = squash(" ".join(above + ([first_desc] if first_desc else []) + below))
            fields.append({"name": name, "type": " ".join(tokens), "size": size, "key": "Key" in markers, "in_key_index": "InKey" in markers, "description": description})
    return fields


def chunk_trestle(text: str) -> list[Chunk]:
    chunks: list[Chunk] = []
    intro = []
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("ListingKey is the primary key") or s.startswith("The following fields are considered InKeyIndex"):
            intro.append(s)
        elif intro and s and not s.startswith("Fields") and len(intro) < 4 and s[0].islower():
            intro[-1] = squash(f"{intro[-1]} {s}")
        if s == "Fields":
            break
    if intro:
        chunks.append(Chunk("trestle:resource", "trestle", TRESTLE_TITLE, "Property resource", "Property resource", squash(" ".join(intro)), ["Trestle", "RESO", "Property resource", "primary key"]))
    for f in parse_trestle_fields(text):
        kind = f["type"] or "field"
        qualifiers = [kind]
        if f["size"]:
            qualifiers.append(f"size {f['size']}")
        if f["key"]:
            qualifiers.append("primary key")
        body = f"{f['name']} ({', '.join(qualifiers)}): {f['description'] or f['name']}"
        chunks.append(Chunk(f"trestle:{f['name']}", "trestle", TRESTLE_TITLE, "Fields", f["name"], body, aliases_for(f["name"], [_split_camel(f["name"])]), {"type": f["type"], "size": f["size"]}))
    return chunks


def _split_camel(name: str) -> str:
    if "_" in name or name.lower() == name:
        return ""
    words = re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", " ", name)
    return words.replace("YN", "yes/no").strip()


# ---------------------------------------------------------------------------
# Schema: docs/data-schema.md tables and the column lists
# ---------------------------------------------------------------------------

MD_TABLE_ROW_RE = re.compile(r"^\|(.+)\|\s*$")


def _md_tables(text: str) -> list[tuple[str, list[list[str]]]]:
    """(nearest heading, rows) for every markdown table; header and separator rows dropped."""
    out: list[tuple[str, list[list[str]]]] = []
    heading = ""
    rows: list[list[str]] = []
    for line in text.splitlines():
        if line.startswith("#"):
            if rows:
                out.append((heading, rows))
                rows = []
            heading = line.lstrip("# ").strip()
            continue
        m = MD_TABLE_ROW_RE.match(line)
        if m:
            cells = [c.strip() for c in m.group(1).split("|")]
            if all(set(c) <= set("-: ") for c in cells):
                continue
            rows.append(cells)
        elif rows:
            out.append((heading, rows))
            rows = []
    if rows:
        out.append((heading, rows))
    return out


def _md_sections(text: str) -> list[tuple[str, str]]:
    sections: list[tuple[str, list[str]]] = []
    for line in text.splitlines():
        if line.startswith("#"):
            sections.append((line.lstrip("# ").strip(), []))
        elif sections and not MD_TABLE_ROW_RE.match(line):
            sections[-1][1].append(line)
    return [(h, squash(" ".join(b))) for h, b in sections]


def chunk_schema_doc(text: str) -> list[Chunk]:
    chunks: list[Chunk] = []
    taken: set[str] = set()
    for heading, rows in _md_tables(text):
        table = "rets_property" if "rets_property" in heading else "california_sold" if "california_sold" in heading or "Sold homes" in heading else None
        if not table or not rows:
            continue
        header, body = rows[0], rows[1:]
        for cells in body:
            names = re.findall(r"`([^`]+)`", cells[0])
            if not names:
                continue
            term = names[0]
            detail = "; ".join(f"{header[i].lower()}: {c}" for i, c in enumerate(cells[1:], start=1) if c and i < len(header)).replace("`", "")
            label = ", ".join(names)
            chunk_text = f"{label} in {table}: {detail}" if detail else f"{label} in {table}"
            cid = unique_id(f"schema:{table}:{slug(term)}" + ("-coverage" if "Coverage" in header else ""), taken)
            chunks.append(Chunk(cid, "schema", SCHEMA_TITLE, f"table {table}", term, squash(chunk_text), aliases_for(term, names[1:] + [_split_camel(term)]), {"table": table}))
    for heading, body in _md_sections(text):
        if heading.startswith("Data schema") or not body or heading in {"rets_property (active listings)", "california_sold (closed sales)"}:
            continue
        for n, piece in enumerate(split_long(body)):
            chunks.append(Chunk(f"schema:notes:{slug(heading)}{'-' + str(n + 1) if n else ''}", "schema", SCHEMA_TITLE, heading, heading, piece, aliases_for(heading)))
    return chunks


COLUMN_GROUPS: list[tuple[str, re.Pattern[str]]] = [
    ("representation (agents and offices)", re.compile(r"Agent|Office|LA1_|LO1_", re.I)),
    ("location", re.compile(r"Address|City|Zip|Postal|State|Latitude|Longitude|County|Subdivision|School|Parcel|Region|latlon", re.I)),
    ("sale and listing", re.compile(r"Price|Date|Status|DaysOnMarket|ListingKey|L_ListingID|L_DisplayId|Timestamp|L_Class|L_Type_|PropertyType|PropertySubType|Terms|Conditions|Disclosures|up_date|active_check|OnMarket|BackOnMarket|Occupant|Photo|Keyword1|Keyword5|Keyword7", re.I)),
    ("home", re.compile(r".", re.I)),
]


def group_columns(columns: list[tuple[str, str]]) -> dict[str, list[str]]:
    groups: dict[str, list[str]] = {}
    for name, ctype in columns:
        for label, pattern in COLUMN_GROUPS:
            if pattern.search(name):
                groups.setdefault(label, []).append(f"{name} ({ctype})")
                break
    return groups


def chunk_columns(columns_by_table: dict[str, list[tuple[str, str]]]) -> list[Chunk]:
    chunks: list[Chunk] = []
    for table, columns in columns_by_table.items():
        groups = group_columns(columns)
        n = len(columns)
        summary = f"{table} has {n} columns: " + "; ".join(f"{label}: {', '.join(cols)}" for label, cols in groups.items()) + "."
        role = "closed sales (sold homes)" if table == "california_sold" else "active listings (homes for sale)"
        intro = f"The table {table} holds {role}. "
        pieces = split_long(intro + summary, max_words=260)
        for i, piece in enumerate(pieces):
            cid = f"schema:columns:{table}" + (f"-{i + 1}" if i else "")
            aliases = [f"columns in {table}", f"columns are in {table}", f"columns does {table} have", f"columns of {table}", f"fields in {table}", f"{table} fields", f"{table} columns", f"what is in {table}", f"{table} schema", f"{table} table"]
            chunks.append(Chunk(cid, "schema", SCHEMA_TITLE, f"columns of {table}", f"{table} columns", piece, aliases, {"table": table, "count": n}))
    return chunks


def read_columns(engine=None) -> dict[str, list[tuple[str, str]]]:
    """Column lists from information_schema (written to columns.json) or from the saved file."""
    if engine is not None:
        from sqlalchemy import text as sql

        out: dict[str, list[tuple[str, str]]] = {}
        with engine.connect() as conn:
            for table in ("rets_property", "california_sold"):
                rows = conn.execute(
                    sql("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = :t ORDER BY ordinal_position"),
                    {"t": table},
                ).all()
                out[table] = [(str(r[0]), str(r[1])) for r in rows]
        TEXT_DIR.mkdir(parents=True, exist_ok=True)
        COLUMNS_PATH.write_text(json.dumps(out, indent=1), encoding="utf-8")
        return out
    if COLUMNS_PATH.exists():
        data = json.loads(COLUMNS_PATH.read_text(encoding="utf-8"))
        return {t: [tuple(c) for c in cols] for t, cols in data.items()}
    return {}


# ---------------------------------------------------------------------------
# Method rules, metric definitions, and saved summaries
# ---------------------------------------------------------------------------


def chunk_method(text: str) -> list[Chunk]:
    """One chunk per `##` section of knowledge/method.md; an `Aliases:` line lists the words users say."""
    chunks: list[Chunk] = []
    heading, lines = "", []

    def flush() -> None:
        aliases = [a.strip() for l in lines if l.startswith("Aliases:") for a in l[len("Aliases:") :].split(",")]
        body = squash(" ".join(l for l in lines if not l.startswith("Aliases:")))
        if heading and body:
            chunks.append(Chunk(f"method:{slug(heading)}", "method", METHOD_TITLE, heading, heading, body, aliases_for(heading, [a for a in aliases if a])))

    for line in text.splitlines():
        if line.startswith("## "):
            flush()
            heading, lines = line[3:].strip(), []
        elif line.startswith("#"):
            flush()
            heading, lines = "", []
        elif heading:
            lines.append(line.rstrip())
    flush()
    return chunks


def chunk_metrics(metrics: list[dict]) -> list[Chunk]:
    chunks: list[Chunk] = []
    for m in metrics:
        unit = {"usd": "dollars", "usd_per_sqft": "dollars per square foot", "days": "days", "pct": "percent", "count": "a count"}.get(m["unit"], m["unit"])
        if m["id"] == "trend":
            sample = "Withheld, not cautioned, unless each compared side has at least 20 sales."
        elif m["id"] == "inventory":
            sample = "Shown only when the city has at least 20 active listings in the feed."
        else:
            sample = f"The reply cautions when fewer than 10 sales are in the window; this metric's own minimum is {m['minSales']}."
        body = f"{m['label']} ({m['id']}, measured in {unit}): {m['definition']} A higher value means {m['higherMeans']}. {sample}"
        chunks.append(Chunk(f"metric:{m['id']}", "metric", METRIC_TITLE, m["label"], m["label"], squash(body), aliases_for(m["label"], [m["id"], m["id"].replace("_", " ")]), {"unit": m["unit"], "minSales": m["minSales"]}))
    return chunks


SUMMARY_FRONT_RE = re.compile(r"^---\n(.*?)\n---\n", re.S)


def parse_summary(text: str) -> tuple[dict, str]:
    m = SUMMARY_FRONT_RE.match(text)
    if not m:
        return {}, text.strip()
    meta = {}
    for line in m.group(1).splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip()] = v.strip()
    return meta, text[m.end() :].strip()


def _summary_body(body: str) -> str:
    """The summary without its markdown scaffolding: the title line goes (the header carries it),
    section headings become WhatsApp bold, so the chunk reads as the chat reply it came from."""
    lines = []
    for line in body.splitlines():
        if line.startswith("# "):
            continue
        if line.startswith("## "):
            lines.append(f"*{line[3:].strip()}*")
        else:
            lines.append(line)
    return "\n".join(lines).strip()


def chunk_summaries(files: list[Path]) -> list[Chunk]:
    chunks: list[Chunk] = []
    for path in sorted(files):
        meta, body = parse_summary(path.read_text(encoding="utf-8"))
        body = _summary_body(body)
        city = meta.get("city") or path.stem
        generated, through = meta.get("generated", "unknown date"), meta.get("data_through", "unknown")
        section = f"{city} summary generated {generated}, sales data through {through}"
        term = f"{city} summary"
        for n, piece in enumerate(split_long(body, max_words=320)):
            chunks.append(Chunk(f"summary:{path.stem}{'-' + str(n + 1) if n else ''}", "summary", "This assistant's saved market summary", section, term, piece, [city, f"your {city} summary", f"what you said about {city}"], {**meta, "file": path.name}))
    return chunks


# ---------------------------------------------------------------------------
# Writing
# ---------------------------------------------------------------------------

TRAINING_FOOTER = "Confidential — IDX Exchange"


def write_chunks(name: str, chunks: list[Chunk], out_dir: Path = CHUNK_DIR) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{name}.jsonl"
    with path.open("w", encoding="utf-8") as fh:
        for c in chunks:
            fh.write(json.dumps(c.to_json(), ensure_ascii=False) + "\n")
    return path


def read_chunks(path: Path) -> list[Chunk]:
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            d = json.loads(line)
            d.pop("header", None)
            out.append(Chunk(**d))
    return out


def check_corpus(chunks: list[Chunk]) -> list[str]:
    """Problems that must block indexing: duplicate ids, empty text, training-document text."""
    problems = []
    counts = Counter(c.chunk_id for c in chunks)
    for cid, n in counts.items():
        if n > 1:
            problems.append(f"duplicate chunk id {cid} ({n})")
    for c in chunks:
        if not c.text.strip():
            problems.append(f"empty chunk {c.chunk_id}")
        if TRAINING_FOOTER in c.text or "Hand-Holding Edition" in c.text:
            problems.append(f"training-document text in {c.chunk_id}")
    return problems


# ---------------------------------------------------------------------------
# The manifest: which source files the chunks were built from (D21)
# ---------------------------------------------------------------------------

MANIFEST_PATH = CHUNK_DIR / "manifest.json"


def file_hash(path: Path) -> str:
    import hashlib

    return hashlib.sha256(path.read_bytes()).hexdigest()[:16]


def source_files() -> dict[str, Path]:
    """Every file the chunk build reads, by a stable name."""
    files = {
        "primer": TEXT_DIR / "primer.txt",
        "trestle": TEXT_DIR / "trestle.txt",
        "schema_doc": SCHEMA_DOC,
        "columns": COLUMNS_PATH,
        "metrics": METRICS_PATH,
        "method": METHOD_PATH,
    }
    if SUMMARY_DIR.exists():
        for path in sorted(SUMMARY_DIR.glob("*.md")):
            files[f"summary:{path.name}"] = path
    return files


def build_manifest(files: dict[str, Path], chunk_files: dict[str, Path], built_at: str) -> dict:
    def rel(p: Path) -> str:
        try:
            return str(p.relative_to(REPO_ROOT))
        except ValueError:
            return str(p)

    return {
        "built_at": built_at,
        "sources": {name: {"path": rel(p), "sha256": file_hash(p) if p.exists() else None} for name, p in files.items()},
        "chunks": {name: {"path": rel(p), "sha256": file_hash(p)} for name, p in chunk_files.items()},
    }


def write_manifest(manifest: dict, path: Path = MANIFEST_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n", encoding="utf-8")


def read_manifest(path: Path = MANIFEST_PATH) -> dict | None:
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except ValueError:
        return None


def stale_sources(manifest: dict, root: Path = REPO_ROOT) -> list[str]:
    """Sources that changed, appeared, or vanished since the chunks were built (week 8's common mistake)."""
    problems = []
    recorded = manifest.get("sources", {})
    for name, entry in recorded.items():
        path = root / entry["path"]
        if not path.exists():
            if entry.get("sha256") is not None:
                problems.append(f"{name}: {entry['path']} is missing")
            continue
        if entry.get("sha256") is None:
            problems.append(f"{name}: {entry['path']} appeared after the chunks were built")
        elif file_hash(path) != entry["sha256"]:
            problems.append(f"{name}: {entry['path']} changed after the chunks were built")
    current = source_files() if root == REPO_ROOT else {}
    for name in current:
        if name not in recorded and current[name].exists():
            problems.append(f"{name}: {current[name].relative_to(root)} is not in the chunk build")
    return problems


def stale_chunk_files(manifest: dict, root: Path = REPO_ROOT) -> list[str]:
    """Chunk files rewritten since this manifest was recorded (the index is older than the chunks)."""
    problems = []
    for name, entry in manifest.get("chunks", {}).items():
        path = root / entry["path"]
        if not path.exists():
            problems.append(f"{name}: {entry['path']} is missing")
        elif file_hash(path) != entry["sha256"]:
            problems.append(f"{name}: {entry['path']} was rebuilt after the index was written")
    return problems
