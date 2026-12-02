// Тост-уведомление: короткая плашка, авто-скрытие, мышь не перехватывает.
// DOM мутируется только по show(). Очередь — когда сообщения идут подряд.
import "./ui.css";

export interface Toast {
  show(text: string, visibleMs?: number): void;
  hide(): void;
  dispose(): void;
}

export interface ToastOptions {
  /** Класс корня; вид — в ui.css (модификатор для показа — `<className>--open`). */
  className: string;
  host?: HTMLElement;
  /** true — новые сообщения ждут своей очереди, а не заменяют текущее. */
  queue?: boolean;
  /** Время показа по умолчанию. */
  visibleMs?: number;
}

const DEFAULT_VISIBLE_MS = 2600;

interface Notice {
  text: string;
  visibleMs: number;
}

export function createToast(options: ToastOptions): Toast {
  const { className, host = document.body, queue = false } = options;
  const defaultVisibleMs = options.visibleMs ?? DEFAULT_VISIBLE_MS;
  const openClass = `${className}--open`;
  const root = document.createElement("div");
  root.className = className;
  root.setAttribute("role", "status");
  root.setAttribute("aria-live", "polite");
  host.append(root);
  const pending: Notice[] = [];
  let timer: number | undefined;

  const display = (notice: Notice): void => {
    root.textContent = notice.text;
    root.classList.add(openClass);
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = undefined;
      const next = pending.shift();
      if (next) display(next);
      else root.classList.remove(openClass);
    }, notice.visibleMs);
  };

  const hide = (): void => {
    clearTimeout(timer);
    timer = undefined;
    pending.length = 0;
    root.classList.remove(openClass);
  };

  return {
    show(text, visibleMs = defaultVisibleMs) {
      const notice: Notice = { text, visibleMs };
      if (!queue) {
        pending.length = 0;
        display(notice);
        return;
      }
      pending.push(notice);
      if (timer === undefined) display(pending.shift()!);
    },
    hide,
    dispose() {
      hide();
      root.remove();
    },
  };
}
