import { useId } from "react";
import { createPortal } from "react-dom";

export function FeedbackDialog({
  message,
  tone,
  onClose,
}: {
  message: string;
  tone: "error" | "success";
  onClose: () => void;
}) {
  const titleId = useId();
  if (!message) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4">
      <section
        aria-labelledby={titleId}
        aria-modal="true"
        className="w-full min-w-0 max-w-md rounded-3xl bg-white p-6 shadow-2xl"
        role={tone === "error" ? "alertdialog" : "dialog"}
      >
        <h2 className="text-lg font-extrabold text-ink" id={titleId}>
          {tone === "error" ? "Something went wrong" : "Done"}
        </h2>
        <p className="mt-3 break-words text-sm leading-6 text-slate-700 [overflow-wrap:anywhere]">{message}</p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button className="button-secondary" type="button" onClick={onClose}>Cancel</button>
          <button
            autoFocus
            className={tone === "error" ? "button-primary bg-rose-700 hover:bg-rose-800" : "button-primary"}
            type="button"
            onClick={onClose}
          >
            OK
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
