// Главное меню (пауза): вкладки Статус / Инвентарь / Квесты / Крафт / Карта /
// Настройки / Система. Все мутации сейва — только через systems/* внутри
// store.update; меню никогда не правит драфт напрямую. Пока меню открыто,
// ввод сцены блокируется (main.ts: modalOpen).
import type { IStorageProvider, SaveSlotInfo } from "../state/persistence/IStorageProvider";
import { exportSave, importSave } from "../state/persistence/exportImport";
import type { GameState, SkillId, Store } from "../types";
import type { IContentProvider } from "../content";
import type { Effect, Item } from "../content/types";
import { applyEffects } from "../systems/effects";
import { countItem, craftItem, craftStatus, removeItem } from "../systems/inventory";
import { isWindowExpired } from "../systems/quest";
import { maxHp, spendSkillPoint, xpToNextLevel } from "../systems/stats";
import { LOCATION_TITLES } from "../world";
import { buildMapModel, renderMapSVG } from "./map";
import { onUiAction } from "../core/uiActions";
import { SLOT_LABELS } from "./hud";
import {
  GRAPHICS_QUALITIES,
  GRAPHICS_QUALITY_PRESETS,
  LIGHTING_MODES,
  LIGHTING_PRESETS,
  SHADOW_PRESETS,
  SHADOW_QUALITIES,
  type GraphicsSettings,
} from "../core/graphicsSettings";
import {
  TEXT_SPEED_STEPS,
  readGraphicsSettings,
  readTextSpeed,
  writeGraphicsSettings,
  writeTextSpeed,
  writeTouchSetting,
} from "./settings";
import "./ui.css";

const SLOT_IDS = ["1", "2", "3"] as const;

