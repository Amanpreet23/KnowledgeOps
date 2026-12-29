import { Children, isValidElement, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import type { Source } from "../lib/api";
import { Icon } from "./Icon";

export function CopyBtn({ text, variant }: { text: string; variant: "code" | "icon" }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch { /* clipboard blocked */ }
  }
  return (
    <button type="button" className={variant === "code" ? "cbtn" : "ibtn"} onClick={copy}
      aria-label={done ? "Copied" : "Copy"}>
      <Icon name={done ? "check" : "copy"} size={variant === "code" ? 14 : 16} />
      {variant === "code" && (done ? "Copied" : "Copy")}
    </button>
  );
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return "";
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const child = Children.toArray(children)[0];
  const cls = isValidElement(child) ? ((child.props as { className?: string }).className ?? "") : "";
  const lang = /language-([\w+-]+)/.exec(cls)?.[1] ?? "text";
  return (
    <div className="code">
      <div className="code-h">
        <span>{lang}</span>
        <CopyBtn text={textOf(children).replace(/\n$/, "")} variant="code" />
      </div>
      <pre>{children}</pre>
    </div>
  );
}

/** Turns [1] markers into citation chips, but leaves code (fenced, unclosed or inline) untouched. */
function withCites(src: string): string {
  return src
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/\[(\d+)\]/g, "[$1](#cite-$1)")))
    .join("");
}

export default function Markdown({ text, sources, streaming }: { text: string; sources?: Source[]; streaming: boolean }) {
  return (
    <div className={streaming ? "md streaming" : "md"}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: false, ignoreMissing: true }]]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          a: ({ href, children }) => {
            const m = href?.match(/^#cite-(\d+)$/);
            if (m) {
              const n = Number(m[1]);
              return <span className="cite" title={sources?.find((s) => s.n === n)?.title ?? undefined}>{n}</span>;
            }
            return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
          },
          table: ({ children }) => <div className="tbl"><table>{children}</table></div>,
        }}
      >
        {withCites(text)}
      </ReactMarkdown>
    </div>
  );
}
