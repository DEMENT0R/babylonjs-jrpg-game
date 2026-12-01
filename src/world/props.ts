// 3D-пропсы локаций: декларативные точки поверх AABB-мебели.
// Модели загружает app/props.ts; примитивы-заглушки скрываются по именам.
import type { WorldPhase } from "../types";
import { HALF, type DoorSide } from "./layout";

export type PropAssetId =
  | "bed_single"
  | "bed_bunk"
  | "table_round"
  | "chair"
  | "shelf"
  | "fridge"
  | "kitchen_drawer"
  | "kitchen_sink"
  | "trashcan"
  | "desk"
  | "tree"
  | "tent"
  | "crate"
  | "boxes"
  | "bench"
  | "market_stand"
  | "sack"
  | "wall_trim"
  | "wall_brick"
  | "door_frame_trim"
  | "door_leaf";

export interface PropPlacement {
  asset: PropAssetId;
  x: number;
  z: number;
  /** Поворот вокруг Y, радианы. */
  rot?: number;
  scale?: number;
  y?: number;
  /** Примитивы, которые прячутся после загрузки модели (заглушки на время загрузки/ошибки). */
  hide?: readonly string[];
  /** sRGB-перекраска клонированных материалов по имени. */
  tint?: Readonly<Record<string, string>>;
}

const PI = Math.PI;

/** Пропсы по локации и фазе мира. */
export function propsFor(location: string, phase: WorldPhase): readonly PropPlacement[] {
  switch (location) {
    case "apartment":
      return apartmentProps(phase);
    case "campus":
      return campusProps(phase);
    case "hospital":
      return hospitalProps(phase);
    case "metro-station":
      return metroProps(phase);
    case "pharmacy":
      return pharmacyProps(phase);
    case "square":
      return squareProps(phase);
    case "workshop":
      return workshopProps(phase);
    default:
      return [];
  }
}

/** Стены: 10 панелей 2×3 м на сторону + дверная модель у выхода.
 *  Примитивные стены остаются под панелями (fallback и коллизии). */
function perimeterWalls(
  style: "trim" | "brick",
  doors: Partial<Record<DoorSide, string>>,
  doorTint?: string,
): PropPlacement[] {
  const asset: PropAssetId = style === "brick" ? "wall_brick" : "wall_trim";
  const sides: readonly { side: DoorSide; rot: number }[] = [
    { side: "north", rot: PI },
    { side: "south", rot: 0 },
    { side: "east", rot: -PI / 2 },
    { side: "west", rot: PI / 2 },
  ];
  const props: PropPlacement[] = [];
  for (const { side, rot } of sides) {
    // Южная стена срезана камерой: панели не ставим, дверь/раму — оставляем.
    if (side !== "south") {
      for (let i = 0; i < 10; i++) {
        const offset = -9 + i * 2;
        const x =
          side === "east" || side === "west" ? (side === "east" ? 1 : -1) * (HALF - 0.1) : offset;
        const z = side === "north" ? HALF - 0.1 : offset;
        props.push({ asset, x, z, rot });
      }
    }
    const hide = doors[side];
    if (hide) {
      // Рама и полотно стоят перед панелями стены, иначе панели перекрывают
      // дверь и она выглядит плоским чёрным пятном.
      const inset = HALF - 0.3;
      const x = side === "east" ? inset : side === "west" ? -inset : 0;
      const z = side === "north" ? inset : side === "south" ? -inset : 0;
      props.push({ asset: "door_frame_trim", x, z, rot, hide: [hide] });
      // Полотно уже отцентровано в GLB: смещать его вдоль стены нельзя,
      // иначе дверь уезжает вбок из проёма. Внутрь — минимально, чтобы
      // на косых стенах полотно не уезжало вбок параллаксом.
      const leafInset = HALF - 0.35;
      const leafX = side === "east" ? leafInset : side === "west" ? -leafInset : 0;
      const leafZ = side === "north" ? leafInset : side === "south" ? -leafInset : 0;
      props.push({
        asset: "door_leaf",
        x: leafX,
        z: leafZ,
        rot,
        hide: [hide],
        tint: doorTint ? { MI_Trim_MetalConcrete: doorTint } : undefined,
      });
    }
  }
  return props;
}

