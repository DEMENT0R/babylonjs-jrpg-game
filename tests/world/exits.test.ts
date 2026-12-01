// Контракт переходов: спавн у двери не должен попадать в чужой выход и мебель.
// Иначе после перехода игрок мгновенно возвращается (мелькание между локациями).
import { describe, expect, it } from "vitest";
import { HALF } from "../../src/world/layout";
import { allLocations, getLocation, solidsOf } from "../../src/world";

const PLAYER_RADIUS = 0.35; // радиус коллизии игрока (app/main.ts)

describe("точки спавна выходов", () => {
  it("каждый spawn внутри комнаты и вне триггеров всех выходов цели", () => {
    for (const from of allLocations) {
      for (const exit of from.exits) {
        const spawn = exit.spawn;
        const target = getLocation(exit.to);
        expect(Math.abs(spawn.x), `${from.id}->${exit.to}: x`).toBeLessThanOrEqual(HALF);
        expect(Math.abs(spawn.z), `${from.id}->${exit.to}: z`).toBeLessThanOrEqual(HALF);
        for (const other of target.exits) {
          const d = Math.hypot(spawn.x - other.at.x, spawn.z - other.at.z);
          expect(d, `${from.id}->${exit.to}: spawn в триггере ${other.to}`).toBeGreaterThan(
            other.at.r,
          );
        }
      }
    }
  });

  it("каждый spawn вне коллизий целевой локации", () => {
    for (const from of allLocations) {
      for (const exit of from.exits) {
        const spawn = exit.spawn;
        for (const solid of solidsOf(exit.to)) {
          const dx = Math.max(Math.abs(spawn.x - solid.x) - solid.w / 2, 0);
          const dz = Math.max(Math.abs(spawn.z - solid.z) - solid.d / 2, 0);
          const distance = Math.hypot(dx, dz);
          expect(
            distance,
            `${from.id}->${exit.to}: spawn задевает ${JSON.stringify(solid)}`,
          ).toBeGreaterThan(PLAYER_RADIUS);
        }
      }
    }
  });
});
