import { useEffect, useRef, useState } from "react";
import type { Status } from "../hooks/useChat";
import type { Msg } from "../lib/store";
import { Icon } from "./Icon";
import Markdown, { CopyBtn } from "./Markdown";

const SUGGESTIONS = [
  "What does select_related do?",
  "How do I write a custom template filter?",
  "What is the difference between select_related and prefetch_related?",
  "How do I set ALLOWED_HOSTS for production?",
];

const tail = (s: string) => (s.split(">").pop() ?? s).replace(/\\/g, "").trim();

function Assistant({ m, streaming, last, onRetry }: { m: Msg; streaming: boolean; last: boolean; onRetry: () => void }) {
  return (
    <div className="a">
      <img className="logo" src="/logo.png" alt="" />
      <div className="body">
        {m.content ? (
          <Markdown text={m.content} sources={m.sources} streaming={streaming} />
        ) : streaming ? (
          <div className="typing" role="status">Searching the Django docs<i /><i /><i /></div>
        ) : null}
        {m.error && (
          <div className="err" role="alert">
            <span>{m.error}</span>
            {last && <button type="button" onClick={onRetry}><Icon name="refresh" size={14} />Try again</button>}
          </div>
        )}
        {!!m.sources?.length && (
          <div className="srcs">
            <span>Sources</span>
            {m.sources.map((s) => (
              <div className="src" key={s.n} title={s.path ?? undefined}>
                <span className="cite">{s.n}</span>
                {s.title ?? s.path ?? "Source"}
                {s.section && <em>{tail(s.section)}</em>}
              </div>
            ))}
          </div>
        )}
        {!streaming && !!m.content && !m.error && (
          <div className="acts">
            <CopyBtn text={m.content} variant="icon" />
            {last && (
              <button type="button" className="ibtn" aria-label="Regenerate answer" onClick={onRetry}>
                <Icon name="refresh" size={16} />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface Props {
  messages: Msg[];
  status: Status;
  resetKey: string;
  loading: boolean;
  onRetry: () => void;
  onPick: (q: string) => void;
}

export default function Thread({ messages, status, resetKey, loading, onRetry, onPick }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);
  const toBottom = () => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight; };

  // Jump to the bottom when a chat opens or a message is sent; afterwards follow only if the reader is at the bottom.
  useEffect(() => { stick.current = true; setAway(false); toBottom(); }, [resetKey, messages.length]);
  useEffect(() => { if (stick.current) toBottom(); }, [messages]);

  function onScroll() {
    const el = ref.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    stick.current = near;
    setAway(!near);
  }

  return (
    <div className="scroll" ref={ref} onScroll={onScroll}>
      {messages.length === 0 && loading ? (
        <div className="loading" role="status">Loading conversation</div>
      ) : messages.length === 0 ? (
        <div className="hero">
          <img className="logo" src="/logo.png" alt="" />
          <h2>Ask about Django</h2>
          <p>Answers come from the official Django documentation, with sources you can check.</p>
          <div className="sugg">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" onClick={() => onPick(s)}>{s}</button>
            ))}
          </div>
        </div>
      ) : (
        <div className="thread">
          {messages.map((m, i) =>
            m.role === "user" ? (
              <div className="u" key={m.id}>{m.content}</div>
            ) : (
              <Assistant key={m.id} m={m} last={i === messages.length - 1} onRetry={onRetry}
                streaming={status === "streaming" && i === messages.length - 1} />
            ),
          )}
        </div>
      )}
      {away && messages.length > 0 && (
        <button type="button" className="jump" aria-label="Scroll to latest"
          onClick={() => { stick.current = true; toBottom(); setAway(false); }}>
          <Icon name="down" />
        </button>
      )}
    </div>
  );
}
