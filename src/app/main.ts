import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createBattleStage } from "./battleStage";
import { createCharacterView, heroLook } from "./characters";
import { createNpcPresenter } from "./npcs";
import { createPropPresenter } from "./props";
import { createContainerPresenter } from "./containers";
import { loadBundledContent } from "../content/bundled";
import type { Effect, Encounter } from "../content/types";
import { createGameEngine } from "../core/engine";
import { createGraphics } from "../core/graphics";
import { createGamepadDriver } from "../core/gamepad";
import { attachKeyboard, createInputState } from "../core/input";
import { startGameLoop } from "../core/loop";
import { createPhasedAssets } from "../core/phasedAssets";
import { getLocation, SceneManager, registerLocation } from "../core/scenes";
import { emitUiAction } from "../core/uiActions";
import { LocalStorageProvider } from "../state/persistence/LocalStorageProvider";
import { createStore } from "../state/store";
import { act, startCombat, type CombatState } from "../systems/combat";
import { advanceTime } from "../systems/effects";
import { selectEncounter, settleEncounter } from "../systems/encounters";
import {
  canOpenContainer,
  containerHint,
  findContainerAt,
  openContainer,
} from "../systems/containers";
import { npcDialogId } from "../systems/dialog";
import { newGameForBackground } from "../systems/character";
import { addItem, countItem, removeItem } from "../systems/inventory";
import { onQuestEvent, type QuestEvent } from "../systems/quest";
import { awardXp, maxHp } from "../systems/stats";
import { createBattleScreen } from "../ui/battleScreen";
import type { BackgroundId, GameState, TimeSlot, WorldPhase } from "../types";
import { createCharacterSelect } from "../ui/characterSelect";
import { createChangelogViewer } from "../ui/changelog";
import { createTitleScreen } from "../ui/titleScreen";
import { createDialogBox } from "../ui/dialogBox";
import { createHud } from "../ui/hud";
import { createInteractHint } from "../ui/interactHint";
import { createLoadingScreen } from "../ui/loadingScreen";
import { createLocationLabel } from "../ui/locationLabel";
import { createToast } from "../ui/toast";
import { createPauseMenu } from "../ui/menu";
import { attachTouchControls, prefersTouchControls } from "../ui/touchControls";
import {
  readGraphicsSettings,
  readTextSpeed,
  readTouchSetting,
  writeTouchSetting,
} from "../ui/settings";
import { ARRIVAL, allLocations, isExitOpen } from "../world";
import { demoRoom } from "../world/locations/demo-room";

const TALK_RADIUS = 1.8;
const FIRST_VISIT_TOAST_MS = 6000;

declare global {
  interface Window {
    /** Отладочный доступ (консоль браузера): позиция/время/локация/фаза. */
    __jrpg?: {
      pos(): [number, number];
      time(): { day: number; slot: TimeSlot };
      location(): string;
      phase(): WorldPhase;
      engineInfo(): { fps: number; dtMs: number };
      /** Отладочный запуск боя: id врага из контента. */
      fight(enemyId: string): void;
      ui(): {
        dialog: boolean;
        menu: boolean;
        select: boolean;
        battle: boolean;
        loading: boolean;
      };
      /** Отладочный переход в локацию (для ручной проверки). */
      goto(location: string): void;
      /** Снимок сейва (диагностика в консоли). */
      save(): GameState;
    };
  }
}

const content = loadBundledContent();
const { engine, scene } = createGameEngine();
const input = createInputState();
attachKeyboard(input);
// Тач-панель: ?touch=1|0 — ручной override, иначе сохранённая настройка или auto-detect.
const forcedTouch = new URLSearchParams(window.location.search).get("touch");
const touchEnabled =
  forcedTouch !== null ? forcedTouch === "1" : (readTouchSetting() ?? prefersTouchControls());
let touch = touchEnabled ? attachTouchControls(input) : null;

/** Применить настройку тач-панели: панель создаётся/убирается на лету. */
function setTouchEnabled(on: boolean): void {
  writeTouchSetting(on);
  if (on) {
    touch ??= attachTouchControls(input);
  } else if (touch) {
    touch.dispose();
    touch = null;
  }
}

const assets = createPhasedAssets(scene);
const graphics = createGraphics(scene, engine, assets.sun);
const graphicsSettings = readGraphicsSettings();

