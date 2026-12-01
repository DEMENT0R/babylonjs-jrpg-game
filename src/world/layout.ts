// Общая геометрия локаций: единая сетка 20×20 м (координаты -10..10),
// стены по периметру, двери/спавны по сторонам света.
// Один источник правды для коллизий: perimeterSolids() используют и build(),
// и solidsOf() каждой локации. SolidBox — центр (x,z) + полные размеры.

import type { Material } from "@babylonjs/core/Materials/material";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import type { BuildCtx, SolidBox } from "../types";

export const HALF = 10; // внутренние границы комнаты: -HALF..HALF
export const WALL_T = 0.5; // толщина стен
export const WALL_H = 3; // высота стен
export const CLEARANCE = 0.5; // минимальный запас спавна/триггера от стен (м)

/** Насколько далеко от стены появляется вошедший: заведомо вне триггера выхода. */
export const ENTRY_INSET = 2.4;

export type DoorSide = "north" | "south" | "east" | "west";

/** Точки дверей у середины стен (1 м внутрь): меши/таблички, не триггеры. */
export const DOOR: Record<DoorSide, { x: number; z: number }> = {
  north: { x: 0, z: HALF - 1 },
  south: { x: 0, z: -HALF + 1 },
  east: { x: HALF - 1, z: 0 },
  west: { x: -HALF + 1, z: 0 },
};

/** Точка появления в комнате, вошедшей через дверь со стороны side (лицом внутрь).
 *  Отступ 2.4 м: дальше любого триггера выхода, иначе игрок мгновенно возвращается. */
export const ENTRY: Record<DoorSide, { x: number; z: number; yaw: number }> = {
  north: { x: 0, z: HALF - ENTRY_INSET, yaw: Math.PI },
  south: { x: 0, z: -HALF + ENTRY_INSET, yaw: 0 },
  east: { x: HALF - ENTRY_INSET, z: 0, yaw: -Math.PI / 2 },
  west: { x: -HALF + ENTRY_INSET, z: 0, yaw: Math.PI / 2 },
};

/** Триггер выхода — почти вплотную к двери: пройти рядом нельзя, нужно подойти.
 *  Центр в 0.6 м от стены, радиус 0.5; игрок с радиусом 0.35 у стены внутри. */
const DOOR_TRIGGER_INSET = 0.6;
export function doorTrigger(side: DoorSide, r = 0.5): { x: number; z: number; r: number } {
  const x =
    side === "east" ? HALF - DOOR_TRIGGER_INSET : side === "west" ? -HALF + DOOR_TRIGGER_INSET : 0;
  const z =
    side === "north"
      ? HALF - DOOR_TRIGGER_INSET
      : side === "south"
        ? -HALF + DOOR_TRIGGER_INSET
        : 0;
  return { x, z, r };
}

export function entry(side: DoorSide): { x: number; z: number; yaw: number } {
  return { ...ENTRY[side] };
}

/** Периметр: 4 AABB-стены, внутренняя грань ровно на ±HALF. */
export function perimeterSolids(): SolidBox[] {
  const span = 2 * HALF + WALL_T;
  return [
    { x: 0, z: HALF + WALL_T / 2, w: span, d: WALL_T },
    { x: 0, z: -HALF - WALL_T / 2, w: span, d: WALL_T },
    { x: -HALF - WALL_T / 2, z: 0, w: WALL_T, d: 2 * HALF },
    { x: HALF + WALL_T / 2, z: 0, w: WALL_T, d: 2 * HALF },
  ];
}

/** Регистрация коллизий локации в BuildCtx: build() обязан позвать для своих SOLIDS
 *  (меши-хелперы выше коллизии не регистрируют — единственный источник: SOLIDS). */
export function registerSolids(ctx: BuildCtx, solids: readonly SolidBox[]): void {
  for (const s of solids) ctx.solids.add({ ...s });
}

// ─── Меши-примитивы (только build-сторона; тесты геометрию не трогают) ─────────

function mat(ctx: BuildCtx, key: string): Material {
  return ctx.assets.material(key, ctx.worldPhase);
}

export function floorMesh(ctx: BuildCtx, name: string): Mesh {
  const m = CreateGround(name, { width: 2 * HALF, height: 2 * HALF }, ctx.scene);
  m.material = mat(ctx, "floor");
  return m;
}

/** Визуальные стены — ровно над боксами perimeterSolids().
 *  Южная стена ближняя к камере: вместо неё низкий парапет (с проёмом под
 *  дверь), иначе она закрывает низ комнаты и южный выход. Коллизия полная. */
export function wallMeshes(ctx: BuildCtx, prefix: string, southDoor = false): void {
  const material = mat(ctx, "wall");
  const southZ = -HALF - WALL_T / 2;
  const lowH = 0.55;
  for (const [index, s] of perimeterSolids().entries()) {
    if (index === 1) continue;
    const m = CreateBox(`${prefix}:wall`, { width: s.w, depth: s.d, height: WALL_H }, ctx.scene);
    m.position.set(s.x, WALL_H / 2, s.z);
    m.material = material;
  }
  const lowParts = southDoor ? [-5.5, 5.5] : [0];
  const lowW = southDoor ? 9 : 2 * HALF;
  for (const x of lowParts) {
    const m = CreateBox(
      `${prefix}:wall:low`,
      { width: lowW, depth: WALL_T, height: lowH },
      ctx.scene,
    );
    m.position.set(x, lowH / 2, southZ);
    m.material = material;
  }
}

export function boxMesh(
  ctx: BuildCtx,
  name: string,
  key: string,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
): Mesh {
  const m = CreateBox(name, { width: w, height: h, depth: d }, ctx.scene);
  m.position.set(x, y, z);
  m.material = mat(ctx, key);
  return m;
}

export function cylinderMesh(
  ctx: BuildCtx,
  name: string,
  key: string,
  x: number,
  y: number,
  z: number,
  diameter: number,
  height: number,
): Mesh {
  const m = CreateCylinder(name, { diameter, height }, ctx.scene);
  m.position.set(x, y, z);
  m.material = mat(ctx, key);
  return m;
}

/** Дверь-наём: цветная панель в стене у точки выхода (не коллизия). */
export function doorMesh(ctx: BuildCtx, name: string, side: DoorSide): Mesh {
  const at = DOOR[side];
  const horiz = side === "north" || side === "south";
  const m = CreateBox(
    name,
    { width: horiz ? 2 : WALL_T, height: 2.2, depth: horiz ? WALL_T : 2 },
    ctx.scene,
  );
  m.position.set(at.x, 1.1, at.z + (side === "north" ? 0.9 : side === "south" ? -0.9 : 0));
  if (!horiz) m.position.x += side === "east" ? 0.9 : -0.9;
  m.material = mat(ctx, "door");
  return m;
}

/** Табличка (цилиндр-столбик + панель) рядом с дверью. */
export function signMesh(ctx: BuildCtx, name: string, x: number, z: number): Mesh {
  const post = cylinderMesh(ctx, `${name}:post`, "metal", x, 0.6, z, 0.12, 1.2);
  const board = boxMesh(ctx, `${name}:board`, "plastic", x, 1.45, z, 0.9, 0.5, 0.08);
  board.parent = post;
  return post;
}
