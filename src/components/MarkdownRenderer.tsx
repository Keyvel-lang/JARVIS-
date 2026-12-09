import { useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";

interface MarkdownRendererProps {
  content: string;
  onOpenUrl?: (url: string, label?: string) => void;
}

function CodeBlock({
  language,
  code,
}: {
  language: string;
  code: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored silently
    }
  };

  return (
    <div className="my-4 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-950 text-zinc-100">
      <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/90 px-4 py-2 text-xs text-zinc-400">
        <span className="font-mono lowercase">{language || "código"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300 transition-colors hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              <span>Copiado</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copiar</span>
            </>
          )}
        </button>
      </div>
      <div className="overflow-x-auto p-4">
        <pre className="font-mono text-[13px] leading-relaxed text-zinc-100">
          <code>{code}</code>
        </pre>
      </div>
    </div>
  );
}

export function MarkdownRenderer({
  content,
  onOpenUrl,
}: MarkdownRendererProps) {
  return (
    <div className="text-[15px] leading-[1.7] text-zinc-800 break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h1 className="mt-6 mb-3 font-display text-2xl font-semibold tracking-tight text-zinc-950 first:mt-0 [text-wrap:balance]">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-6 mb-2.5 font-display text-lg font-semibold tracking-tight text-zinc-950 first:mt-0 [text-wrap:balance]">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-5 mb-2 font-display text-base font-semibold text-zinc-900 first:mt-0">
              {children}
            </h3>
          ),
          p: ({ children }) => (
            <p className="mb-3.5 last:mb-0 text-zinc-800">{children}</p>
          ),
          ul: ({ children }) => (
            <ul className="mb-4 ml-5 list-disc space-y-1.5 text-zinc-800 marker:text-zinc-400">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="mb-4 ml-5 list-decimal space-y-1.5 text-zinc-800 marker:font-mono marker:text-xs marker:text-zinc-500">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="pl-1">{children}</li>,
          strong: ({ children }) => (
            <strong className="font-semibold text-zinc-950">{children}</strong>
          ),
          blockquote: ({ children }) => (
            <blockquote className="my-4 rounded-xl border border-zinc-200 bg-zinc-100/70 px-4 py-3 text-sm text-zinc-700">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-6 border-zinc-200" />,
          a: ({ href, children }) => (
            <button
              type="button"
              onClick={() => {
                if (href && onOpenUrl) {
                  onOpenUrl(href, String(children ?? ""));
                }
              }}
              className="inline font-medium text-teal-700 underline decoration-teal-700/35 underline-offset-3 transition-colors hover:text-teal-800 hover:decoration-teal-800 cursor-pointer text-left"
            >
              {children}
            </button>
          ),
          table: ({ children }) => (
            <div className="my-4 overflow-x-auto rounded-xl border border-zinc-200">
              <table className="w-full border-collapse text-left text-sm tabular-nums">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="border-b border-zinc-200 bg-zinc-100/80 text-xs font-semibold text-zinc-700">
              {children}
            </thead>
          ),
          tbody: ({ children }) => (
            <tbody className="divide-y divide-zinc-200 bg-white">
              {children}
            </tbody>
          ),
          tr: ({ children }) => (
            <tr className="transition-colors hover:bg-zinc-50/80">{children}</tr>
          ),
          th: ({ children }) => (
            <th className="px-3.5 py-2.5 font-semibold text-zinc-900">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-3.5 py-2.5 text-zinc-700">{children}</td>
          ),
          code: ({ className, children }: { className?: string; children?: ReactNode }) => {
            const rawText = String(children ?? "").replace(/\n$/, "");
            const match = /language-(\w+)/.exec(className || "");
            const isBlock = Boolean(match) || rawText.includes("\n");

            if (isBlock) {
              return <CodeBlock language={match?.[1] || ""} code={rawText} />;
            }

            return (
              <code className="rounded-md border border-zinc-200/90 bg-zinc-100 px-1.5 py-0.5 font-mono text-[13px] text-zinc-900">
                {children}
              </code>
            );
          },
          pre: ({ children }) => <>{children}</>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