// До character select — стартовый сейв интерна; выбор бэкграунда заменит его.
const store = createStore<GameState>(newGameForBackground(content, "intern"));
assets.setSlot(store.get().time.slot);
assets.setLightingMode(graphicsSettings.lighting);
graphics.apply(graphicsSettings);

// Кадр комнаты целиком: ближняя (южная) стена с дверью не уходит под низ экрана,
// дальняя стена и боковые двери остаются в поле зрения. Числа подобраны под
// комнату 20×20 и типичный ландшафтный аспект; игрок остаётся читаемого размера.
const camera = new ArcRotateCamera(
  "camera",
  -Math.PI / 2,
  1.05,
  21,
  new Vector3(0, 1, -1.6),
  scene,
);
camera.fov = 0.9;
scene.activeCamera = camera;

const hero = createCharacterView(scene, "player", heroLook(store.get().hero.background), {
  radius: 0.35,
  height: 1.4,
  color: "#4a7fb5",
});

registerLocation(demoRoom);
for (const def of allLocations) registerLocation(def);

const manager = new SceneManager({
  scene,
  assets,
  store,
  input,
  content,
  player: { mesh: hero.root, radius: 0.4 },
  isExitOpen,
});
manager.enter(store.get().location, { x: store.get().pos[0]!, z: store.get().pos[1]! });

const npcPresenter = createNpcPresenter(scene, content);
const propPresenter = createPropPresenter(scene);
const containerPresenter = createContainerPresenter(scene, content);
const lootToast = createToast({ className: "ui-loot-toast" }); // найденное/первый вход
const questToast = createToast({
  className: "ui-quest-toast",
  queue: true,
  visibleMs: 4200,
}); // прогресс квестов; сообщения подряд не перебивают друг друга
const locationLabel = createLocationLabel(); // название локации в углу, 10 с
const loader = createLoadingScreen(); // ресурсы текущего уровня
createHud(store); // живёт до перезагрузки страницы
const dialog = createDialogBox({ content, store, typeMs: readTextSpeed() });

// Подпись объекта в фокусе: E — клавиатура, ◆ — тач-панель (меню меняет на лету).
const interactHint = createInteractHint({ keyLabel: () => (touch ? "◆" : "E") });
const storage = new LocalStorageProvider();
const menu = createPauseMenu({
  storage,
  store,
  content,
  onResume: () => {},
  onQuit: () => window.location.reload(),
  isTouchEnabled: () => touch !== null,
  onTouchChange: setTouchEnabled,
  onTextSpeedChange: (ms) => dialog.setTextSpeed(ms),
  onGraphicsChange: (settings) => {
    assets.setLightingMode(settings.lighting);
    graphics.apply(settings);
  },
  onFastTravel: (to) => {
    const arrival = ARRIVAL[to];
    if (!arrival) return;
    store.update((draft) => {
      draft.location = to;
      draft.pos = [arrival.x, arrival.z];
      advanceTime(draft, content, 1);
    });
  },
  onLoad: (loaded) => {
    assets.setSlot(loaded.time.slot);
    // Сейв мог быть сохранён уже в локации стычки — перепроверить её при загрузке.
    encounterCheckedLocation = "";
    manager.enter(loaded.location, { x: loaded.pos[0]!, z: loaded.pos[1]! });
  },
});

// Бой: экран только рисует состояние, вся логика — systems/combat.ts.
let battle: CombatState | null = null;
let battleXp = 0;
/** Уведомления о квестах, дождавшиеся закрытия боя: оверлей боя перекрывает тост. */
const pendingQuestNotices: string[] = [];
/** Стычка, запустившая текущий бой (null — отладочный бой с клавиши B). */
let activeEncounter: Encounter | null = null;
const battleScreen = createBattleScreen(document.body, {
  onAction: (action) => {
    if (!battle || battle.outcome !== "ongoing") return;
    const before = battle;
    battle = act(battle, action);
    battleScreen.render(battle);
    if (battle.enemy.hp < before.enemy.hp) battleStage.hit("enemy");
    if (battle.hero.hp < before.hero.hp) battleStage.hit("hero");
    // Победу показываем падением врага; отдельного клипа смерти нет.
    if (before.outcome === "ongoing" && battle.outcome === "win") battleStage.victory();
    if (battle.outcome !== "ongoing") settleBattle(battle);
  },
  onClose: () => {
    // Сначала вернуть камеру/убрать врага, затем скрыть оверлей.
    battleStage.end();
    battleScreen.hide();
    battle = null;
    for (const text of pendingQuestNotices.splice(0)) questToast.show(text);
  },
});
const battleStage = createBattleStage(scene, camera);

