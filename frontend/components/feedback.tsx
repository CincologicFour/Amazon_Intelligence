'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

/**
 * Confirmation dialogs and toast notifications for the whole app, replacing the browser's plain confirm() pop-up.
 *   const confirm = useConfirm();  if (await confirm({ title: 'Remove 120 ASINs?', destructive: true })) { ... }
 *   const toast = useToast();      toast.success('Removed 120 ASINs.');
 * For a big destructive action, `requireText` makes the person type a word before the button works.
 */

export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Styles the button red and puts the keyboard focus on Cancel, so a stray Enter can't confirm it. */
  destructive?: boolean;
  /** If set, the confirm button stays disabled until this word is typed (case-insensitive). */
  requireText?: string;
}

type ToastKind = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface Feedback {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  toast: { success: (m: string) => void; error: (m: string) => void; info: (m: string) => void };
}

const FeedbackContext = createContext<Feedback | null>(null);

export const useConfirm = () => useFeedback().confirm;
export const useToast = () => useFeedback().toast;

function useFeedback(): Feedback {
  const ctx = useContext(FeedbackContext);
  if (!ctx) throw new Error('useConfirm/useToast must be used inside <FeedbackProvider>');
  return ctx;
}

const TOAST_MS: Record<ToastKind, number> = { success: 5000, info: 5000, error: 9000 };
const TOAST_STYLE: Record<ToastKind, string> = {
  success: 'border-l-green-600',
  info: 'border-l-blue-600',
  error: 'border-l-red-600',
};

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        // If one is somehow already open, treat it as cancelled rather than leaving its promise hanging.
        setDialog((prev) => {
          prev?.resolve(false);
          return { ...options, resolve };
        });
      }),
    [],
  );

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (kind: ToastKind, message: string) => {
      const id = nextId.current++;
      setToasts((t) => [...t.slice(-4), { id, kind, message }]); // at most 5 on screen
      setTimeout(() => dismiss(id), TOAST_MS[kind]);
    },
    [dismiss],
  );

  const api = useMemo<Feedback>(
    () => ({
      confirm,
      toast: { success: (m) => push('success', m), error: (m) => push('error', m), info: (m) => push('info', m) },
    }),
    [confirm, push],
  );

  const close = (ok: boolean) => {
    dialog?.resolve(ok);
    setDialog(null);
  };

  return (
    <FeedbackContext.Provider value={api}>
      {children}
      {dialog && <ConfirmDialog options={dialog} onClose={close} />}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)]" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            className={`flex items-start gap-2 rounded-md border border-neutral-200 border-l-4 ${TOAST_STYLE[t.kind]} bg-white px-3 py-2 text-sm shadow-lg`}
          >
            <span className="flex-1 break-words">{t.message}</span>
            <button onClick={() => dismiss(t.id)} aria-label="Dismiss" className="text-neutral-400 hover:text-neutral-700 leading-none">×</button>
          </div>
        ))}
      </div>
    </FeedbackContext.Provider>
  );
}

function ConfirmDialog({ options, onClose }: { options: ConfirmOptions; onClose: (ok: boolean) => void }) {
  const [typed, setTyped] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const cancelBtn = useRef<HTMLButtonElement>(null);
  const confirmBtn = useRef<HTMLButtonElement>(null);
  const textInput = useRef<HTMLInputElement>(null);
  const canConfirm = !options.requireText || typed.trim().toLowerCase() === options.requireText.toLowerCase();

  // Put focus somewhere sensible on open, and give it back to what had it when the dialog closes.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    (options.requireText ? textInput.current : options.destructive ? cancelBtn.current : confirmBtn.current)?.focus();
    return () => previous?.focus?.();
  }, [options.requireText, options.destructive]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose(false);
      return;
    }
    if (e.key === 'Tab') {
      // keep Tab inside the dialog
      const focusable = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input');
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose(false)}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onKeyDown={onKeyDown}
        className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl"
      >
        <h2 id="confirm-title" className="text-base font-semibold text-neutral-900">{options.title}</h2>
        {options.message && <div className="mt-2 text-sm text-neutral-600">{options.message}</div>}

        {options.requireText && (
          <label className="mt-3 block text-sm text-neutral-700">
            Type <b>{options.requireText}</b> to confirm
            <input
              ref={textInput}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && canConfirm && onClose(true)}
              className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
              autoComplete="off"
            />
          </label>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button ref={cancelBtn} onClick={() => onClose(false)} className="rounded-md border border-neutral-300 px-4 py-2 text-sm">
            {options.cancelLabel ?? 'Cancel'}
          </button>
          <button
            ref={confirmBtn}
            onClick={() => onClose(true)}
            disabled={!canConfirm}
            className={`rounded-md px-4 py-2 text-sm text-white disabled:opacity-40 ${options.destructive ? 'bg-red-600' : 'bg-neutral-900'}`}
          >
            {options.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
}
