// Боевая сцена: враг — такой же персонаж в мире, как НПС, а камера садится
// на «боевой кадр» и после боя возвращается точно в исходное положение.
// Store и логику боя слайс не читает: только геометрия, вид и камера.
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { createCharacterView, type CharacterLook, type CharacterView } from "./characters";

/** Враг стоит в двух шагах перед героем по его текущему повороту. */
const ENEMY_DISTANCE = 2.2;
/** Кадр «3/4: враг — герой»: чуть ниже уровня глаз, ближе, со смещением вбок. */
const CAMERA_BETA = 1.15;
const CAMERA_RADIUS = 6.2;
const CAMERA_SIDE = 0.6;
const CAMERA_TARGET_Y = 1.05;
/** Скорость сходимости камеры (1/с): 6 — плавно, но без «залипания». */
const CAMERA_SMOOTHING = 6;
const SHAKE_SECONDS = 0.28;
const SHAKE_AMPLITUDE = 0.09;
const FALL_SECONDS = 0.65;

/** Вид врага по id: свои пресеты, не NPC_LOOKS (враги — не НПС). */
const ENEMY_LOOKS: Readonly<Record<string, CharacterLook>> = {
  bully: { preset: "man_casual_hoodie", tint: { Purple: "#5c3f3f" } },
  klesh: { preset: "man_worker", tint: { Worker_Vest: "#4e5a44" } },
  looter: { preset: "man_casual_2", tint: { Red_Dark: "#6b4a35" } },
};
const FALLBACK_LOOK: CharacterLook = { preset: "man_casual_2" };
const PLACEHOLDER_COLOR: Readonly<Record<string, string>> = {
  bully: "#7a4a4a",
  klesh: "#6a7350",
  looter: "#7a6244",
};

interface CameraPose {
  alpha: number;
  beta: number;
  radius: number;
  target: Vector3;
}

interface Shake {
  node: TransformNode;
  elapsed: number;
  appliedX: number;
  appliedZ: number;
}

export interface BattleStage {
  /**
   * Выставить врага перед героем и увести камеру на боевой кадр.
   * Повторный start() безопасен: предыдущий враг убирается, камера переснимается.
   */
  start(enemyId: string, enemyName: string, heroPos: Vector3, heroYaw: number): void;
  /** Кадр боя: сходимость камеры, анимации, шейк и падение врага. */
  tick(dt: number): void;
  /** Убрать врага и вернуть камеру в исходное положение. Повторный вызов безопасен. */
  end(): void;
  /** Реакция на попадание: короткий шейк меша героя или врага. */
  hit(target: "enemy" | "hero"): void;
  /** Победа: враг оседает/заваливается (отдельного клипа смерти нет). */
  victory(): void;
}

const ENEMY_PLACEHOLDER = { radius: 0.35, height: 1.4 } as const;

function snapshotCamera(camera: ArcRotateCamera): CameraPose {
  return {
    alpha: camera.alpha,
    beta: camera.beta,
    radius: camera.radius,
    target: camera.target.clone(),
  };
}

/** Кратчайший путь по углу: lerp через ±π не должен крутить камеру вокруг. */
function approachAngle(current: number, target: number, step: number): number {
  const delta = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + delta * step;
}

