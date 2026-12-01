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