function apartmentProps(phase: WorldPhase): PropPlacement[] {
  const props: PropPlacement[] = [
    ...perimeterWalls("trim", { south: "apartment:door" }, "#6a4a32"),
    {
      asset: "bed_single",
      x: -7.5,
      z: -6.5,
      scale: 1.4,
      hide: ["apartment:bed", "apartment:bed: pillow"],
    },
    { asset: "table_round", x: 5, z: 4, scale: 1.2, hide: ["apartment:table"] },
    { asset: "chair", x: 3.6, z: 4, rot: -PI / 2 },
    { asset: "chair", x: 6.4, z: 4, rot: PI / 2 },
    { asset: "chair", x: 5, z: 2.6, rot: 0 },
    { asset: "chair", x: 5, z: 5.4, rot: PI },
    { asset: "shelf", x: -9.2, z: 3.1, rot: PI / 2, hide: ["apartment:shelf"] },
    { asset: "shelf", x: -9.2, z: 4.9, rot: PI / 2, hide: ["apartment:shelf"] },
  ];
  // Кухонный ряд вдоль южной стены: раковина в середине, шкафы по бокам.
  const xs = [4.43, 5.11, 5.79, 7.21, 7.89, 8.57];
  for (const x of xs) {
    props.push({ asset: "kitchen_drawer", x, z: -8.9, scale: 1.3, hide: ["apartment:counter"] });
  }
  props.push({ asset: "kitchen_sink", x: 6.5, z: -8.9, scale: 1.3, hide: ["apartment:counter"] });
  if (phase >= 1) {
    props.push({ asset: "trashcan", x: 3, z: -8.6, scale: 1.2, hide: ["apartment:trash"] });
    props.push({ asset: "boxes", x: -4.5, z: -9, scale: 1.1, hide: ["apartment:boxes"] });
  }
  if (phase >= 2) {
    props.push({ asset: "boxes", x: 2.2, z: 9.2, scale: 1.4, hide: ["apartment:supplies"] });
  }
  return props;
}

function campusProps(phase: WorldPhase): PropPlacement[] {
  const props: PropPlacement[] = [
    ...perimeterWalls(
      "trim",
      {
        north: "campus:door:apartment",
        west: "campus:door:hospital",
        east: "campus:door:square",
      },
      "#6a4a32",
    ),
    { asset: "bench", x: -5, z: -8.5, scale: 3, rot: 0, hide: ["campus:bench:1"] },
    { asset: "bench", x: 5, z: -8.5, scale: 3, rot: 0, hide: ["campus:bench:2"] },
    { asset: "table_round", x: 0, z: -3, scale: 1.6, hide: ["campus:table"] },
    { asset: "chair", x: 0, z: -5, rot: 0 },
    { asset: "chair", x: -2.3, z: -3, rot: -PI / 2 },
    { asset: "chair", x: 2.3, z: -3, rot: PI / 2 },
  ];
  if (phase >= 1) {
    props.push({ asset: "trashcan", x: 3.5, z: 8.6, scale: 1.2, hide: ["campus:trash"] });
  }
  if (phase >= 2) {
    props.push({ asset: "tent", x: 4, z: 5.5, scale: 1.3, hide: ["campus:tent:1"] });
    props.push({ asset: "tent", x: -4, z: 5.5, scale: 1.3, hide: ["campus:tent:2"] });
    props.push({ asset: "sack", x: 0, z: -8.9, scale: 0.9, hide: ["campus:sandbags"] });
  }
  return props;
}

function hospitalProps(phase: WorldPhase): PropPlacement[] {
  const props: PropPlacement[] = [
    ...perimeterWalls("trim", { east: "hospital:door:campus" }, "#d8e0e0"),
    { asset: "bed_single", x: -7.5, z: 2, scale: 1.4, hide: ["hospital:bed:1"] },
    { asset: "bed_single", x: -7.5, z: -3, scale: 1.4, hide: ["hospital:bed:2"] },
    { asset: "desk", x: -4.65, z: 6, scale: 1.3, rot: PI, hide: ["hospital:reception"] },
    { asset: "desk", x: -3.35, z: 6, scale: 1.3, rot: PI, hide: ["hospital:reception"] },
    { asset: "shelf", x: -1, z: -8.8, scale: 0.7, rot: 0, hide: ["hospital:equipment"] },
    { asset: "shelf", x: 1, z: -8.8, scale: 0.7, rot: 0, hide: ["hospital:equipment"] },
  ];
  if (phase >= 1) {
    props.push({ asset: "chair", x: 3, z: 7.5, rot: PI, hide: ["hospital:queue:chairs"] });
    props.push({ asset: "chair", x: 4, z: 7.5, rot: PI, hide: ["hospital:queue:chairs"] });
    props.push({ asset: "chair", x: 5, z: 7.5, rot: PI, hide: ["hospital:queue:chairs"] });
  }
  if (phase >= 2) {
    props.push({
      asset: "bed_single",
      x: 3,
      z: -1,
      scale: 1.2,
      rot: PI / 2,
      hide: ["hospital:stretchers"],
    });
  }
  return props;
}

