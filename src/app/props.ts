// Загрузка и расстановка GLB-пропсов локаций. Источник — public/models/props
// (Quaternius CC0, см. CREDITS.md). Примитивы локаций остаются заглушками:
// после загрузки модели они скрываются по именам из world/props.ts.
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import "@babylonjs/loaders/glTF";
import type { WorldPhase } from "../types";
import { propsFor, type PropAssetId, type PropPlacement } from "../world/props";
import { tintMaterials } from "./materialTint";

const FILES: Readonly<Record<PropAssetId, string>> = {
  bed_single: "bed_single.glb",
  bed_bunk: "bed_bunk.glb",
  table_round: "table_round.glb",
  chair: "chair.glb",
  shelf: "shelf.glb",
  fridge: "fridge.glb",
  kitchen_drawer: "kitchen_drawer.glb",
  kitchen_sink: "kitchen_sink.glb",
  trashcan: "trashcan.glb",
  desk: "desk.glb",
  tree: "tree.glb",
  tent: "tent.glb",
  crate: "crate.glb",
  boxes: "boxes.glb",
  bench: "bench.glb",
  market_stand: "market_stand.glb",
  sack: "sack.glb",
  wall_trim: "wall_trim.glb",
  wall_brick: "wall_brick.glb",
  door_frame_trim: "door_frame_trim.glb",
  door_leaf: "door_leaf.glb",
};

const BASE_URL = `${import.meta.env.BASE_URL}models/props/`;

export interface PropPresenter {
  /** Число уникальных GLB-моделей локации/фазы — шагов прогресса загрузки. */
  count(location: string, phase: WorldPhase): number;
  /** Пересобирает пропсы под локацию/фазу; промис резолвится, когда все модели
   *  загружены и расставлены (или упали). Повторный вызов с теми же аргументами
   *  возвращает тот же промис. onAssetReady — по одному вызову на модель. */
  sync(location: string, phase: WorldPhase, onAssetReady?: () => void): Promise<void>;
  dispose(): void;
}

export function createPropPresenter(scene: Scene): PropPresenter {
  const loads = new Map<PropAssetId, Promise<AssetContainer>>();
  const anchors: TransformNode[] = [];
  let current = "";
  let currentLoad: Promise<void> = Promise.resolve();
  let generation = 0;
  let disposed = false;

  const containerFor = (asset: PropAssetId): Promise<AssetContainer> => {
    let pending = loads.get(asset);
    if (!pending) {
      pending = LoadAssetContainerAsync(`${BASE_URL}${FILES[asset]}`, scene).catch((error) => {
        loads.delete(asset);
        throw error;
      });
      loads.set(asset, pending);
    }
    return pending;
  };

  const disposeAll = () => {
    for (const anchor of anchors) anchor.dispose();
    anchors.length = 0;
  };

  const count = (location: string, phase: WorldPhase): number =>
    new Set(propsFor(location, phase).map((placement) => placement.asset)).size;

  const sync = (location: string, phase: WorldPhase, onAssetReady?: () => void): Promise<void> => {
    const key = `${location}@${phase}`;
    if (key === current) return currentLoad;
    current = key;
    const gen = ++generation;
    disposeAll();

    // Одна GLB-модель — один шаг прогресса: панели стен/дверей делят контейнер.
    const byAsset = new Map<PropAssetId, PropPlacement[]>();
    for (const placement of propsFor(location, phase)) {
      const list = byAsset.get(placement.asset);
      if (list) list.push(placement);
      else byAsset.set(placement.asset, [placement]);
    }

    const tasks = [...byAsset].map(([asset, placements]) =>
      containerFor(asset)
        .then((container) => {
          if (disposed || gen !== generation) return;
          for (const placement of placements) {
            const entries = container.instantiateModelsToScene(undefined, !!placement.tint);
            const anchor = new TransformNode(`prop:${placement.asset}`, scene);
            for (const node of entries.rootNodes) node.parent = anchor;
            if (placement.tint) {
              const meshes: AbstractMesh[] = [];
              for (const node of entries.rootNodes) {
                if (node instanceof AbstractMesh) meshes.push(node);
                meshes.push(...node.getChildMeshes());
              }
              tintMaterials(meshes, placement.tint, { emissive: "black" });
            }
            anchor.position.set(placement.x, placement.y ?? 0, placement.z);
            anchor.rotation.y = placement.rot ?? 0;
            if (placement.scale && placement.scale !== 1) anchor.scaling.setAll(placement.scale);
            anchors.push(anchor);
            for (const name of placement.hide ?? []) scene.getMeshByName(name)?.setEnabled(false);
          }
          onAssetReady?.();
        })
        .catch((error: unknown) => {
          if (disposed || gen !== generation) return;
          console.error(`prop "${asset}": не загрузился`, error);
          onAssetReady?.();
        }),
    );

    currentLoad = Promise.all(tasks).then(() => {});
    return currentLoad;
  };

  return {
    count,
    sync,
    dispose() {
      disposed = true;
      generation += 1;
      disposeAll();
      for (const pending of loads.values()) {
        void pending.then((container) => container.dispose()).catch(() => {});
      }
      loads.clear();
    },
  };
}
