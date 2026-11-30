// Подпись названия локации в правом верхнем углу: показывается при каждом входе,
// живёт 10 секунд, скрывается по таймеру. Белый текст с чёрной обводкой — без плашки.
import "./ui.css";

export interface LocationLabel {
  show(text: string, visibleMs?: number): void;
  hide(): void;
  dispose(): void;
}

export const LOCATION_LABEL_MS = 10_000;

export function createLocationLabel(host: HTMLElement = document.body): LocationLabel {
  const root = document.createElement("div");
  root.className = "ui-location-label";
  root.setAttribute("role", "status");
  root.setAttribute("aria-live", "polite");
  host.append(root);
  let timer: number | undefined;

  const hide = () => {
    clearTimeout(timer);
    timer = undefined;
    root.classList.remove("ui-location-label--open");
  };

  return {
    show(text, visibleMs = LOCATION_LABEL_MS) {
      root.textContent = text;
      root.classList.add("ui-location-label--open");
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = undefined;
        root.classList.remove("ui-location-label--open");
      }, visibleMs);
    },
    hide,
    dispose() {
      clearTimeout(timer);
      root.remove();
    },
  };
}