/** Текст уведомления о переходе квеста (формат — часть игрового UI). */
function questEventText(event: QuestEvent): string {
  switch (event.type) {
    case "started":
      return `Новый квест: «${event.quest.title}»`;
    case "advanced":
      return `Квест «${event.quest.title}»: ${event.stage.description}`;
    case "completed":
      return `Квест выполнен: «${event.quest.title}»`;
    case "failed":
      return `Квест провален: «${event.quest.title}»`;
  }
}

onQuestEvent((event) => {
  const text = questEventText(event);
  if (battle) pendingQuestNotices.push(text);
  else questToast.show(text);
});

function startBattle(enemyId: string): void {
  if (battle || modalOpen()) return;
  const state = store.get();
  const enemy = content.getEnemy(enemyId);
  const items: Record<string, number> = {};
  const usableItems: Record<string, { name: string; hp: number }> = {};
  for (const entry of state.inventory) {
    items[entry.item] = entry.qty;
    const item = content.getItem(entry.item);
    const hpEffect = item.effects.find(
      (effect): effect is Extract<Effect, { type: "hp" }> =>
        effect.type === "hp" && effect.delta > 0,
    );
    if (item.category === "consumable" && hpEffect) {
      usableItems[entry.item] = { name: item.name, hp: hpEffect.delta };
    }
  }
  battleXp = enemy.xp;
  // Партия на момент начала боя: боевые профили соратников из контента
  // (каждый joinable НПС имеет профиль — инвариант валидатора контента).
  const allies = state.party.map((npcId) => {
    const companion = content.getCompanion(npcId);
    return {
      id: companion.id,
      name: companion.name,
      hp: companion.stats.hp,
      maxHp: companion.stats.hp,
      atk: companion.stats.atk,
      heal: companion.stats.heal,
    };
  });
  battle = startCombat(
    {
      id: "hero",
      name: state.hero.name,
      hp: state.hero.hp,
      maxHp: maxHp(state),
      stats: { ...state.hero.stats },
      items,
      allies,
    },
    enemy,
  );
  battleScreen.render(battle);
  battleScreen.show();
  battleStage.start(enemy.id, enemy.name, hero.root.position, hero.root.rotation.y);
}

/** Исход боя в сейв: HP, XP/лут за победу; поражение — больница-квартира с 1 HP. */
function settleBattle(result: CombatState): void {
  const encounter = activeEncounter;
  activeEncounter = null;
  store.update((draft) => {
    draft.hero.hp = Math.min(maxHp(draft), Math.max(0, result.hero.hp));
    // Расходники, потраченные в бою (в т.ч. «Перевязать»), уходят из сейва.
    for (const [itemId, qty] of Object.entries(result.items)) {
      const have = countItem(draft, itemId);
      if (qty < have) removeItem(draft, content, itemId, have - qty);
    }
    if (result.outcome === "win") {
      awardXp(draft, battleXp);
      for (const item of result.loot) addItem(draft, content, item, 1);
    } else if (result.outcome === "lose") {
      draft.hero.hp = 1;
      draft.location = "apartment";
      draft.pos = [0, 0];
    }
    if (encounter && result.outcome !== "ongoing") {
      settleEncounter(content, encounter, result.outcome, draft);
    }
  });
}

const select = createCharacterSelect({
  content,
  onPick: (background: BackgroundId) => {
    // Подписка на store ниже сама перекрасит слот/фазу и пересоберёт локацию.
    store.update((draft) => {
      Object.assign(draft, newGameForBackground(content, background));
    });
  },
});

// Титульный экран при запуске вместо немедленного выбора персонажа.
// Порядок создания важен: keydown-обработчик титула регистрируется раньше
// ченджлога, чтобы в одном нажатии увидеть открытый ченджлог и не среагировать.
const title = createTitleScreen({
  storage,
  isChangelogOpen: () => changelog.isOpen(),
  onNewGame: () => select.open(),
  onChangelog: () => changelog.open(),
  // Как onLoad меню: применяем сейв и пересобираем сцену под него.
  onLoad: (loaded) => {
    store.update((draft) => {
      Object.assign(draft, loaded);
    });
    assets.setSlot(loaded.time.slot);
    encounterCheckedLocation = "";
    manager.enter(loaded.location, { x: loaded.pos[0]!, z: loaded.pos[1]! });
  },
});
const changelog = createChangelogViewer();

