import { describe, expect, it } from "vitest";
import { DEFAULT_GRAPHICS_SETTINGS, parseGraphicsSettings } from "../../src/core/graphicsSettings";

describe("parseGraphicsSettings", () => {
  it("без сохранённого значения — умолчания", () => {
    expect(parseGraphicsSettings(null)).toEqual(DEFAULT_GRAPHICS_SETTINGS);
    expect(parseGraphicsSettings("")).toEqual(DEFAULT_GRAPHICS_SETTINGS);
  });

  it("битый JSON и не-объект — умолчания", () => {
    expect(parseGraphicsSettings("{")).toEqual(DEFAULT_GRAPHICS_SETTINGS);
    expect(parseGraphicsSettings("null")).toEqual(DEFAULT_GRAPHICS_SETTINGS);
    expect(parseGraphicsSettings("[]")).toEqual(DEFAULT_GRAPHICS_SETTINGS);
  });

  it("валидные значения читаются целиком", () => {
    expect(parseGraphicsSettings('{"quality":"low","shadows":"off","lighting":"dim"}')).toEqual({
      quality: "low",
      shadows: "off",
      lighting: "dim",
    });
  });

  it("неизвестные/неправильные поля заменяются по одному", () => {
    expect(parseGraphicsSettings('{"quality":"ultra","shadows":"high","lighting":42}')).toEqual({
      quality: DEFAULT_GRAPHICS_SETTINGS.quality,
      shadows: "high",
      lighting: DEFAULT_GRAPHICS_SETTINGS.lighting,
    });
  });
});
