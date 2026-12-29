import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, deleteConversation, getConversation, listConversations, renameConversation, streamChat } from "../lib/api";
import { uid, type Convo, type Msg } from "../lib/store";

export type Status = "idle" | "streaming";

const text = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export function useChat() {
  const [convos, setConvos] = useState<Convo[]>([]);
  const [listReady, setListReady] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [opening, setOpening] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const openRef = useRef<string | null>(null); // the chat the user last asked to open, to ignore stale responses

  useEffect(() => {
    let live = true;
    listConversations()
      .then((c) => { if (live) setConvos(c); })
      .catch((e) => { if (live) setNotice(text(e, "Couldn't load your chats.")); })
      .finally(() => { if (live) setListReady(true); });
    return () => { live = false; };
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = useCallback(
    async (question: string, base: Msg[]) => {
      const botId = uid();
      setMessages([
        ...base,
        { id: uid(), role: "user", content: question },
        { id: botId, role: "assistant", content: "" },
      ]);
      setStatus("streaming");
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const patch = (fn: (m: Msg) => Msg) =>
        setMessages((ms) => ms.map((m) => (m.id === botId ? fn(m) : m)));
      // Show the chat in the sidebar as soon as the server confirms its id, and move it to the top.
      const touch = (id: string) =>
        setConvos((prev) => {
          const cur = prev.find((c) => c.id === id);
          return [{ id, title: cur?.title ?? question.slice(0, 60), updatedAt: Date.now() }, ...prev.filter((c) => c.id !== id)];
        });
      try {
        await streamChat(
          question,
          activeId,
          {
            onMeta: (id) => { setActiveId(id); touch(id); },
            onToken: (t) => patch((m) => ({ ...m, content: m.content + t })),
            onDone: (sources) => patch((m) => ({ ...m, sources })),
          },
          ctrl.signal,
        );
      } catch (e) {
        if ((e as Error).name === "AbortError") {
          // Stopped by the user: keep partial text, drop an empty answer.
          setMessages((ms) => ms.filter((m) => m.id !== botId || m.content));
        } else {
          patch((m) => ({ ...m, error: text(e, "The answer failed. Try again.") }));
        }
      } finally {
        abortRef.current = null;
        setStatus("idle");
      }
    },
    [activeId],
  );

  const send = useCallback(
    (q: string) => {
      const question = q.trim();
      if (!question || question.length > 1000 || status === "streaming" || opening) return;
      setNotice(null);
      void run(question, messages);
    },
    [run, messages, status, opening],
  );

  const retry = useCallback(() => {
    if (status === "streaming" || opening) return;
    let i = messages.length - 1;
    while (i >= 0 && messages[i].role !== "user") i--;
    if (i < 0) return;
    void run(messages[i].content, messages.slice(0, i));
  }, [run, messages, status, opening]);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const newChat = useCallback(() => {
    if (status === "streaming") return;
    openRef.current = null;
    setActiveId(null);
    setMessages([]);
    setOpening(false);
    setNotice(null);
  }, [status]);

  const select = useCallback(
    async (id: string) => {
      if (status === "streaming" || id === activeId) return;
      openRef.current = id;
      setNotice(null);
      setActiveId(id);
      setMessages([]);
      setOpening(true);
      try {
        const m = await getConversation(id);
        if (openRef.current === id) setMessages(m);
      } catch (e) {
        if (openRef.current === id) {
          openRef.current = null;
          setActiveId(null);
          setNotice(text(e, "Couldn't open this chat."));
        }
      } finally {
        if (openRef.current === id || openRef.current === null) setOpening(false);
      }
    },
    [status, activeId],
  );

  const remove = useCallback(
    async (id: string) => {
      if (status === "streaming") return;
      try {
        await deleteConversation(id);
      } catch (e) {
        // A 404 means it is already gone, so just drop it from the list.
        if (!(e instanceof ApiError && e.status === 404)) {
          setNotice(text(e, "Couldn't delete the chat."));
          return;
        }
      }
      setConvos((prev) => prev.filter((c) => c.id !== id));
      if (id === activeId) {
        openRef.current = null;
        setActiveId(null);
        setMessages([]);
        setOpening(false);
      }
    },
    [status, activeId],
  );

  const rename = useCallback(async (id: string, title: string) => {
    try {
      await renameConversation(id, title);
      setConvos((prev) => prev.map((c) => (c.id === id ? { ...c, title } : c)));
    } catch (e) {
      setNotice(text(e, "Couldn't rename the chat."));
    }
  }, []);

  const dismiss = useCallback(() => setNotice(null), []);

  return { convos, listReady, activeId, messages, status, opening, notice, send, retry, stop, newChat, select, remove, rename, dismiss };
}
