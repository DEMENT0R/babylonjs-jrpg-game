// НПС в сцене: GLB-пресеты Quaternius Ultimate Modular по контенту
// (docs/NARRATIVE_BIBLE.md, «Ассеты»). Позиции — world/npcs.ts;
// видимость — npcsAt(location, worldPhase).
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { IContentProvider } from "../content";
import { npcSpot } from "../world/npcs";
import { createCharacterView, npcLook, type CharacterView } from "./characters";

const ROLE_COLORS: Record<string, string> = {
  boris: "#7f9fbf",
  luda: "#b58f6a",
  dima: "#6a9f7f",
  zina: "#b06a8f",
  sergey: "#7f7f8f",
};
const DEFAULT_COLOR = "#9a9a7a";

export interface NpcPresenter {
  /** Число моделей НПС локации/фазы — шагов прогресса загрузки. */
  count(location: string, phase: number): number;
  /** Пересобирает НПС под локацию/фазу; промис резолвится, когда модели всех
   *  НПС загружены (или упали). Повторный вызов с теми же аргументами возвращает
   *  тот же промис. onNpcReady — по одному вызову на модель. */
  sync(location: string, phase: number, onNpcReady?: () => void): Promise<void>;
  /** id ближайшего НПС в радиусе (для интеракции confirm). */
  nearest(x: number, z: number, radius: number): string | undefined;
  /** Корневой узел НПС по id (для позиционирования/подсветки). */
  meshOf(npcId: string): TransformNode | undefined;
  dispose(): void;
}

export function createNpcPresenter(scene: Scene, content: IContentProvider): NpcPresenter {
  const views = new Map<string, CharacterView>();
  let current = "";
  let currentLoad: Promise<void> = Promise.resolve();

  const disposeAll = () => {
    for (const view of views.values()) view.dispose();
    views.clear();
  };

  return {
    count: (location, phase) => content.npcsAt(location, phase).length,
    sync(location, phase, onNpcReady) {
      const key = `${location}@${phase}`;
      if (key === current) return currentLoad;
      current = key;
      disposeAll();
      const tasks = content.npcsAt(location, phase).map((npc, index) => {
        const spot = npcSpot(location, index);
        if (!spot) throw new Error(`НПС "${npc.id}": нет площадки в локации "${location}"`);
        const view = createCharacterView(scene, `npc:${npc.id}`, npcLook(npc.id), {
          radius: 0.32,
          height: 1.3,
          color: ROLE_COLORS[npc.id] ?? DEFAULT_COLOR,
        });
        view.root.position.set(spot.x, 0, spot.z);
        // Модель смотрит в +Z; разворот на π — лицом к камере.
        view.root.rotation.y = Math.PI;
        views.set(npc.id, view);
        return view.whenReady().then(onNpcReady, onNpcReady);
      });
      currentLoad = Promise.all(tasks).then(() => {});
      return currentLoad;
    },
    nearest(x, z, radius) {
      let best: { id: string; d2: number } | undefined;
      for (const [id, view] of views) {
        const d2 = (view.root.position.x - x) ** 2 + (view.root.position.z - z) ** 2;
        if (d2 <= radius ** 2 && (!best || d2 < best.d2)) best = { id, d2 };
      }
      return best?.id;
    },
    meshOf: (npcId) => views.get(npcId)?.root,
    dispose() {
      disposeAll();
      current = "";
      currentLoad = Promise.resolve();
    },
  };
}
