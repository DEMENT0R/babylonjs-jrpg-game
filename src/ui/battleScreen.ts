// HTML-оверлей боя: только рисует CombatState и зовёт onAction/onClose.
// Вся логика — в systems/combat.ts; Babylon и store здесь не используются.
import type { AllyFighter, CombatAction, CombatActionId, CombatState } from "../systems/combat";
import { availableActions, availableItems, strongestAction } from "../systems/combat";
import { onUiAction } from "../core/uiActions";
import "./battleScreen.css";

export interface BattleScreenOptions {
  onAction(action: CombatAction): void;
  onClose(): void;
}

export interface BattleScreen {
  render(state: CombatState): void;
  show(): void;
  hide(): void;
  dispose(): void;
}

const ACTION_LABELS: Record<CombatActionId, string> = {
  strike: "Ударить",
  defend: "Защищаться",
  heal: "Перевязать",
  persuade: "Уговорить",
  flee: "Сбежать",
};

const OUTCOME_LABELS: Record<Exclude<CombatState["outcome"], "ongoing">, string> = {
  win: "Победа",
  lose: "Поражение",
  fled: "Бой прерван",
};

const ACTIVE_CLASS = "ui-battle-active";

interface BarParts {
  bar: HTMLDivElement;
  fill: HTMLDivElement;
}

/** HP до последнего render: цифры урона/лечения считаются только по дельтам. */
interface HpSnapshot {
  hero: number;
  enemy: number;
  allies: Map<string, number>;
}

const DELTA_LIFETIME_MS = 520;

function snapshotHp(state: CombatState): HpSnapshot {
  return {
    hero: state.hero.hp,
    enemy: state.enemy.hp,
    allies: new Map(state.allies.map((ally) => [ally.id, ally.hp])),
  };
}

function createBar(kind: string): BarParts {
  const bar = document.createElement("div");
  bar.className = `ui-battle__bar ui-battle__bar--${kind}`;
  const fill = document.createElement("div");
  fill.className = "ui-battle__fill";
  bar.append(fill);
  return { bar, fill };
}

function percent(fighter: { hp: number; maxHp: number }): string {
  const ratio = fighter.maxHp > 0 ? Math.max(0, fighter.hp) / fighter.maxHp : 0;
  return `${Math.round(Math.min(1, ratio) * 100)}%`;
}

