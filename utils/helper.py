from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
import os
from datetime import datetime, timedelta, timezone
import jwt
import re
from uuid import UUID
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from database.models import User, Role, Roles
from pinecone import Pinecone
from pathlib import Path
import textwrap


_hasher = PasswordHasher()
SECRET_KEY = os.getenv("JWT_SECRET_KEY")
ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")
JWT_EXPIRE_DAYS= int(os.getenv("JWT_EXPIRE_DAYS", "7"))
DIRECTIVE = re.compile(r"^(\s*)\.\.\s+([\w:+-]+)::\s*(.*)$")
COMMENT = re.compile(r"^\s*\.\.(\s|$)")        # comments, .. _label:, substitutions
OPTION = re.compile(r"^\s+:[\w-]+:(\s|$)")     # ":maxdepth: 2" style option lines
ROLE = re.compile(r":[\w:+.-]+:`([^`]+)`")

DROP = {"toctree", "image", "figure", "include", "literalinclude", "contents",
        "currentmodule", "module", "highlight", "index", "only", "rst-class",
        "cssclass", "sectionauthor", "codeauthor", "productionlist", "raw", "meta"}
CODE = {"code-block", "sourcecode", "code", "console", "parsed-literal"}
ADMON = {"note", "warning", "seealso", "important", "tip", "caution",
         "danger", "hint", "attention", "admonition"}

# Authentication Helpers

def hash_password(password:str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, hashed_password: str) -> bool:
    try:
        return _hasher.verify(hashed_password, password)   # hash first
    except (VerificationError, InvalidHashError):
        return False