const TABS = [
  { id: "status", label: "Статус" },
  { id: "inventory", label: "Инвентарь" },
  { id: "quests", label: "Квесты" },
  { id: "craft", label: "Крафт" },
  { id: "map", label: "Карта" },
  { id: "settings", label: "Настройки" },
  { id: "system", label: "Система" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const STAT_LABELS: Record<SkillId, string> = {
  medicine: "Медицина",
  repair: "Ремонт",
  persuasion: "Убеждение",
  stealth: "Скрытность",
};

const ITEM_CATEGORY_LABELS: Record<Item["category"], string> = {
  consumable: "расходное",
  material: "материал",
  tool: "инструмент",
};

const QUEST_STATUS_LABELS: Record<GameState["questStates"][string]["status"], string> = {
  active: "активно",
  done: "выполнено",
  failed: "провалено",
};

export interface PauseMenuOptions {
  storage: IStorageProvider;
  store: Store<GameState>;
  /** Контент для названий предметов/квестов/навыков и рецептов крафта. */
  content: IContentProvider;
  onResume(): void;
  onQuit(): void;
  /** После успешной загрузки/импорта: приложение перестраивает сцену под сейв. */
  onLoad?(state: GameState): void;
  /** Тач-панель сейчас включена (для отображения текущего состояния). */
  isTouchEnabled(): boolean;
  /** Включить/выключить тач-панель; настройка уже записана в ui/settings.ts. */
  onTouchChange(enabled: boolean): void;
  /** Новая скорость текста диалога, мс; настройка уже записана в ui/settings.ts. */
  onTextSpeedChange(ms: number): void;
  /** Новые настройки графики; настройка уже записана в ui/settings.ts. */
  onGraphicsChange(settings: GraphicsSettings): void;
  /** Быстрое перемещение с карты (id локации): хост списывает слот времени и
   * перестраивает сцену; меню закрывается после вызова. */
  onFastTravel?(to: string): void;
  onChangelog?(): void;
  /** Хост оверлея (по умолчанию document.body). */
  host?: HTMLElement;
}

export interface PauseMenu {
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
  dispose(): void;
}

interface SlotRow {
  info: HTMLSpanElement;
  load: HTMLButtonElement;
  remove: HTMLButtonElement;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatSavedAt(savedAt: string): string {
  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) return savedAt;
  return date.toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
}

/** Короткое описание эффекта для статуса/инвентаря (например «HP +6»). */
function describeEffect(effect: Effect): string {
  switch (effect.type) {
    case "hp":
      return `HP ${effect.delta > 0 ? "+" : ""}${effect.delta}`;
    case "resource":
      return `Ресурс ${effect.delta > 0 ? "+" : ""}${effect.delta}`;
    case "stat":
      return `${STAT_LABELS[effect.stat]} ${effect.delta > 0 ? "+" : ""}${effect.delta}`;
    default:
      return effect.type;
  }
}

/** Создаёт скрытое главное меню; управление — open/close/toggle. */
export function createPauseMenu(opts: PauseMenuOptions): PauseMenu {
  const { storage, store, content } = opts;
  const host = opts.host ?? document.body;

  const root = document.createElement("div");
  root.className = "ui-menu";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Главное меню");

  const panel = document.createElement("div");
  panel.className = "ui-menu__panel";

  // Хедер: живое состояние героя — обновляется при открытии и после мутаций.
  const header = document.createElement("header");
  header.className = "ui-menu__head";
  const headName = document.createElement("span");
  headName.className = "ui-menu__head-name";
  const headHp = document.createElement("span");
  headHp.className = "ui-menu__head-hp";
  const headMeta = document.createElement("span");
  headMeta.className = "ui-menu__head-meta";
  header.append(headName, headHp, headMeta);
  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "ui-menu__close";
  closeButton.textContent = "×";
  closeButton.setAttribute("aria-label", "Закрыть меню");
  closeButton.addEventListener("click", () => {
    if (shown) resume();
  });
  header.append(closeButton);

  function renderHeader(): void {
    const state = store.get();
    headName.textContent = state.hero.name;
    headHp.textContent = `HP ${state.hero.hp}/${maxHp(state)}`;
    headMeta.textContent =
      `Ур. ${state.hero.level} · День ${state.time.day} · ${SLOT_LABELS[state.time.slot]}` +
      ` · ${LOCATION_TITLES[state.location] ?? state.location}`;
  }

  // ── Вкладки ──────────────────────────────────────────────────────────────
  const tabbar = document.createElement("div");
  tabbar.className = "ui-menu__tabs";
  tabbar.setAttribute("role", "tablist");
  const tabButtons = new Map<TabId, HTMLButtonElement>();
  for (const tab of TABS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ui-button ui-menu__tab";
    button.textContent = tab.label;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", "false");
    button.addEventListener("click", () => {
      switchTab(tab.id, { focusTab: false });
    });
    tabbar.append(button);
    tabButtons.set(tab.id, button);
  }
  // «Выйти в главное меню» — в хвосте списка вкладок, прижат к низу.
  const quitItem = document.createElement("button");
  quitItem.type = "button";
  quitItem.className = "ui-button ui-menu__tab ui-menu__tab--quit";
  quitItem.textContent = "В главное меню";
  quitItem.addEventListener("click", () => {
    if (!shown) return;
    close();
    opts.onQuit();
  });
  tabbar.append(quitItem);

  const panes = new Map<TabId, HTMLDivElement>();
  for (const tab of TABS) {
    const pane = document.createElement("div");
    pane.className = "ui-menu__pane";
    pane.setAttribute("role", "tabpanel");
    pane.hidden = true;
    panes.set(tab.id, pane);
  }
  const paneHost = document.createElement("div");
  paneHost.className = "ui-menu__content";
  paneHost.append(...panes.values());

  const messageEl = document.createElement("div");
  messageEl.className = "ui-menu__message";
  messageEl.setAttribute("role", "status");

  const hintEl = document.createElement("div");
  hintEl.className = "ui-menu__hint";
  hintEl.textContent = "↑/↓ — выбор · ←/→ — вкладка · Enter — нажать · Esc — закрыть";

  // Двухпанельный каркас: слева вертикальные вкладки, справа контент.
  const body = document.createElement("div");
  body.className = "ui-menu__body";
  const contentCol = document.createElement("div");
  contentCol.className = "ui-menu__col";
  contentCol.append(paneHost, messageEl);
  body.append(tabbar, contentCol);

  // ── Вкладка «Система» (строится один раз) ────────────────────────────────
  const systemPane = panes.get("system")!;
  const slotsEl = document.createElement("div");
  slotsEl.className = "ui-menu__slots";
  const rows = new Map<string, SlotRow>();
  for (const id of SLOT_IDS) {
    const row = document.createElement("div");
    row.className = "ui-menu__slot";
    const label = document.createElement("span");
    label.className = "ui-menu__slot-title";
    label.textContent = `Слот ${id}`;
    const info = document.createElement("span");
    info.className = "ui-menu__slot-info";
    info.textContent = "пусто";
    const actions = document.createElement("div");
    actions.className = "ui-menu__slot-actions";
    const save = document.createElement("button");
    save.type = "button";
    save.className = "ui-button";
    save.textContent = "Сохранить";
    save.addEventListener("click", () => {
      void saveSlot(id);
    });
    const load = document.createElement("button");
    load.type = "button";
    load.className = "ui-button";
    load.textContent = "Загрузить";
    load.addEventListener("click", () => {
      void loadSlot(id);
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "ui-button ui-button--danger";
    remove.textContent = "Удалить";
    remove.addEventListener("click", () => {
      void removeSlot(id);
    });
    actions.append(save, load, remove);
    row.append(label, info, actions);
    slotsEl.append(row);
    rows.set(id, { info, load, remove });
  }
  const fileRow = document.createElement("div");
  fileRow.className = "ui-menu__file-row";
  const exportButton = document.createElement("button");
  exportButton.type = "button";
  exportButton.className = "ui-button";
  exportButton.textContent = "Экспорт JSON";
  exportButton.addEventListener("click", () => {
    exportToFile();
  });
  const importButton = document.createElement("button");
  importButton.type = "button";
  importButton.className = "ui-button";
  importButton.textContent = "Импорт JSON";
  importButton.addEventListener("click", () => {
    fileInput.click();
  });
  const changelogButton = document.createElement("button");
  changelogButton.type = "button";
  changelogButton.className = "ui-button";
  changelogButton.textContent = "Список изменений";
  changelogButton.addEventListener("click", () => {
    if (!opts.onChangelog) return;
    close();
    opts.onChangelog();
  });
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = "application/json,.json";
  fileInput.className = "ui-menu__file";
  fileInput.addEventListener("change", () => {
    void importFromFile();
  });
  fileRow.append(exportButton, importButton, changelogButton, fileInput);
  systemPane.append(slotsEl, fileRow);

  panel.append(header, body, hintEl);
  root.append(panel);
  host.append(root);

  let shown = false;
  let disposed = false;
  let refreshSeq = 0;
  let slotInfos = new Map<string, SaveSlotInfo>();
  let activeTab: TabId = "status";
  let questsShowDone = false;

  // ─── Общие DOM-хелперы вкладок ───────────────────────────────────────────

  /** Строка «название (бейдж) — значение — кнопки»; вся геометрия — в ui.css. */
  function row(
    titleText: string,
    valueText: string,
    actions?: HTMLElement[],
    badgeText?: string,
  ): HTMLDivElement {
    const rowEl = document.createElement("div");
    rowEl.className = "ui-menu__row";
    const titleEl = document.createElement("span");
    titleEl.className = "ui-menu__row-title";
    titleEl.textContent = titleText;
    if (badgeText !== undefined) {
      const badgeEl = document.createElement("span");
      badgeEl.className = "ui-menu__row-badge";
      badgeEl.textContent = badgeText;
      titleEl.append(badgeEl);
    }
    const valueEl = document.createElement("span");
    valueEl.className = "ui-menu__row-value";
    valueEl.textContent = valueText;
    rowEl.append(titleEl, valueEl);
    if (actions && actions.length > 0) {
      const actionsEl = document.createElement("span");
      actionsEl.className = "ui-menu__row-actions";
      actionsEl.append(...actions);
      rowEl.append(actionsEl);
    }
    return rowEl;
  }

  function headerRow(text: string): HTMLDivElement {
    const rowEl = document.createElement("div");
    rowEl.className = "ui-menu__section";
    rowEl.textContent = text;
    return rowEl;
  }

  function emptyRow(text: string): HTMLDivElement {
    const rowEl = document.createElement("div");
    rowEl.className = "ui-menu__empty";
    rowEl.textContent = text;
    return rowEl;
  }

  function setMessage(text: string, isError = false): void {
    messageEl.textContent = text;
    messageEl.classList.toggle("ui-menu__message--error", isError);
  }

  // ─── Панели ───────────────────────────────────────────────────────────────

  function buildStatusPane(): HTMLElement[] {
    const state = store.get();
    const hero = state.hero;
    const background = content.getBackground(hero.background);
    const els: HTMLElement[] = [
      row("Герой", `${hero.name} · ${background.name}`),
      row(`Уровень ${hero.level}`, `${hero.xp}/${xpToNextLevel(hero.level)} XP`),
      row("Здоровье", `${hero.hp}/${maxHp(state)}`),
      row("Ресурс", String(hero.resource)),
      headerRow(`Навыки · свободных очков: ${hero.skillPoints}`),
    ];
    for (const stat of Object.keys(STAT_LABELS) as SkillId[]) {
      const raise = document.createElement("button");
      raise.type = "button";
      raise.className = "ui-button";
      raise.textContent = "+";
      raise.title = `Повысить: ${STAT_LABELS[stat]}`;
      raise.disabled = hero.skillPoints <= 0;
      raise.addEventListener("click", () => {
        store.update((draft) => {
          spendSkillPoint(draft, stat);
        });
        setMessage(`${STAT_LABELS[stat]} повышен`);
        afterChange();
      });
      els.push(row(STAT_LABELS[stat], String(hero.stats[stat]), [raise]));
    }
    if (hero.skills.length > 0) {
      els.push(headerRow("Особые навыки"));
      for (const skillId of hero.skills) {
        const skill = content.getSkill(skillId);
        els.push(row(skill.name, describeEffect(skill.effect)));
      }
    }
    return els;
  }

  function buildInventoryPane(): HTMLElement[] {
    const state = store.get();
    if (state.inventory.length === 0) return [emptyRow("Инвентарь пуст")];
    return state.inventory.map((entry) => {
      const item = content.getItem(entry.item);
      const actions: HTMLElement[] = [];
      if (item.category === "consumable" && item.effects.length > 0) {
        const use = document.createElement("button");
        use.type = "button";
        use.className = "ui-button";
        use.textContent = "Использовать";
        use.addEventListener("click", () => {
          store.update((draft) => {
            applyEffects(item.effects, draft, content);
            removeItem(draft, content, item.id, 1);
          });
          setMessage(`Использовано: ${item.name}`);
          afterChange();
        });
        actions.push(use);
      }
      return row(item.name, ITEM_CATEGORY_LABELS[item.category], actions, `×${entry.qty}`);
    });
  }

  function questRow(questId: string): HTMLDivElement {
    const state = store.get();
    const qs = state.questStates[questId]!;
    const quest = content.getQuest(questId);
    if (qs.status !== "active") return row(quest.title, QUEST_STATUS_LABELS[qs.status]);
    const stage = quest.stages.find((s) => s.id === qs.stage);
    let value = stage?.description ?? "";
    if (stage?.timeWindow) {
      const expired = isWindowExpired(stage.timeWindow, qs.startedDay, state.time);
      const day = qs.startedDay + (stage.timeWindow.days ?? 0);
      const deadline = `${SLOT_LABELS[stage.timeWindow.to].toLowerCase()} дня ${day}`;
      value += ` · до ${deadline}${expired ? " (просрочено)" : ""}`;
    }
    return row(quest.title, value);
  }

  function buildQuestsPane(): HTMLElement[] {
    const entries = Object.entries(store.get().questStates);
    if (entries.length === 0) return [emptyRow("Заданий нет")];
    const active = entries.filter(([, qs]) => qs.status === "active").map(([id]) => id);
    const finished = entries
      .filter(([, qs]) => qs.status !== "active")
      .sort((a, b) => (a[1].status === "done" ? -1 : b[1].status === "done" ? 1 : 0))
      .map(([id]) => id);
    const els: HTMLElement[] = [];
    if (active.length > 0) {
      els.push(headerRow(`Активные (${active.length})`));
      els.push(...active.map(questRow));
    }
    if (finished.length > 0) {
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "ui-button ui-menu__toggle";
      toggle.textContent = `${questsShowDone ? "Скрыть" : "Показать"} завершённые (${finished.length})`;
      toggle.setAttribute("aria-expanded", String(questsShowDone));
      toggle.addEventListener("click", () => {
        questsShowDone = !questsShowDone;
        afterChange();
      });
      els.push(toggle);
      if (questsShowDone) els.push(...finished.map(questRow));
    }
    return els;
  }

  function buildCraftPane(): HTMLElement[] {
    const state = store.get();
    const recipes = content.allItems().filter((item) => item.recipe);
    if (recipes.length === 0) return [emptyRow("Рецептов нет")];
    return recipes.map((item) => {
      const recipe = item.recipe!;
      const inputs = recipe.inputs
        .map((input) => {
          const have = countItem(state, input.item);
          return `${content.getItem(input.item).name} ${have}/${input.qty}`;
        })
        .join(", ");
      const statValue = state.hero.stats[recipe.stat];
      const status = craftStatus(state, content, item.id);
      const craft = document.createElement("button");
      craft.type = "button";
      craft.className = "ui-button";
      craft.textContent = "Создать";
      craft.disabled = !status.ok;
      craft.title = status.ok ? `Создать: ${item.name}` : (status.reason ?? "");
      craft.addEventListener("click", () => {
        const ok = { value: false };
        store.update((draft) => {
          ok.value = craftItem(draft, content, item.id);
        });
        if (ok.value) setMessage(`Создано: ${item.name}`);
        else setMessage(status.reason ?? "Не получилось", true);
        afterChange();
      });
      return row(
        item.name,
        `${inputs} · ${STAT_LABELS[recipe.stat]} ≥ ${recipe.dc} (сейчас ${statValue})`,
        [craft],
      );
    });
  }

  function buildMapPane(): HTMLElement[] {
    const model = buildMapModel(store.get(), content);
    const wrap = document.createElement("div");
    wrap.className = "ui-menu__map";
    wrap.append(renderMapSVG(model));
    const legend = document.createElement("div");
    legend.className = "ui-menu__map-legend";
    legend.textContent =
      "Сплошная линия — проход открыт, пунктир — закрыто. Подсвеченный блок — вы здесь. " +
      "Под названием: кто встретится, что можно обыскать и куда ведут активные задания.";
    const els: HTMLElement[] = [wrap, legend];
    if (opts.onFastTravel && model.travel.length > 0) {
      els.push(headerRow("Быстрое перемещение (−1 слот времени)"));
      for (const id of model.travel) {
        const title = LOCATION_TITLES[id] ?? id;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ui-button";
        button.textContent = "Переместиться";
        button.addEventListener("click", () => {
          if (!shown) return;
          opts.onFastTravel?.(id);
          close();
        });
        els.push(row(title, "−1 слот · прибытие у входа", [button]));
      }
    }
    return els;
  }

  function buildSettingsPane(): HTMLElement[] {
    const els: HTMLElement[] = [];
    const graphics = readGraphicsSettings();

    /** Заголовок настройки + строка на каждый вариант (текущий отмечен кнопкой). */
    const choiceRows = <T extends string>(
      title: string,
      current: T,
      values: readonly T[],
      label: (value: T) => string,
      detail: (value: T) => string,
      pick: (value: T) => void,
    ): HTMLElement[] => {
      const result: HTMLElement[] = [headerRow(title)];
      for (const value of values) {
        const selected = value === current;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ui-button" + (selected ? " ui-button--primary" : "");
        button.textContent = selected ? "Выбрано" : "Выбрать";
        button.addEventListener("click", () => {
          if (shown) pick(value);
        });
        result.push(row(label(value), detail(value), [button]));
      }
      return result;
    };

    const applyGraphics = (patch: Partial<GraphicsSettings>, message: string): void => {
      const next = { ...graphics, ...patch };
      writeGraphicsSettings(next);
      opts.onGraphicsChange(next);
      setMessage(message);
      renderPane("settings");
    };

    els.push(
      ...choiceRows(
        "Качество графики",
        graphics.quality,
        GRAPHICS_QUALITIES,
        (value) => GRAPHICS_QUALITY_PRESETS[value].label,
        (value) => `рендер ${Math.round(GRAPHICS_QUALITY_PRESETS[value].renderScale * 100)}%`,
        (value) =>
          applyGraphics(
            { quality: value },
            `Качество графики: ${GRAPHICS_QUALITY_PRESETS[value].label.toLowerCase()}`,
          ),
      ),
      ...choiceRows(
        "Тени",
        graphics.shadows,
        SHADOW_QUALITIES,
        (value) => SHADOW_PRESETS[value].label,
        (value) =>
          value === "off"
            ? "без просчёта"
            : `карта ${SHADOW_PRESETS[value].mapSize}×${SHADOW_PRESETS[value].mapSize}`,
        (value) =>
          applyGraphics({ shadows: value }, `Тени: ${SHADOW_PRESETS[value].label.toLowerCase()}`),
      ),
      ...choiceRows(
        "Освещение",
        graphics.lighting,
        LIGHTING_MODES,
        (value) => LIGHTING_PRESETS[value].label,
        (value) =>
          value === "auto"
            ? "яркость по слоту времени"
            : `свет ×${LIGHTING_PRESETS[value].ambient}`,
        (value) =>
          applyGraphics(
            { lighting: value },
            `Освещение: ${LIGHTING_PRESETS[value].label.toLowerCase()}`,
          ),
      ),
    );

    const touchOn = opts.isTouchEnabled();
    const touchToggle = document.createElement("button");
    touchToggle.type = "button";
    touchToggle.className = "ui-button";
    touchToggle.textContent = touchOn ? "Выключить" : "Включить";
    touchToggle.addEventListener("click", () => {
      const next = !opts.isTouchEnabled();
      writeTouchSetting(next);
      opts.onTouchChange(next);
      setMessage(`Тач-управление: ${next ? "вкл" : "выкл"}`);
      renderPane("settings");
    });
    els.push(row("Тач-управление", touchOn ? "включено" : "выключено", [touchToggle]));
    els.push(headerRow("Скорость текста диалога"));
    const current = readTextSpeed();
    for (const step of TEXT_SPEED_STEPS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ui-button" + (step.ms === current ? " ui-button--primary" : "");
      button.textContent = step.ms === current ? "Выбрано" : "Выбрать";
      button.addEventListener("click", () => {
        writeTextSpeed(step.ms);
        opts.onTextSpeedChange(step.ms);
        setMessage(`Скорость текста: ${step.label.toLowerCase()}`);
        renderPane("settings");
      });
      els.push(row(step.label, `${step.ms} мс/символ`, [button]));
    }
    return els;
  }

  const builders: Record<TabId, () => HTMLElement[]> = {
    status: buildStatusPane,
    inventory: buildInventoryPane,
    quests: buildQuestsPane,
    craft: buildCraftPane,
    map: buildMapPane,
    settings: buildSettingsPane,
    // «Система» строится один раз в setup: слоты/файлы хранят свои листенеры.
    system: () => [],
  };

  function renderPane(id: TabId): void {
    // «Система» статична: её DOM строится один раз (слоты/файлы держат листенеры).
    if (id === "system") return;
    const pane = panes.get(id);
    if (!pane) return;
    pane.replaceChildren(...builders[id]());
  }

  // После мутации сейва перерисовать активную панель, сохранив фокус.
  function afterChange(): void {
    const focused = visibleButtons().indexOf(document.activeElement as HTMLButtonElement);
    renderPane(activeTab);
    renderHeader();
    const buttons = visibleButtons();
    if (focused >= 0 && buttons.length > 0) {
      buttons[Math.min(focused, buttons.length - 1)]?.focus();
    }
  }

  function switchTab(id: TabId, options: { focusTab: boolean }): void {
    activeTab = id;
    for (const tab of TABS) {
      const button = tabButtons.get(tab.id)!;
      button.setAttribute("aria-selected", String(tab.id === id));
      const pane = panes.get(tab.id)!;
      pane.hidden = tab.id !== id;
    }
    renderPane(id);
    if (options.focusTab) tabButtons.get(id)?.focus();
  }

  // ─── Навигация ────────────────────────────────────────────────────────────

  function visibleButtons(): HTMLButtonElement[] {
    return Array.from(panel.querySelectorAll<HTMLButtonElement>("button")).filter(
      (button) => !button.disabled && !button.closest("[hidden]"),
    );
  }

  function moveFocus(delta: number): void {
    const buttons = visibleButtons();
    if (buttons.length === 0) return;
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) {
      buttons[0]!.focus();
      return;
    }
    buttons[(index + delta + buttons.length) % buttons.length]!.focus();
  }

  function activateFocused(): void {
    const focused = document.activeElement;
    if (focused instanceof HTMLButtonElement && panel.contains(focused) && !focused.disabled) {
      focused.click();
      return;
    }
    visibleButtons()[0]?.focus();
  }

  function switchTabBy(delta: number): void {
    const index = TABS.findIndex((tab) => tab.id === activeTab);
    const next = TABS[(index + delta + TABS.length) % TABS.length]!;
    switchTab(next.id, { focusTab: true });
  }

  // ─── Слоты/файлы (без изменений по поведению) ──────────────────────────────

  function renderSlots(): void {
    for (const id of SLOT_IDS) {
      const slotRow = rows.get(id);
      if (!slotRow) continue;
      const slot = slotInfos.get(id);
      slotRow.info.textContent = slot
        ? `${slot.heroName}, день ${slot.day} · ${formatSavedAt(slot.savedAt)}`
        : "пусто";
      slotRow.load.disabled = !slot;
      slotRow.remove.disabled = !slot;
    }
  }

  async function refreshSlots(): Promise<void> {
    const seq = ++refreshSeq;
    try {
      const infos = await storage.listSlots();
      if (disposed || seq !== refreshSeq) return;
      slotInfos = new Map(infos.map((info) => [info.id, info]));
      renderSlots();
    } catch (error) {
      if (disposed || seq !== refreshSeq) return;
      setMessage(errorText(error), true);
    }
  }

  async function saveSlot(id: string): Promise<void> {
    try {
      await storage.save(id, store.get());
      if (disposed) return;
      setMessage(`Слот ${id}: сохранено`);
      await refreshSlots();
    } catch (error) {
      if (disposed) return;
      setMessage(errorText(error), true);
    }
  }

  async function loadSlot(id: string): Promise<void> {
    try {
      const loaded = await storage.load(id);
      if (disposed) return;
      if (!loaded) {
        setMessage(`Слот ${id} пуст`, true);
        return;
      }
      store.update((draft) => {
        Object.assign(draft, loaded);
      });
      opts.onLoad?.(loaded);
      setMessage(`Слот ${id}: загружено`);
      resume();
    } catch (error) {
      if (disposed) return;
      setMessage(errorText(error), true);
    }
  }

  async function removeSlot(id: string): Promise<void> {
    try {
      await storage.remove(id);
      if (disposed) return;
      setMessage(`Слот ${id}: удалено`);
      await refreshSlots();
    } catch (error) {
      if (disposed) return;
      setMessage(errorText(error), true);
    }
  }

  function exportToFile(): void {
    try {
      const text = exportSave(store.get());
      const blob = new Blob([text], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `starogorsk-save-day-${store.get().time.day}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setMessage("Сейв экспортирован");
    } catch (error) {
      setMessage(errorText(error), true);
    }
  }

  async function importFromFile(): Promise<void> {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const loaded = importSave(await file.text());
      if (disposed) return;
      store.update((draft) => {
        Object.assign(draft, loaded);
      });
      opts.onLoad?.(loaded);
      setMessage(`Импортирован сейв: день ${loaded.time.day}`);
    } catch (error) {
      if (!disposed) setMessage(errorText(error), true);
    } finally {
      fileInput.value = "";
    }
  }

  // Пока меню открыто, клавиатура не должна доходить до сцены. Keyup пропускаем,
  // чтобы не залипало held-состояние зажатых до паузы клавиш.
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!shown) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.code === "Escape") {
      if (!event.repeat) resume();
      return;
    }
    if (event.code === "ArrowUp") moveFocus(-1);
    else if (event.code === "ArrowDown") moveFocus(1);
    else if (event.code === "ArrowLeft") switchTabBy(-1);
    else if (event.code === "ArrowRight") switchTabBy(1);
    else if ((event.code === "Enter" || event.code === "Space") && !event.repeat) {
      activateFocused();
    }
  };

  const offUiAction = onUiAction((action) => {
    if (!shown) return;
    if (action === "cancel" || action === "menu") {
      resume();
      return;
    }
    if (action === "up") moveFocus(-1);
    else if (action === "down") moveFocus(1);
    else if (action === "left") switchTabBy(-1);
    else if (action === "right") switchTabBy(1);
    else if (action === "confirm") activateFocused();
  });

  // Мышь/колесо внутри оверлея не всплывают к документу и canvas.
  const stopEvent = (event: Event): void => {
    event.stopPropagation();
  };

  root.addEventListener("click", stopEvent);
  root.addEventListener("pointerdown", stopEvent);
  root.addEventListener("wheel", stopEvent, { passive: true });
  root.addEventListener("contextmenu", stopEvent);

  function applyVisibility(): void {
    root.classList.toggle("ui-menu--open", shown);
    document.body.classList.toggle("ui-menu-open", shown);
  }

  function open(): void {
    if (shown || disposed) return;
    shown = true;
    questsShowDone = false;
    setMessage("");
    renderHeader();
    applyVisibility();
    window.addEventListener("keydown", onKeyDown, true);
    switchTab(activeTab, { focusTab: true });
    // Фокус остаётся на активной вкладке (switchTab выше), не на «×».
    void refreshSlots();
  }

  function close(): void {
    if (!shown) return;
    shown = false;
    applyVisibility();
    window.removeEventListener("keydown", onKeyDown, true);
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && panel.contains(focused)) focused.blur();
  }

  function resume(): void {
    close();
    opts.onResume();
  }

  return {
    open,
    close,
    toggle(): void {
      if (shown) resume();
      else open();
    },
    isOpen: () => shown,
    dispose(): void {
      disposed = true;
      offUiAction();
      close();
      root.removeEventListener("click", stopEvent);
      root.removeEventListener("pointerdown", stopEvent);
      root.removeEventListener("wheel", stopEvent);
      root.removeEventListener("contextmenu", stopEvent);
      root.remove();
    },
  };
}
