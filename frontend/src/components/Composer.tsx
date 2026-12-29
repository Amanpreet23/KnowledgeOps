import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Status } from "../hooks/useChat";
import { Icon } from "./Icon";

export default function Composer({ status, onSend, onStop }: { status: Status; onSend: (q: string) => void; onStop: () => void }) {
  const [text, setText] = useState("");
  const ta = useRef<HTMLTextAreaElement>(null);
  const streaming = status === "streaming";

  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [text]);

  useEffect(() => { if (!streaming) ta.current?.focus(); }, [streaming]);

  function submit() {
    const q = text.trim();
    if (!q || streaming) return;
    onSend(q);
    setText("");
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  return (
    <footer className="comp">
      <div className="box">
        <textarea ref={ta} rows={1} value={text} maxLength={1000} aria-label="Message KnowledgeOps"
          placeholder="Ask about Django" onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} />
        {streaming ? (
          <button type="button" className="stop" onClick={onStop}><Icon name="stop" size={14} />Stop</button>
        ) : (
          <button type="button" className="go" onClick={submit} disabled={!text.trim()} aria-label="Send message">
            <Icon name="send" size={18} />
          </button>
        )}
      </div>
      <div className="note">
        {text.length > 800
          ? `${text.length} / 1000 characters`
          : "Answers come only from the Django documentation. Check the sources before relying on them."}
      </div>
    </footer>
  );
}