export function createBattleStage(scene: Scene, camera: ArcRotateCamera): BattleStage {
  let enemy: CharacterView | null = null;
  let savedPose: CameraPose | null = null;
  let desiredPose: CameraPose | null = null;
  let enemyBaseY = 0;
  let falling = false;
  let fallElapsed = 0;
  const shakes = new Map<"enemy" | "hero", Shake>();

  function clearShake(target: "enemy" | "hero"): void {
    const shake = shakes.get(target);
    if (!shake) return;
    // Снимаем только собственный сдвиг: внешняя позиция (SceneManager) не теряется.
    shake.node.position.x -= shake.appliedX;
    shake.node.position.z -= shake.appliedZ;
    shakes.delete(target);
  }

  function startShake(target: "enemy" | "hero"): void {
    const node =
      target === "enemy" ? enemy?.root : (scene.getTransformNodeByName("player") ?? null);
    if (!node) return;
    clearShake(target);
    shakes.set(target, { node, elapsed: 0, appliedX: 0, appliedZ: 0 });
  }

  function updateShakes(dt: number): void {
    for (const [target, shake] of shakes) {
      shake.elapsed += dt;
      if (shake.elapsed >= SHAKE_SECONDS) {
        clearShake(target);
        continue;
      }
      const decay = 1 - shake.elapsed / SHAKE_SECONDS;
      const phase = shake.elapsed * Math.PI * 14;
      const nextX = Math.sin(phase) * SHAKE_AMPLITUDE * decay;
      const nextZ = Math.cos(phase * 0.7) * SHAKE_AMPLITUDE * 0.4 * decay;
      shake.node.position.x += nextX - shake.appliedX;
      shake.node.position.z += nextZ - shake.appliedZ;
      shake.appliedX = nextX;
      shake.appliedZ = nextZ;
    }
  }

  function updateFall(dt: number): void {
    if (!falling || !enemy) return;
    fallElapsed = Math.min(FALL_SECONDS, fallElapsed + dt);
    const t = fallElapsed / FALL_SECONDS;
    const eased = t * t * (3 - 2 * t);
    enemy.root.rotation.x = -Math.PI * 0.45 * eased;
    enemy.root.position.y = enemyBaseY - 0.08 * eased;
  }

  function updateCamera(dt: number): void {
    if (!desiredPose) return;
    const step = 1 - Math.exp(-CAMERA_SMOOTHING * dt);
    camera.alpha = approachAngle(camera.alpha, desiredPose.alpha, step);
    camera.beta += (desiredPose.beta - camera.beta) * step;
    camera.radius += (desiredPose.radius - camera.radius) * step;
    // Прямая мутация target: сеттер ArcRotateCamera пересчитал бы alpha/radius.
    camera.target.x += (desiredPose.target.x - camera.target.x) * step;
    camera.target.y += (desiredPose.target.y - camera.target.y) * step;
    camera.target.z += (desiredPose.target.z - camera.target.z) * step;
  }

  function begin(): CameraPose {
    const saved = snapshotCamera(camera);
    savedPose = saved;
    return saved;
  }

  function restoreCamera(): void {
    if (!savedPose) return;
    camera.alpha = savedPose.alpha;
    camera.beta = savedPose.beta;
    camera.radius = savedPose.radius;
    camera.target.copyFrom(savedPose.target);
    savedPose = null;
    desiredPose = null;
  }

  function end(): void {
    for (const target of [...shakes.keys()]) clearShake(target);
    falling = false;
    fallElapsed = 0;
    enemy?.dispose();
    enemy = null;
    restoreCamera();
  }

  return {
    start(enemyId, enemyName, heroPos, heroYaw): void {
      end();
      begin();
      const yaw = Number.isFinite(heroYaw) ? heroYaw : 0;
      const forward = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const position = new Vector3(
        heroPos.x + forward.x * ENEMY_DISTANCE,
        heroPos.y,
        heroPos.z + forward.z * ENEMY_DISTANCE,
      );
      enemy = createCharacterView(scene, "enemy", ENEMY_LOOKS[enemyId] ?? FALLBACK_LOOK, {
        ...ENEMY_PLACEHOLDER,
        color: PLACEHOLDER_COLOR[enemyId] ?? "#6a6f80",
      });
      enemy.root.position.copyFrom(position);
      enemy.root.rotation.set(0, 0, 0);
      enemy.face(heroPos.x - position.x, heroPos.z - position.z);
      enemyBaseY = position.y;

      // Боевой кадр: середина между героем и врагом; камера за героем справа.
      const right = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
      const direction = forward.scale(-1).addInPlace(right.scale(CAMERA_SIDE)).normalize();
      const target = new Vector3(
        heroPos.x + forward.x * (ENEMY_DISTANCE / 2),
        CAMERA_TARGET_Y,
        heroPos.z + forward.z * (ENEMY_DISTANCE / 2),
      );
      desiredPose = {
        alpha: Math.atan2(direction.z, direction.x),
        beta: CAMERA_BETA,
        radius: CAMERA_RADIUS,
        target,
      };
      // Подпись задаёт UI, но имя полезно в отладке сцены: нода всегда "enemy".
      enemy.root.metadata = enemyName;
    },

    tick(dt): void {
      if (!enemy) return;
      enemy.tick(dt);
      updateShakes(dt);
      updateFall(dt);
      updateCamera(dt);
    },

    end,

    hit(target): void {
      startShake(target);
    },

    victory(): void {
      if (!enemy || falling) return;
      falling = true;
      fallElapsed = 0;
    },
  };
}