// Смена слота времени/фазы мира должна отражаться на сцене (T-клавиша и эффекты контента).
let lastSlot = store.get().time.slot;
let lastPhase = store.get().worldPhase;
let lastLocation = store.get().location;
let lastBackground = store.get().hero.background;
store.subscribe((state) => {
  if (state.time.slot !== lastSlot) {
    lastSlot = state.time.slot;
    assets.setSlot(state.time.slot);
  }
  if (state.worldPhase !== lastPhase || state.location !== lastLocation) {
    lastPhase = state.worldPhase;
    lastLocation = state.location;
    manager.enter(state.location, { x: state.pos[0]!, z: state.pos[1]! });
  }
  if (state.hero.background !== lastBackground) {
    lastBackground = state.hero.background;
    hero.setLook(heroLook(state.hero.background));
  }
});

window.addEventListener("keydown", (e) => {
  if (
    e.repeat ||
    dialog.isOpen() ||
    menu.isOpen() ||
    select.isOpen() ||
    title.isOpen() ||
    loader.isOpen() ||
    battle
  ) {
    return;
  }
  if (e.code === "KeyT") {
    store.update((draft) => advanceTime(draft, content, 1));
  } else if (e.code === "KeyB") {
    // Отладочный вход в бой до контентного триггера акта 1.
    startBattle(store.get().worldPhase >= 2 ? "klesh" : "bully");
  }
});

window.__jrpg = {
  pos: () => store.get().pos,
  time: () => store.get().time,
  location: () => store.get().location,
  phase: () => store.get().worldPhase,
  engineInfo: () => ({ fps: engine.getFps(), dtMs: engine.getDeltaTime() }),
  fight: (enemyId) => startBattle(enemyId),
  ui: () => ({
    dialog: dialog.isOpen(),
    menu: menu.isOpen(),
    select: select.isOpen(),
    battle: battle !== null,
    loading: loader.isOpen(),
  }),
  goto: (location) => manager.enter(location),
  save: () => store.get(),
};

function modalOpen(): boolean {
  return (
    dialog.isOpen() ||
    menu.isOpen() ||
    select.isOpen() ||
    title.isOpen() ||
    changelog.isOpen() ||
    loader.isOpen() ||
    battle !== null
  );
}

let encounterCheckedLocation = "";
let visitCheckedLocation = "";
let lastLabeledLocation = "";
let lastPlayerX = store.get().pos[0]!;
let lastPlayerZ = store.get().pos[1]!;
let loadedKey = "";
let loadingKey = "";
let loadToken = 0;

/** Загрузить GLB-ресурсы локации и держать ввод заблокированным до готовности.
 *  Токен отбрасывает результат, если за время загрузки локация/фаза сменились. */
function startLevelLoad(location: string, phase: WorldPhase): void {
  const key = `${location}@${phase}`;
  const token = ++loadToken;
  loadingKey = key;
  const total = propPresenter.count(location, phase) + npcPresenter.count(location, phase) + 1;
  let done = 0;
  const step = (): void => {
    if (token !== loadToken) return;
    done = Math.min(total, done + 1);
    loader.setProgress(done, total);
  };
  locationLabel.hide();
  lootToast.hide();
  loader.show(getLocation(location)?.name ?? location, total);
  void (async () => {
    try {
      await Promise.all([
        propPresenter.sync(location, phase, step),
        npcPresenter.sync(location, phase, step),
        hero.whenReady().then(step, step),
      ]);
    } catch (error) {
      // Ошибка не должна запирать игрока: плейсхолдеры остаются, лоадер закрывается.
      console.error(`локация "${location}": ресурсы не загрузились`, error);
    } finally {
      if (token !== loadToken) return;
      loadingKey = "";
      loadedKey = key;
      loader.hide();
    }
  })();
}

const gamepad = createGamepadDriver(input, (action) => {
  if (modalOpen()) emitUiAction(action);
});