export function createBattleScreen(host: HTMLElement, opts: BattleScreenOptions): BattleScreen {
  const root = document.createElement("div");
  root.className = "ui-battle";
  root.hidden = true;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Бой");

  // Верх: имя и HP врага — компактно у его позиции, центр/верх сцены не закрыт.
  const enemyPanel = document.createElement("div");
  enemyPanel.className = "ui-battle__enemy";
  const enemyName = document.createElement("span");
  enemyName.className = "ui-battle__enemy-name";
  const enemyValue = document.createElement("span");
  enemyValue.className = "ui-battle__value";
  const enemyHead = document.createElement("div");
  enemyHead.className = "ui-battle__fighter-head";
  const enemyTurn = document.createElement("span");
  enemyTurn.className = "ui-battle__turn";
  enemyHead.append(enemyName, enemyTurn, enemyValue);
  const enemyBar = createBar("enemy");
  enemyPanel.append(enemyHead, enemyBar.bar);

  // Низ: полоса на всю ширину — партия слева, лог/тикер в центре, действия справа.
  const dock = document.createElement("div");
  dock.className = "ui-battle__dock";

  const party = document.createElement("div");
  party.className = "ui-battle__party";
  const heroRow = document.createElement("div");
  heroRow.className = "ui-battle__fighter ui-battle__fighter--hero";
  const heroName = document.createElement("span");
  heroName.className = "ui-battle__fighter-name";
  const heroValue = document.createElement("span");
  heroValue.className = "ui-battle__value";
  const heroHead = document.createElement("div");
  heroHead.className = "ui-battle__fighter-head";
  heroHead.append(heroName, heroValue);
  const heroBar = createBar("hero");
  heroRow.append(heroHead, heroBar.bar);
  const alliesRow = document.createElement("div");
  alliesRow.className = "ui-battle__allies";
  party.append(heroRow, alliesRow);

  const feed = document.createElement("div");
  feed.className = "ui-battle__feed";
  const telegraph = document.createElement("div");
  telegraph.className = "ui-battle__telegraph";
  telegraph.hidden = true;
  const ticker = document.createElement("button");
  ticker.type = "button";
  ticker.className = "ui-battle__ticker";
  ticker.setAttribute("aria-expanded", "false");
  ticker.title = "Развернуть журнал боя";
  const tickerText = document.createElement("span");
  tickerText.className = "ui-battle__ticker-text";
  const tickerBadge = document.createElement("span");
  tickerBadge.className = "ui-battle__ticker-badge";
  tickerBadge.textContent = "журнал · Tab";
  ticker.append(tickerText, tickerBadge);
  const journal = document.createElement("div");
  journal.className = "ui-battle__journal";
  journal.hidden = true;
  feed.append(telegraph, ticker, journal);

  const controls = document.createElement("div");
  controls.className = "ui-battle__controls";
  const actions = document.createElement("div");
  actions.className = "ui-battle__actions";

  const hint = document.createElement("div");
  hint.className = "ui-battle__hint";
  hint.textContent = "←/→ — выбор · Enter/A — действие · Tab — журнал";

  const result = document.createElement("div");
  result.className = "ui-battle__result";
  result.hidden = true;
  const resultText = document.createElement("span");
  resultText.className = "ui-battle__result-text";
  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "ui-battle__button ui-battle__button--continue";
  closeButton.textContent = "Продолжить";
  closeButton.addEventListener("click", () => opts.onClose());
  result.append(resultText, closeButton);
  controls.append(actions, hint, result);

  dock.append(party, feed, controls);
  root.append(enemyPanel, dock);
  host.appendChild(root);

  let visible = false;
  let ongoing = false;
  let itemMode = false;
  let journalOpen = false;
  let current: CombatState | null = null;
  let previousHp: HpSnapshot | null = null;
  const deltaTimers = new Set<number>();
  let selected = 0;
  let actionButtons: HTMLButtonElement[] = [];

  function setJournal(open: boolean): void {
    journalOpen = open;
    journal.hidden = !open;
    ticker.setAttribute("aria-expanded", String(open));
  }

  function toggleJournal(): void {
    setJournal(!journalOpen);
  }

  ticker.addEventListener("click", toggleJournal);

  const highlight = (): void => {
    actionButtons.forEach((button, index) => {
      button.classList.toggle("ui-battle__button--active", index === selected);
    });
  };

  function moveSelection(delta: number): void {
    if (actionButtons.length === 0) return;
    selected = (selected + delta + actionButtons.length) % actionButtons.length;
    highlight();
  }

  function confirmSelection(): void {
    if (actionButtons.length > 0) {
      actionButtons[selected]?.click();
      return;
    }
    if (!ongoing) opts.onClose();
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!visible) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (event.code === "Tab") {
      toggleJournal();
      return;
    }
    const confirm = event.code === "Enter" || event.code === "Space" || event.code === "KeyE";
    if (!ongoing) {
      if (confirm || event.code === "Escape") opts.onClose();
      return;
    }
    if (itemMode && event.code === "Escape") {
      backToActions();
      return;
    }
    if (event.code === "ArrowLeft" || event.code === "ArrowUp" || event.code === "KeyA") {
      moveSelection(-1);
    } else if (event.code === "ArrowRight" || event.code === "ArrowDown" || event.code === "KeyD") {
      moveSelection(1);
    } else if (confirm) {
      confirmSelection();
    }
  };

  const offUiAction = onUiAction((action) => {
    if (!visible) return;
    if (!ongoing) {
      if (action === "confirm" || action === "cancel" || action === "menu") opts.onClose();
      return;
    }
    if (itemMode && action === "cancel") backToActions();
    else if (action === "left" || action === "up") moveSelection(-1);
    else if (action === "right" || action === "down") moveSelection(1);
    else if (action === "confirm") confirmSelection();
  });

  window.addEventListener("keydown", onKeyDown, true);

  function updateFighter(
    nameEl: HTMLElement,
    valueEl: HTMLElement,
    fill: HTMLElement,
    fighter: CombatState["hero"],
  ): void {
    nameEl.textContent = fighter.name;
    valueEl.textContent = `${fighter.hp}/${fighter.maxHp} HP`;
    fill.style.width = percent(fighter);
  }

  function spawnDelta(anchor: HTMLElement, delta: number): void {
    if (delta === 0) return;
    const element = document.createElement("span");
    element.className = `ui-battle__delta ui-battle__delta--${delta > 0 ? "heal" : "damage"}`;
    element.textContent = delta > 0 ? `+${delta}` : String(delta);
    anchor.append(element);
    const timer = window.setTimeout(() => {
      deltaTimers.delete(timer);
      element.remove();
    }, DELTA_LIFETIME_MS);
    deltaTimers.add(timer);
  }

  function clearDeltas(): void {
    for (const timer of deltaTimers) window.clearTimeout(timer);
    deltaTimers.clear();
    for (const element of root.querySelectorAll(".ui-battle__delta")) element.remove();
  }

  function renderAlly(ally: AllyFighter): HTMLDivElement {
    const row = document.createElement("div");
    row.className = "ui-battle__fighter ui-battle__fighter--ally";
    const head = document.createElement("div");
    head.className = "ui-battle__fighter-head";
    const name = document.createElement("span");
    name.className = "ui-battle__fighter-name";
    name.textContent = ally.name;
    const value = document.createElement("span");
    value.className = "ui-battle__value";
    value.textContent = `${ally.hp}/${ally.maxHp} HP`;
    const bar = createBar("ally");
    bar.fill.style.width = percent(ally);
    head.append(name, value);
    row.append(head, bar.bar);
    return row;
  }

  function renderAllies(allies: AllyFighter[]): Map<string, HTMLDivElement> {
    const rows = new Map<string, HTMLDivElement>();
    const elements = allies.map((ally) => {
      const row = renderAlly(ally);
      rows.set(ally.id, row);
      return row;
    });
    alliesRow.replaceChildren(...elements);
    alliesRow.hidden = allies.length === 0;
    return rows;
  }

  function render(state: CombatState): void {
    const previous = previousHp;
    const heroDelta = previous ? state.hero.hp - previous.hero : 0;
    const enemyDelta = previous ? state.enemy.hp - previous.enemy : 0;
    const allyDeltas = new Map<string, number>();
    if (previous) {
      for (const ally of state.allies) {
        const old = previous.allies.get(ally.id);
        if (old !== undefined && old !== ally.hp) allyDeltas.set(ally.id, ally.hp - old);
      }
    }

    updateFighter(enemyName, enemyValue, enemyBar.fill, state.enemy);
    updateFighter(heroName, heroValue, heroBar.fill, state.hero);
    const allyRows = renderAllies(state.allies);
    if (enemyDelta !== 0) spawnDelta(enemyPanel, enemyDelta);
    if (heroDelta !== 0) spawnDelta(heroRow, heroDelta);
    for (const [id, delta] of allyDeltas) {
      const row = allyRows.get(id);
      if (row) spawnDelta(row, delta);
    }
    previousHp = snapshotHp(state);

    enemyTurn.textContent = `Ход ${state.turn}`;
    const ready = state.outcome === "ongoing" ? strongestAction(state.enemyActions) : undefined;
    telegraph.hidden = !ready;
    telegraph.textContent = ready ? `Враг готовит: ${ready.name}` : "";

    const latest = state.log[state.log.length - 1] ?? "";
    tickerText.textContent = latest;
    journal.textContent = state.log.join("\n");
    journal.scrollTop = journal.scrollHeight;

    current = state;
    const outcome = state.outcome;
    ongoing = outcome === "ongoing";
    hint.hidden = outcome !== "ongoing";
    if (outcome === "ongoing") {
      result.hidden = true;
      actions.hidden = false;
      renderActions(state);
    } else {
      actions.hidden = true;
      result.hidden = false;
      resultText.textContent = OUTCOME_LABELS[outcome];
    }
  }

  function button(label: string, onClick: () => void): HTMLButtonElement {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "ui-battle__button";
    element.textContent = label;
    element.addEventListener("click", onClick);
    return element;
  }

  /** Основной ряд: базовые действия + «Предмет», если есть что использовать. */
  function renderActions(state: CombatState): void {
    itemMode = false;
    actions.hidden = false;
    actions.replaceChildren();
    actionButtons = [];
    selected = 0;
    for (const action of availableActions(state)) {
      const element = button(ACTION_LABELS[action], () => opts.onAction(action));
      actions.appendChild(element);
      actionButtons.push(element);
    }
    const items = availableItems(state);
    if (items.length > 0) {
      const element = button("Предмет", () => renderItems(state));
      actions.appendChild(element);
      actionButtons.push(element);
    }
    highlight();
  }

  /** Ряд предметов: расходники с остатком + «Назад». */
  function renderItems(state: CombatState): void {
    itemMode = true;
    actions.replaceChildren();
    actionButtons = [];
    selected = 0;
    for (const id of availableItems(state)) {
      const usable = state.usableItems[id];
      if (!usable) continue;
      const qty = state.items[id] ?? 0;
      const element = button(`${usable.name} ×${qty}`, () =>
        opts.onAction({ type: "item", item: id }),
      );
      element.title = `Восстановить ${usable.hp} HP`;
      actions.appendChild(element);
      actionButtons.push(element);
    }
    const back = button("Назад", () => renderActions(state));
    actions.appendChild(back);
    actionButtons.push(back);
    highlight();
  }

  function backToActions(): void {
    if (current) renderActions(current);
  }

  return {
    render,
    show(): void {
      visible = true;
      setJournal(false);
      root.hidden = false;
      document.documentElement.classList.add(ACTIVE_CLASS);
    },
    hide(): void {
      visible = false;
      clearDeltas();
      previousHp = null;
      root.hidden = true;
      document.documentElement.classList.remove(ACTIVE_CLASS);
    },
    dispose(): void {
      visible = false;
      offUiAction();
      window.removeEventListener("keydown", onKeyDown, true);
      clearDeltas();
      document.documentElement.classList.remove(ACTIVE_CLASS);
      root.remove();
    },
  };
}
