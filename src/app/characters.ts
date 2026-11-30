// Персонажи: GLB-пресеты Quaternius Ultimate Modular (CC0) из public/models/chars.
// Все пресеты разделяют один 62-костный humanoid-скелет и 24 клипа (Idle/Walk/Run/...),
// поэтому вид персонажа — это пресет + опциональная перекраска материалов.
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateCapsule } from "@babylonjs/core/Meshes/Builders/capsuleBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import "@babylonjs/loaders/glTF";
import type { BackgroundId } from "../types";

export type PresetId =
  | "man_suit"
  | "man_casual_hoodie"
  | "man_worker"
  | "man_casual_2"
  | "man_swat"
  | "woman_formal"
  | "woman_worker";

export type Motion = "idle" | "walk" | "run";

export interface CharacterLook {
  preset: PresetId;
  /** sRGB-перекраска PBR-материалов по имени (материалы клонируются на инстанс). */
  tint?: Readonly<Record<string, string>>;
}

interface Preset {
  file: string;
}

const PRESETS: Readonly<Record<PresetId, Preset>> = {
  man_suit: { file: "man_suit.glb" },
  man_casual_hoodie: { file: "man_casual_hoodie.glb" },
  man_worker: { file: "man_worker.glb" },
  man_casual_2: { file: "man_casual_2.glb" },
  man_swat: { file: "man_swat.glb" },
  woman_formal: { file: "woman_formal.glb" },
  woman_worker: { file: "woman_worker.glb" },
};

const HERO_LOOKS: Readonly<Record<BackgroundId, CharacterLook>> = {
  intern: { preset: "man_casual_2" },
  student: { preset: "man_casual_hoodie" },
  engineer: { preset: "man_worker" },
};

const NPC_LOOKS: Readonly<Record<string, CharacterLook>> = {
  boris: { preset: "man_suit", tint: { Suit: "#e8e4da", Tie: "#4a7fb5" } },
  luda: { preset: "woman_formal", tint: { Brown: "#b8b0a8" } },
  dima: { preset: "man_casual_2" },
  zina: { preset: "woman_worker" },
  sergey: { preset: "man_swat" },
  taras: { preset: "man_worker", tint: { Worker_Vest: "#5f7a5f" } },
};

const FALLBACK_LOOK: CharacterLook = { preset: "man_casual_hoodie" };
const MOTION_CLIPS: readonly Motion[] = ["idle", "walk", "run"];
const CLIP_NAME: Readonly<Record<Motion, string>> = {
  idle: "Idle",
  walk: "Walk",
  run: "Run",
};
const FADE_SECONDS = 0.15;
/** Модели Quaternius смотрят в +Z; yaw 0 = вперёд по сцене. */
const MODEL_FORWARD_YAW = 0;
const BASE_URL = `${import.meta.env.BASE_URL}models/chars/`;

export function heroLook(background: BackgroundId): CharacterLook {
  return HERO_LOOKS[background] ?? FALLBACK_LOOK;
}

export function npcLook(npcId: string): CharacterLook {
  return NPC_LOOKS[npcId] ?? FALLBACK_LOOK;
}

export interface CharacterView {
  /** Якорь: позицию/поворот ведёт SceneManager/игровой цикл, модель — внутри. */
  readonly root: TransformNode;
  setLook(look: CharacterLook): void;
  setMotion(motion: Motion): void;
  /** Повернуть модель по направлению (dx, dz) в мировых координатах. */
  face(dx: number, dz: number): void;
  /** Кроссфейд весов анимаций; вызывается каждый кадр. */
  tick(dt: number): void;
  dispose(): void;
}

export interface PlaceholderOptions {
  radius: number;
  height: number;
  color: string;
}

function applyTint(container: AssetContainer, tint: Readonly<Record<string, string>>): void {
  const done = new Set<unknown>();
  for (const mesh of container.meshes) {
    const material = mesh.material;
    if (!material || done.has(material)) continue;
    done.add(material);
    const hex = tint[material.name];
    if (!hex) continue;
    const color = Color3.FromHexString(hex).toLinearSpace();
    if (material instanceof PBRMaterial) material.albedoColor = color;
    else if (material instanceof StandardMaterial) material.diffuseColor = color;
  }
}

