import { useState } from "react";

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

interface Props {
  getUrl?: () => string;
  ensureUrl?: () => Promise<string>;
  title?: string;
  variant?: "icon" | "button" | "primary";
  label?: string;
  onDone?: (msg: string) => void;
}

export default function ShareButton({ getUrl, ensureUrl, title = "Meetup", variant = "button", label, onDone }: Props) {
  const [busy, setBusy] = useState(false);
  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const run = async (mode: "share" | "copy") => {
    setBusy(true);
    try {
      const url = ensureUrl ? await ensureUrl() : (getUrl?.() ?? window.location.href);
      if (mode === "share" && canNativeShare) {
        try {
          await navigator.share({ title, text: "Add your starting point and let's find a fair meeting spot:", url });
          onDone?.("Shared");
          return;
        } catch (e) {
          if ((e as DOMException)?.name === "AbortError") return;
        }
      }
      const ok = await copyText(url);
      onDone?.(ok ? "Link copied" : "Couldn't copy. Long-press the address bar to copy.");
    } finally {
      setBusy(false);
    }
  };

  if (variant === "icon") {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={() => run(canNativeShare ? "share" : "copy")}
        className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-800 shadow-md ring-1 ring-slate-200 hover:bg-slate-50"
        aria-label="Share meetup link"
        title="Share"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7" />
          <path d="M16 6l-4-4-4 4" />
          <path d="M12 2v13" />
        </svg>
      </button>
    );
  }

  if (variant === "primary") {
    return (
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => run(canNativeShare ? "share" : "copy")}
          className="h-12 flex-1 rounded-xl bg-indigo-600 font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
        >
          {label ?? (canNativeShare ? "Share link" : "Copy link")}
        </button>
        {canNativeShare && (
          <button type="button" disabled={busy} onClick={() => run("copy")} className="h-12 rounded-xl border border-slate-300 bg-white px-4 font-semibold text-slate-700 hover:bg-slate-50">
            Copy
          </button>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => run("copy")}
      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
    >
      🔗 {label ?? "Copy link"}
    </button>
  );
}