startGameLoop(engine, scene, input, (dt) => {
  const state = store.get();
  const key = `${state.location}@${state.worldPhase}`;
  if (key !== loadedKey && key !== loadingKey) startLevelLoad(state.location, state.worldPhase);
  if (loader.isOpen()) {
    touch?.setActive(false);
    hero.setMotion("idle");
    hero.tick(dt);
    interactHint.hide();
    return;
  }

  const modalWasOpen = modalOpen();
  gamepad.poll(navigator.getGamepads?.() ?? []);
  touch?.setActive(!modalWasOpen);
  // Кадр, в котором модал закрыли геймпадом, не должен протекать в сцену.
  if (modalWasOpen) {
    // Бой — единственный модал, где сцена продолжает жить: камера и враг тикают.
    if (battle) battleStage.tick(dt);
    hero.setMotion("idle");
    hero.tick(dt);
    interactHint.hide();
    return;
  }

  // Название локации при каждом входе: 10 с, затем плавно скрывается.
  if (state.location !== lastLabeledLocation) {
    lastLabeledLocation = state.location;
    locationLabel.show(getLocation(state.location)?.name ?? state.location);
  }
  containerPresenter.sync(state);
  if (modalOpen()) {
    if (battle) battleStage.tick(dt);
    hero.setMotion("idle");
    hero.tick(dt);
    interactHint.hide();
    return;
  }

  // Подпись локации показывается один раз на сейв: первый вход помечается
  // флагом visited-<id> в стейте (переживает загрузки).
  if (state.location !== visitCheckedLocation) {
    visitCheckedLocation = state.location;
    const def = getLocation(state.location);
    if (def?.firstVisitText && !state.flags[`visited-${state.location}`]) {
      store.update((draft) => {
        draft.flags[`visited-${state.location}`] = true;
      });
      lootToast.show(def.firstVisitText, FIRST_VISIT_TOAST_MS);
    }
  }

  // Стычка проверяется один раз на вход в локацию: побег/поражение не запирают
  // игрока, а повторный вход даёт новую попытку (успех помечает стычку пройденной).
  if (state.location !== encounterCheckedLocation) {
    encounterCheckedLocation = state.location;
    const encounter = selectEncounter(content, state);
    if (encounter) {
      activeEncounter = encounter;
      interactHint.hide();
      startBattle(encounter.enemy);
      return;
    }
  }

  manager.update(dt);
  // Модель героя: движение по фактической дельте позиции (коллизия блокирует —
  // анимация не «шагает на месте»); поворот — по направлению шага.
  const moved = store.get().pos;
  const dx = moved[0]! - lastPlayerX;
  const dz = moved[1]! - lastPlayerZ;
  lastPlayerX = moved[0]!;
  lastPlayerZ = moved[1]!;
  const distance = Math.hypot(dx, dz);
  if (distance > 1e-3 && distance < 1) {
    hero.setMotion(input.held("run") ? "run" : "walk");
    hero.face(dx, dz);
  } else {
    hero.setMotion("idle");
  }
  hero.tick(dt);

  // Подпись в фокусе: ровно то, что сработает по confirm — НПС в радиусе
  // разговора (имя из контента), контейнер либо интеракт с label. Иначе скрыть.
  const now = store.get();
  const npcId = npcPresenter.nearest(now.pos[0]!, now.pos[1]!, TALK_RADIUS);
  const npcNode = npcId ? npcDialogId(content, npcId, now.worldPhase) : undefined;
  const container = findContainerAt(content, now, now.pos[0]!, now.pos[1]!);
  if (npcId && npcNode) {
    interactHint.show(`говорить: ${content.getNpc(npcId).name}`);
  } else if (container) {
    // Контейнер в фокусе: подпись — ровно то, что даст confirm («осмотреть»
    // либо требование замка; запертый confirm молчит).
    interactHint.show(containerHint(container, now, content));
  } else {
    const label = manager.interactAt(now.pos[0]!, now.pos[1]!)?.label;
    if (label) interactHint.show(label);
    else interactHint.hide();
  }

  if (input.pressed("confirm") && npcId && npcNode) {
    interactHint.hide();
    dialog.open(npcNode);
    return;
  }
  if (input.pressed("confirm") && container && canOpenContainer(container, now)) {
    // Открытие: ролл лута внутри store.update; тост показывает результат.
    interactHint.hide();
    store.update((draft) => {
      const gained = openContainer(content, container, draft);
      lootToast.show(
        gained.length === 0
          ? `${container.name}: пусто`
          : `${container.name}: ${gained
              .map((g) => `${content.getItem(g.item).name}${g.qty > 1 ? ` ×${g.qty}` : ""}`)
              .join(", ")}`,
      );
    });
    return;
  }
  if (input.pressed("menu")) menu.toggle();
});

title.open();