function hideProps(container: AssetContainer): void {
  // Suit/Swat несут пистолет в руке; НПС в мирных локациях без него.
  for (const mesh of container.meshes) {
    if (mesh.name === "Pistol" || mesh.parent?.name === "Pistol") mesh.setEnabled(false);
  }
}

function createPlaceholder(
  scene: Scene,
  parent: TransformNode,
  name: string,
  opts: PlaceholderOptions,
): Mesh {
  const mesh = CreateCapsule(
    `${name}:placeholder`,
    { radius: opts.radius, height: opts.height },
    scene,
  );
  mesh.parent = parent;
  mesh.position.y = opts.height / 2;
  const material = new StandardMaterial(`${name}:placeholderMat`, scene);
  material.diffuseColor = Color3.FromHexString(opts.color);
  material.specularColor = new Color3(0.05, 0.05, 0.05);
  mesh.material = material;
  return mesh;
}

export function createCharacterView(
  scene: Scene,
  name: string,
  look: CharacterLook,
  placeholder: PlaceholderOptions,
): CharacterView {
  const root = new TransformNode(name, scene);
  const placeholderMesh = createPlaceholder(scene, root, name, placeholder);
  let container: AssetContainer | null = null;
  let groups = new Map<Motion, AnimationGroup>();
  let motion: Motion = "idle";
  let loadToken = 0;
  let disposed = false;
  let currentKey = "";

  const disposeModel = () => {
    for (const group of groups.values()) group.stop();
    groups = new Map();
    container?.dispose();
    container = null;
  };

  const startClips = () => {
    if (!container) return;
    const byName = new Map(container.animationGroups.map((group) => [group.name, group]));
    for (const kind of MOTION_CLIPS) {
      const group = byName.get(CLIP_NAME[kind]);
      if (!group) continue;
      group.start(true, 1);
      group.weight = kind === motion ? 1 : 0;
      groups.set(kind, group);
    }
  };

  const setLook = (next: CharacterLook) => {
    const key = `${next.preset}|${JSON.stringify(next.tint ?? {})}`;
    if (key === currentKey) return;
    currentKey = key;
    const token = ++loadToken;
    disposeModel();
    placeholderMesh.setEnabled(true);
    const preset = PRESETS[next.preset];
    void LoadAssetContainerAsync(`${BASE_URL}${preset.file}`, scene)
      .then((loaded) => {
        if (disposed || token !== loadToken) {
          loaded.dispose();
          return;
        }
        loaded.addAllToScene();
        for (const node of loaded.rootNodes) node.parent = root;
        hideProps(loaded);
        if (next.tint) applyTint(loaded, next.tint);
        container = loaded;
        startClips();
        placeholderMesh.setEnabled(false);
      })
      .catch((error: unknown) => {
        if (token !== loadToken) return;
        currentKey = "";
        // Плейсхолдер остаётся: НПС/герой видим и игра не падает.
        console.error(`character "${name}": не загрузился ${preset.file}`, error);
      });
  };

  setLook(look);

  return {
    root,
    setLook,
    setMotion(next) {
      if (motion === next) return;
      motion = next;
    },
    face(dx, dz) {
      root.rotation.y = Math.atan2(dx, dz) + MODEL_FORWARD_YAW;
    },
    tick(dt) {
      if (groups.size === 0) return;
      const step = Math.min(1, dt / FADE_SECONDS);
      for (const [kind, group] of groups) {
        const target = kind === motion ? 1 : 0;
        const next = group.weight + (target - group.weight) * step;
        group.weight = Math.abs(next - target) < 0.005 ? target : Math.max(0, Math.min(1, next));
      }
    },
    dispose() {
      disposed = true;
      loadToken += 1;
      disposeModel();
      placeholderMesh.dispose();
      root.dispose();
    },
  };
}
