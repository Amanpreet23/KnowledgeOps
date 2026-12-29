"""The whole chat pipeline in one file: retrieve -> (prompt -> Groq stream -> sources) added next."""
import asyncio
import os
from functools import lru_cache
from pathlib import Path
from openai import AsyncOpenAI
from pinecone import Pinecone
from dotenv import load_dotenv

load_dotenv()
# Settings
NS = os.getenv("PINECONE_NAMESPACE", "django-docs")
FIELDS = ["title", "section", "path", "chunk_text"]
GROQ_MODEL = os.getenv("GROQ_MODEL")
MAX_QUESTION_CHARS = int(os.getenv("MAX_QUESTION_CHARS", "1000"))
MIN_SCORE = float(os.getenv("MIN_SCORE", "0.30"))
MAX_ANSWER_TOKENS = int(os.getenv("MAX_ANSWER_TOKENS", "1500"))
CONTEXT_CHUNKS = int(os.getenv("CONTEXT_CHUNKS", "4"))
MAX_CHUNK_CHARS = int(os.getenv("MAX_CHUNK_CHARS", "2000"))
MAX_HISTORY_MESSAGES = int(os.getenv("MAX_HISTORY_MESSAGES", "6"))
MAX_HISTORY_CHARS = int(os.getenv("MAX_HISTORY_CHARS", "1500"))
TEMPERATURE = float(os.getenv("TEMPERATURE", "0.2"))

# Step 1: retrieval (Pinecone embeds the question itself)
@lru_cache(maxsize=1)
def _index():
    pc = Pinecone(api_key=os.environ["PINECONE_API_KEY"])
    return pc.index(name=os.getenv("PINECONE_INDEX", "knowledge-ops"))


def _field(match, name):
    """Read a returned field defensively, because the match object's shape isn't documented well."""
    value = getattr(match, name, None)
    if value is not None:
        return value
    for holder in ("fields", "metadata"):
        data = getattr(match, holder, None)
        if isinstance(data, dict) and name in data:
            return data[name]
    to_dict = getattr(match, "to_dict", None)
    if callable(to_dict):
        data = to_dict()
        if isinstance(data, dict):
            return data.get(name) or (data.get("fields") or {}).get(name)
    return None


def _search(question: str, top_k: int):
    return _index().documents.search(
        namespace=NS,
        top_k=top_k,
        score_by=[{"type": "embed", "fields": ["chunk_text"], "query": question}],
        include_fields=FIELDS,
    )


async def retrieve(question: str, top_k: int = 5) -> list[dict]:
    """Return the best-matching chunks, best first."""
    question = question.strip()[:MAX_QUESTION_CHARS]
    if not question:
        return []
    resp = await asyncio.to_thread(_search, question, top_k)
    return [
        {
            "id": getattr(m, "_id", None),
            "score": float(m.score),
            "title": _field(m, "title"),
            "section": _field(m, "section"),
            "path": _field(m, "path"),
            "text": _field(m, "chunk_text"),
        }
        for m in resp.matches
    ]


# Step 2: Groq streaming
@lru_cache(maxsize=1)
def _groq():
    return AsyncOpenAI(
        base_url="https://api.groq.com/openai/v1",
        api_key=os.environ["GROQ_API_KEY"],
    )


async def stream_answer(messages: list[dict]):
    """Yield the answer text piece by piece. Reasoning text is never forwarded."""
    stream = await _groq().chat.completions.create(
        model=GROQ_MODEL,
        messages=messages,
        stream=True,
        temperature=TEMPERATURE,
        max_tokens=MAX_ANSWER_TOKENS,
        extra_body={"reasoning_effort": "low"},
    )
    async for chunk in stream:
        if not chunk.choices:
            continue
        piece = chunk.choices[0].delta.content
        if piece:
            yield piece

# Prompt Building
PROMPT_FILE = Path(__file__).resolve().parent / "prompt" / "prompts.md"
SYSTEM_PROMPT = PROMPT_FILE.read_text(encoding="utf-8").strip()
EXCERPT_TEMPLATE = "[{n}] source: {path}\n{text}"
USER_TEMPLATE = """\
<documentation_excerpts>
{excerpts}
</documentation_excerpts>

<question>
{question}
</question>"""


def select_chunks(chunks: list[dict]) -> list[dict]:
    """Keep only chunks above the cutoff, best first. Empty list means 'not in the docs'."""
    good = [c for c in chunks if c["score"] >= MIN_SCORE and c.get("text")]
    return good[:CONTEXT_CHUNKS]


def retrieval_query(question: str, history: list[dict]) -> str:
    """Short follow-ups ('what about async?') search badly alone, so add the previous user question."""
    if len(question) < 60:
        for m in reversed(history):
            if m["role"] == "user":
                return f"{m['content'][:300]} {question}"
    return question


def _neutralize(text: str) -> str:
    """Stop user or doc text from closing our prompt tags and faking structure."""
    for tag in ("documentation_excerpts", "question"):
        text = text.replace(f"</{tag}>", f"< /{tag}>")
    return text


def build_messages(question: str, chunks: list[dict], history: list[dict]) -> list[dict]:
    """history = earlier messages as {'role': 'user'|'assistant', 'content': str}, oldest first,
    NOT including the current question."""
    context = "\n\n".join(
        EXCERPT_TEMPLATE.format(n=i, path=c["path"], text=_neutralize(c["text"][:MAX_CHUNK_CHARS]))
        for i, c in enumerate(chunks, 1)
    )
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    for m in history[-MAX_HISTORY_MESSAGES:]:
        messages.append({"role": m["role"], "content": m["content"][:MAX_HISTORY_CHARS]})
    messages.append({
        "role": "user",
        "content": USER_TEMPLATE.format(excerpts=context, question=_neutralize(question)),
    })
    return messages


def build_sources(chunks: list[dict]) -> list[dict]:
    """The citation list saved with the answer; 'n' matches the [n] numbers in the text."""
    return [
        {"n": i, "title": c["title"], "section": c["section"], "path": c["path"]}
        for i, c in enumerate(chunks, 1)
    ]
