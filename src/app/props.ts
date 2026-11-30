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
import { propsFor, type PropAssetId } from "../world/props";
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
  /** Фоновая загрузка всех моделей (стартует при открытии игры). */
  preload(): void;
  /** Пересобирает пропсы под локацию/фазу; повторный вызов с теми же аргументами — no-op. */
  sync(location: string, phase: WorldPhase): void;
  dispose(): void;
}

export function createPropPresenter(scene: Scene): PropPresenter {
  const loads = new Map<PropAssetId, Promise<AssetContainer>>();
  const anchors: TransformNode[] = [];
  let current = "";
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

  const preload = () => {
    for (const asset of Object.keys(FILES) as PropAssetId[]) {
      void containerFor(asset).catch(() => {
        // Ошибку покажет sync при попытке поставить пропс; здесь только прогрев.
      });
    }
  };

  const sync = (location: string, phase: WorldPhase) => {
    const key = `${location}@${phase}`;
    if (key === current) return;
    current = key;
    const gen = ++generation;
    disposeAll();
    for (const placement of propsFor(location, phase)) {
      void containerFor(placement.asset)
        .then((container) => {
          if (disposed || gen !== generation) return;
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
        })
        .catch((error: unknown) => {
          console.error(`prop "${placement.asset}": не загрузился`, error);
        });
    }
  };

  return {
    preload,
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
