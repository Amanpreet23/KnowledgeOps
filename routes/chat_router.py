import asyncio
import json
import logging
from datetime import datetime, timezone
from uuid import UUID
import requests
import openai
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from database.pydantic_models import ChatRequest, ConversationUpdateModel
from database.models import Conversation, Message, Sender, User
from utils.helper import get_current_user
from utils.rag_pipeline import (
    MAX_HISTORY_MESSAGES, build_messages, build_sources,
    retrieval_query, retrieve, select_chunks, stream_answer,
)

logger = logging.getLogger(__name__)
chat_router = APIRouter(prefix="/chat", tags=["Chat"])


# Saving the answer must survive a client disconnect, so it runs as its own task.
_bg_tasks: set[asyncio.Task] = set()


def _spawn(coro):
    task = asyncio.create_task(coro)
    _bg_tasks.add(task)
    task.add_done_callback(_bg_tasks.discard)


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


async def _save_assistant(conversation_id, text: str, sources: list[dict]):
    try:
        await Message.create(
            conversation_id=conversation_id, sender=Sender.ASSISTANT,
            content=text, sources=sources or None,
        )
        await Conversation.filter(id=conversation_id).update(updated_at=datetime.now(timezone.utc))
    except Exception:
        logger.exception("Could not save the assistant message")


@chat_router.post("")
async def chat(body: ChatRequest, user: User = Depends(get_current_user)):
    question = body.question.strip()
    if not question:
        raise HTTPException(status_code=422, detail="Question is empty")

    # Ownership check: the lookup itself is filtered by the logged-in user.
    if body.conversation_id:
        conversation = await Conversation.get_or_none(id=body.conversation_id, user_id=user.id)
        if conversation is None:
            raise HTTPException(status_code=404, detail="Conversation not found")
    else:
        conversation = await Conversation.create(user=user, title=question[:60])

    # History is read BEFORE saving the new question, so it isn't included twice.
    rows = await (
        Message.filter(conversation_id=conversation.id)
        .order_by("-created_at").limit(MAX_HISTORY_MESSAGES)
    )
    history = [
        {"role": "assistant" if m.sender == Sender.ASSISTANT else "user", "content": m.content}
        for m in reversed(rows)
    ]
    await Message.create(conversation_id=conversation.id, sender=Sender.USER, content=question)

    async def event_stream():
        yield _sse("meta", {"conversation_id": str(conversation.id)})
        parts: list[str] = []
        sources: list[dict] = []
        try:
            chunks = select_chunks(await retrieve(retrieval_query(question, history)))
            sources = build_sources(chunks)
            async for piece in stream_answer(build_messages(question, chunks, history)):
                parts.append(piece)
                yield _sse("token", {"text": piece})
            yield _sse("done", {"sources": sources})
        except openai.RateLimitError:
            yield _sse("error", {"message": "The assistant is busy right now. Please try again in a minute."})
        except Exception:
            logger.exception("Chat failed")
            yield _sse("error", {"message": "Something went wrong. Please try again."})
        finally:
            text = "".join(parts).strip()
            if text:   # also saves a partial answer if the client disconnected midway
                _spawn(_save_assistant(conversation.id, text, sources))

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@chat_router.get("/conversations")
async def list_conversations(user: User = Depends(get_current_user)):
    return {"conversations": await Conversation.filter(user=user).all()}


@chat_router.get("/conversations/{conversation_id}")
async def list_a_conversation(conversation_id: str, user: User = Depends(get_current_user)):
    conversation = await Conversation.get_or_none(id=conversation_id, user_id=user.id)
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation not found")
    messages = await Message.filter(conversation_id=conversation.id).order_by("-created_at")
    return {"conversation": conversation, "messages": messages}


@chat_router.delete("/conversations/{conversation_id}")
async def delete_conversation(conversation_id: str, user: User = Depends(get_current_user)):
    conversation = await Conversation.get_or_none(id=conversation_id, user_id=user.id)
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation not found")
    await conversation.delete()
    return {"message": "Conversation deleted successfully" }


@chat_router.patch("/conversations/{conversation_id}")
async def rename_conversation_title(body:ConversationUpdateModel, conversation_id: str, user: User = Depends(get_current_user)):
    conversation = await Conversation.get_or_none(id=conversation_id, user_id=user.id)
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation not found")
    new_title = body.title
    conversation.title = new_title
    await conversation.save()
    print(new_title)
    return {"message":"title renamed successfully","conversation": conversation}
