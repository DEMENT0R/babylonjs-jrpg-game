// Полноэкранный лоадер ресурсов уровня: показывается на входе в локацию,
// пока не загрузятся GLB-пропсы, модели НПС и героя. Ввод и переходы
// блокируются через modalOpen() в main.ts; при ошибке загрузки игра
// продолжается с плейсхолдерами, а оверлей всё равно закрывается.
import "./loadingScreen.css";

export interface LoadingScreen {
  /** Открыть оверлей; total — число шагов прогресса (0 допустим). */
  show(locationName: string, total: number): void;
  setProgress(done: number, total: number): void;
  hide(): void;
  isOpen(): boolean;
  dispose(): void;
}

export function createLoadingScreen(host: HTMLElement = document.body): LoadingScreen {
  const root = document.createElement("div");
  root.className = "ui-loading";
  root.setAttribute("role", "status");
  root.setAttribute("aria-live", "polite");

  const panel = document.createElement("div");
  panel.className = "ui-loading__panel";
  const title = document.createElement("div");
  title.className = "ui-loading__title";
  title.textContent = "Загрузка";
  const location = document.createElement("div");
  location.className = "ui-loading__location";
  const bar = document.createElement("div");
  bar.className = "ui-loading__bar";
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");
  const fill = document.createElement("div");
  fill.className = "ui-loading__fill";
  bar.append(fill);
  const percent = document.createElement("div");
  percent.className = "ui-loading__percent";
  panel.append(title, location, bar, percent);
  root.append(panel);
  host.append(root);

  let open = false;

  const renderProgress = (done: number, total: number): void => {
    const pct = total <= 0 ? 100 : Math.max(0, Math.min(100, Math.round((done / total) * 100)));
    fill.style.width = `${pct}%`;
    bar.setAttribute("aria-valuenow", String(pct));
    percent.textContent = `${pct}%`;
  };

  return {
    show(locationName, total) {
      open = true;
      location.textContent = locationName;
      renderProgress(0, total);
      root.classList.add("ui-loading--open");
    },
    setProgress(done, total) {
      renderProgress(done, total);
    },
    hide() {
      open = false;
      root.classList.remove("ui-loading--open");
    },
    isOpen: () => open,
    dispose() {
      root.remove();
    },
  };
}