def create_access_token(user_id, role: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "role": role,
        "type": "access",
        "iat": now,
        "exp": now + timedelta(days=JWT_EXPIRE_DAYS),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def verify_token(token: str) -> str | None:
    """Return the user id from a valid access token, otherwise None."""
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        return None
    if payload.get("type") != "access":
        return None
    return payload.get("sub")


bearer = HTTPBearer(auto_error=False)


async def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> User:
    unauthorized = HTTPException(
        status_code=401, detail="Not authenticated", headers={"WWW-Authenticate": "Bearer"}
    )
    if creds is None:
        raise unauthorized

    user_id = verify_token(creds.credentials)
    if not user_id:
        raise unauthorized

    try:
        uid = UUID(user_id)
    except ValueError:
        raise unauthorized

    user = await User.get_or_none(id=uid).select_related("role")
    if user is None:
        raise unauthorized
    return user


async def require_admin_access(user: User = Depends(get_current_user)) ->User:
    if user.role.role_name != Roles.ADMIN:
        raise HTTPException(status_code=403, detail="Admin access is required to complete this operation")
    return user

# Pinecone Helpers

PINECONE_API_KEY = os.getenv("PINECONE_API_KEY")
PINECONE_INDEX = os.getenv("PINECONE_INDEX", "knowledge-ops")
PINECONE_NAMESPACE = os.getenv("PINECONE_NAMESPACE", "django-docs")
DOCS_DIR = os.getenv("DOCS_DIR")

pc = Pinecone(api_key=PINECONE_API_KEY)


def get_index():
    return pc.Index(PINECONE_INDEX)


EXCLUDE_DIRS = {d.strip() for d in os.getenv("EXCLUDE_DIRS", "").split(",") if d.strip()}


def scan_docs(limit_files: int | None = None) -> list[tuple[str, str]]:
    """Return [(relative_path, text)] for every .txt file, in a stable order."""
    docs_dir = Path(DOCS_DIR)
    results = []
    for path in sorted(docs_dir.rglob("*.txt")):
        rel = path.relative_to(docs_dir)
        if any(part in EXCLUDE_DIRS for part in rel.parts[:-1]):
            continue
        text = path.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n")
        if not text.strip():
            continue
        results.append((rel.as_posix(), text))
        if limit_files and len(results) >= limit_files:
            break
    return results


import re

# a line made of one repeated punctuation character (3 or more)
ADORN = re.compile(r"^([=\-`:'\"~^_*+#<>.])\1{2,}\s*$")


def split_sections(text: str, fallback_title: str) -> tuple[str, list[tuple[str, str]]]:
    """Return (page_title, [(heading_path, body), ...])."""
    lines = text.split("\n")
    sections, stack, levels, body = [], [], {}, []
    path = fallback_title
    page_title = None

    def flush():
        content = "\n".join(body).strip()
        if content:
            sections.append((path, content))
        body.clear()

    i = 0
    while i < len(lines):
        line = lines[i]
        nxt = lines[i + 1] if i + 1 < len(lines) else ""
        nxt2 = lines[i + 2] if i + 2 < len(lines) else ""
        style = title = None
        consumed = 0

        # overline + title + underline
        if (ADORN.match(line) and nxt.strip() and not nxt[0].isspace()
                and not ADORN.match(nxt) and ADORN.match(nxt2) and nxt2[0] == line[0]
                and len(nxt2.rstrip()) >= len(nxt.rstrip())):
            style, title, consumed = ("over", line[0]), nxt.strip(), 3
        # title + underline
        elif (line.strip() and not line[0].isspace() and not ADORN.match(line)
                and not line.startswith("..") and ADORN.match(nxt)
                and len(nxt.rstrip()) >= len(line.rstrip())):
            style, title, consumed = ("under", nxt[0]), line.strip(), 2

        if style:
            flush()
            level = levels.setdefault(style, len(levels))
            stack = stack[:level] + [title]
            path = " > ".join(stack)
            page_title = page_title or title
            i += consumed
        else:
            body.append(line)
            i += 1

    flush()
    return page_title or fallback_title, sections


def _block(lines, start, indent):
    """Lines after `start` that are indented deeper than `indent`. Returns (block, next_index)."""
    j, block = start, []
    while j < len(lines):
        ln = lines[j]
        if not ln.strip() or len(ln) - len(ln.lstrip()) > indent:
            block.append(ln)
            j += 1
        else:
            break
    while block and not block[-1].strip():
        block.pop()
        j -= 1
    return block, j


def _process(lines):
    out, i = [], 0
    while i < len(lines):
        line = lines[i]
        m = DIRECTIVE.match(line)
        if not m:
            if COMMENT.match(line):
                _, i = _block(lines, i + 1, len(line) - len(line.lstrip()))
            else:
                out.append(line)
                i += 1
            continue

        indent, name, arg = len(m.group(1)), m.group(2).lower(), m.group(3).strip()
        block, i = _block(lines, i + 1, indent)
        k = 0
        while k < len(block) and OPTION.match(block[k]):
            k += 1
        raw = textwrap.dedent("\n".join(block[k:])).strip("\n")

        if name in DROP:
            continue
        if name in CODE:
            out += ["", "```", raw, "```", ""]
            continue

        body = "\n".join(_process(raw.split("\n"))).strip()
        short = name.split(":")[-1]
        if name in ADMON:
            label = "See also" if short == "seealso" else short.capitalize()
            out += ["", f"{label}: {(arg + ' ') if arg else ''}{body}".strip(), ""]
        elif short in ("versionadded", "versionchanged", "deprecated"):
            word = {"versionadded": "Added in", "versionchanged": "Changed in",
                    "deprecated": "Deprecated since"}[short]
            out += ["", f"{word} {arg}{(': ' + body) if body else '.'}", ""]
        else:  # API directives: method, attribute, setting, templatefilter, ...
            if arg:
                out += ["", f"{short}: {arg}"]
            if body:
                out += ["", body, ""]
    return out


def _role_sub(m):
    inner = m.group(1)
    mt = re.match(r"^(.*?)\s*<([^<>]+)>$", inner, re.S)
    if mt and mt.group(1).strip():
        return mt.group(1).strip()          # :ref:`text <label>` -> text
    target = mt.group(2) if mt else inner.strip()
    if target.startswith("~"):
        return target[1:].split(".")[-1]    # :class:`~a.b.Model` -> Model
    return target.lstrip("!")


def _clean_inline(text):
    text = ROLE.sub(_role_sub, text)
    text = re.sub(r"`([^`<]+?)\s*<[^>]+>`_{1,2}", r"\1", text)   # `text <url>`_
    text = re.sub(r"`([^`]+)`_{1,2}", r"\1", text)               # `name`_
    text = re.sub(r"(?m)^\s*::\s*$", "", text)                   # lone "::"
    text = re.sub(r"(?m)\s*::\s*$", ":", text)
    text = text.replace("``", "")
    return text


def clean_rst(text: str) -> str:
    text = "\n".join(_process(text.split("\n")))
    parts = re.split(r"(```.*?```)", text, flags=re.S)   # never touch code fences
    text = "".join(p if i % 2 else _clean_inline(p) for i, p in enumerate(parts))
    return re.sub(r"\n{3,}", "\n\n", text).strip()


MIN_SECTION = 300   # sections shorter than this merge into the previous one
TARGET = 1800       # chunk size to aim for (about 450 tokens)
HARD = 2500         # a single block longer than this gets split
MIN_CHUNK = 50      # drop chunks shorter than this


def _clean_heading(h: str) -> str:
    return _clean_inline(h).replace("``", "").strip()


def _blocks(text):
    """Paragraphs; a code fence is one block, and indented paragraphs stay with the one before."""
    raw, buf, in_fence = [], [], False

    def flush():
        s = "\n".join(buf).strip("\n")
        if s.strip():
            raw.append(s)
        buf.clear()

    for line in text.split("\n"):
        if line.startswith("```"):
            if in_fence:
                buf.append(line); flush(); in_fence = False
            else:
                flush(); buf.append(line); in_fence = True
        elif in_fence:
            buf.append(line)
        elif not line.strip():
            flush()
        else:
            buf.append(line)
    flush()

    blocks = []
    for b in raw:
        if blocks and b[0].isspace():
            blocks[-1] += "\n\n" + b
        else:
            blocks.append(b)
    return blocks


def _split_big(block):
    if len(block) <= HARD:
        return [block]
    lines = block.split("\n")
    fenced = lines[0].startswith("```") and lines[-1].startswith("```")
    if fenced:
        lines = lines[1:-1]
    pieces, cur, size = [], [], 0
    for ln in lines:
        if cur and size + len(ln) + 1 > TARGET:
            pieces.append("\n".join(cur)); cur, size = [], 0
        cur.append(ln); size += len(ln) + 1
    if cur:
        pieces.append("\n".join(cur))
    return [f"```\n{p}\n```" for p in pieces] if fenced else pieces


def _pack(blocks):
    chunks, cur, size = [], [], 0
    for b in blocks:
        for piece in _split_big(b):
            if cur and size + len(piece) > TARGET:
                chunks.append("\n\n".join(cur)); cur, size = [], 0
            cur.append(piece); size += len(piece) + 2
    if cur:
        chunks.append("\n\n".join(cur))
    return chunks


def chunk_file(rel_path: str, text: str) -> list[dict]:
    title, sections = split_sections(text, rel_path)
    title = _clean_heading(title)

    merged = []   # [heading_path, text]
    for path, body in sections:
        body = clean_rst(body)
        if not body:
            continue
        path = _clean_heading(path)
        if merged and len(body) < MIN_SECTION and len(merged[-1][1]) + len(body) <= TARGET:
            merged[-1][1] += f"\n\n{path.split(' > ')[-1]}\n{body}"   # keep the small section's heading
        else:
            merged.append([path, body])

    records, n = [], 0
    for path, body in merged:
        for piece in _pack(_blocks(body)):
            if len(piece) < MIN_CHUNK:
                continue
            records.append({
                "id": f"{rel_path}:{n}",
                "title": title,
                "section": path,
                "path": rel_path,
                "chunk_text": f"{path}\n\n{piece}",   # heading path first, so the embedding has context
            })
            n += 1
    return records

