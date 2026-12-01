// Полотно двери должно стоять по центру рамы: GLB-полотно уже отцентровано,
// поэтому вдоль стены оно совпадает с рамой, а внутрь комнаты — на 0.05 м.
import { describe, expect, it } from "vitest";
import { allLocations } from "../../src/world/index";
import { propsFor, type PropPlacement } from "../../src/world/props";

function doorProps(location: string): { frames: PropPlacement[]; leaves: PropPlacement[] } {
  const props = propsFor(location, 0);
  return {
    frames: props.filter((p) => p.asset === "door_frame_trim"),
    leaves: props.filter((p) => p.asset === "door_leaf"),
  };
}

describe("двери", () => {
  it("у каждой рамы ровно одно полотно по центру, без сдвига вдоль стены", () => {
    for (const loc of allLocations) {
      const { frames, leaves } = doorProps(loc.id);
      expect(leaves, `${loc.id}: число полотен`).toHaveLength(frames.length);
      for (const frame of frames) {
        const horizontal = Math.abs(frame.z) > Math.abs(frame.x);
        const centered = leaves.filter((leaf) =>
          horizontal
            ? leaf.x === frame.x && Math.abs(leaf.z - frame.z) < 0.2
            : leaf.z === frame.z && Math.abs(leaf.x - frame.x) < 0.2,
        );
        expect(
          centered,
          `${loc.id}: полотно не по центру рамы (${frame.x},${frame.z})`,
        ).toHaveLength(1);
        const leaf = centered[0]!;
        if (horizontal) {
          expect(Math.sign(frame.z) * (frame.z - leaf.z)).toBeCloseTo(0.05, 5);
        } else {
          expect(Math.sign(frame.x) * (frame.x - leaf.x)).toBeCloseTo(0.05, 5);
        }
      }
    }
  });
});

/** Направление спинки стула в мировых координатах: у GLB при rot=0 она на +Z. */
function backrest(chair: PropPlacement): { x: number; z: number } {
  const rot = chair.rot ?? 0;
  return { x: -Math.sin(rot), z: Math.cos(rot) };
}

describe("стулья", () => {
  it("у столов сидят лицом к столу, спинкой наружу", () => {
    const groups = [
      { location: "apartment", table: { x: 5, z: 4 } },
      { location: "campus", table: { x: 0, z: -3 } },
    ] as const;
    for (const { location, table } of groups) {
      const chairs = propsFor(location, 0).filter((p) => p.asset === "chair");
      expect(chairs.length, `${location}: стулья`).toBeGreaterThan(0);
      for (const chair of chairs) {
        const back = backrest(chair);
        const away = { x: chair.x - table.x, z: chair.z - table.z };
        expect(
          back.x * away.x + back.z * away.z,
          `${location}: стул (${chair.x}, ${chair.z}) смотрит от стола`,
        ).toBeGreaterThan(0);
      }
    }
  });

  it("очередь в больнице смотрит на стойку", () => {
    const queue = propsFor("hospital", 1).filter((p) => p.asset === "chair");
    expect(queue).toHaveLength(3);
    for (const chair of queue) expect(backrest(chair).z).toBeGreaterThan(0.9);
  });
});
