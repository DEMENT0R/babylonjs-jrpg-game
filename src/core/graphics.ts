// Применение настроек графики к Babylon: масштаб рендера и генератор теней.
// Свет (яркость/тон) остаётся в core/phasedAssets.ts — здесь только тени и буфер.
import type { Engine } from "@babylonjs/core/Engines/engine";
import type { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import {
  DEFAULT_GRAPHICS_SETTINGS,
  GRAPHICS_QUALITY_PRESETS,
  SHADOW_PRESETS,
  type GraphicsSettings,
  type ShadowQuality,
} from "./graphicsSettings";

export interface GraphicsController {
  /** Применить настройки к живой сцене; повторный вызов с теми же данными безопасен. */
  apply(settings: GraphicsSettings): void;
  dispose(): void;
}

/** Пол/потолок тень только принимают: как источники они перекрывают всю сцену. */
const NON_CASTER = /(?:^|:)(?:floor|ground|ceiling)(?:$|:)/;

const SHADOW_FILTERING: Readonly<Record<Exclude<ShadowQuality, "off">, number>> = {
  low: ShadowGenerator.QUALITY_LOW,
  medium: ShadowGenerator.QUALITY_MEDIUM,
  high: ShadowGenerator.QUALITY_HIGH,
};

export function createGraphics(
  scene: Scene,
  engine: Engine,
  sun: DirectionalLight,
): GraphicsController {
  const shadows = new ShadowGenerator(SHADOW_PRESETS.medium.mapSize, sun);
  shadows.usePercentageCloserFiltering = true;
  shadows.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
  // Узкий диапазон глубины от кастеров: иначе bias в долях 1000 единиц съедает тени.
  sun.autoCalcShadowZBounds = true;
  shadows.bias = 0.002;
  shadows.normalBias = 0.02;
  shadows.darkness = 0.4;

  let disposed = false;
  const register = (mesh: AbstractMesh): void => {
    mesh.receiveShadows = true;
    if (mesh.getTotalVertices() === 0 || NON_CASTER.test(mesh.name.toLowerCase())) return;
    shadows.addShadowCaster(mesh, false);
    mesh.onDisposeObservable.add(() => {
      if (!disposed) shadows.removeShadowCaster(mesh, false);
    });
  };

  for (const mesh of scene.meshes) register(mesh);
  const addedObserver = scene.onNewMeshAddedObservable.add(register);

  const apply = (settings: GraphicsSettings): void => {
    // Нативный буфер = canvas × devicePixelRatio; качество масштабирует его долю.
    const dpr = typeof window === "undefined" ? 1 : Math.max(1, window.devicePixelRatio || 1);
    const scale = GRAPHICS_QUALITY_PRESETS[settings.quality].renderScale;
    engine.setHardwareScalingLevel(1 / (dpr * scale));

    sun.shadowEnabled = settings.shadows !== "off";
    const mapSize = SHADOW_PRESETS[settings.shadows].mapSize;
    if (shadows.mapSize !== mapSize) shadows.mapSize = mapSize;
    if (settings.shadows !== "off") {
      shadows.filteringQuality = SHADOW_FILTERING[settings.shadows];
    }
  };

  apply(DEFAULT_GRAPHICS_SETTINGS);

  return {
    apply,
    dispose() {
      disposed = true;
      scene.onNewMeshAddedObservable.remove(addedObserver);
      shadows.dispose();
    },
  };
}