function metroProps(phase: WorldPhase): PropPlacement[] {
  const props: PropPlacement[] = [
    ...perimeterWalls("trim", { north: "metro:door:square" }, "#d8e0e0"),
  ];
  if (phase >= 2) {
    props.push({ asset: "bed_bunk", x: 8.2, z: 4, scale: 1.2, hide: ["metro:bunk:1"] });
    props.push({ asset: "bed_bunk", x: 8.2, z: -1, scale: 1.2, hide: ["metro:bunk:2"] });
    props.push({ asset: "sack", x: -2.4, z: 8.9, scale: 1.1, hide: ["metro:sandbags"] });
  }
  return props;
}

function pharmacyProps(phase: WorldPhase): PropPlacement[] {
  const props: PropPlacement[] = [
    ...perimeterWalls("trim", { south: "pharmacy:door:square" }, "#d8e0e0"),
    { asset: "desk", x: -2.25, z: 6, scale: 1.2, rot: PI, hide: ["pharmacy:counter"] },
    { asset: "desk", x: -0.75, z: 6, scale: 1.2, rot: PI, hide: ["pharmacy:counter"] },
    { asset: "desk", x: 0.75, z: 6, scale: 1.2, rot: PI, hide: ["pharmacy:counter"] },
    { asset: "desk", x: 2.25, z: 6, scale: 1.2, rot: PI, hide: ["pharmacy:counter"] },
    { asset: "fridge", x: 8.5, z: -8.5, scale: 1.4, hide: ["pharmacy:fridge"] },
  ];
  for (const x of [-6, 6]) {
    for (const z of [0, 2, 4]) {
      props.push({
        asset: "shelf",
        x,
        z,
        rot: x < 0 ? PI / 2 : -PI / 2,
        hide: ["pharmacy:shelf:1", "pharmacy:shelf:2", "pharmacy:stock:1", "pharmacy:stock:2"],
      });
    }
  }
  if (phase >= 2) {
    props.push({ asset: "trashcan", x: -8.8, z: -5.5, scale: 1.2, hide: ["pharmacy:trash"] });
  }
  return props;
}

function squareProps(phase: WorldPhase): PropPlacement[] {
  const props: PropPlacement[] = [
    ...perimeterWalls(
      "brick",
      {
        north: "square:door:pharmacy",
        south: "square:door:metro",
        east: "square:door:workshop",
        west: "square:door:campus",
      },
      "#6a4a32",
    ),
  ];
  const trees: readonly [number, number][] = [
    [-7.5, 7.5],
    [7.5, 7.5],
    [-7.5, -7.5],
    [7.5, -7.5],
  ];
  for (const [i, [x, z]] of trees.entries()) {
    props.push({
      asset: "tree",
      x,
      z,
      rot: i * (PI / 3),
      hide: [`square:tree:${i}`, `square:tree:crown:${i}`],
    });
  }
  props.push({ asset: "bench", x: -5, z: -5, scale: 3, rot: PI / 4, hide: ["square:bench:1"] });
  props.push({ asset: "bench", x: 5, z: -5, scale: 3, rot: -PI / 4, hide: ["square:bench:2"] });
  props.push({
    asset: "market_stand",
    x: 5.5,
    z: 8.6,
    scale: 1.8,
    rot: PI,
    hide: ["square:kiosk"],
  });
  if (phase >= 1) {
    props.push({ asset: "trashcan", x: -3, z: 7, scale: 1.2, hide: ["square:trash:1"] });
    props.push({ asset: "trashcan", x: 2.5, z: -7.5, scale: 1.2, hide: ["square:trash:2"] });
  }
  return props;
}

function workshopProps(phase: WorldPhase): PropPlacement[] {
  const props: PropPlacement[] = [
    ...perimeterWalls("brick", { west: "workshop:door:square" }, "#6a4a32"),
    { asset: "desk", x: 5.5, z: 0, scale: 1.8, rot: 0, hide: ["workshop:workbench"] },
    { asset: "shelf", x: 9.2, z: 4, rot: -PI / 2, hide: ["workshop:shelf"] },
    { asset: "shelf", x: 9.2, z: 6, rot: -PI / 2, hide: ["workshop:shelf"] },
    { asset: "crate", x: 8.5, z: -6.5, scale: 1.2, hide: ["workshop:crates"] },
    { asset: "crate", x: 9.5, z: -5.5, scale: 1.2, hide: ["workshop:crates"] },
    { asset: "crate", x: 8.6, z: -5.2, scale: 1.2, hide: ["workshop:crates"] },
  ];
  if (phase >= 1) {
    props.push({ asset: "boxes", x: -6.5, z: 8.2, scale: 1.2, hide: ["workshop:scrap"] });
  }
  return props;
}
