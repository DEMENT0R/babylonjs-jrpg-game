// Чистые настройки графики: типы, пресеты и разбор сохранённого JSON.
// Без Babylon/DOM, чтобы их можно было тестировать как обычные данные.
// Применение к движку — core/graphics.ts, хранение — ui/settings.ts.

export type GraphicsQuality = "low" | "medium" | "high";
export type ShadowQuality = "off" | "low" | "medium" | "high";
export type LightingMode = "auto" | "bright" | "dim";

export interface GraphicsSettings {
  /** Масштаб внутреннего буфера рендера (не размер canvas). */
  quality: GraphicsQuality;
  shadows: ShadowQuality;
  lighting: LightingMode;
}

export const GRAPHICS_QUALITIES: readonly GraphicsQuality[] = ["low", "medium", "high"];
export const SHADOW_QUALITIES: readonly ShadowQuality[] = ["off", "low", "medium", "high"];
export const LIGHTING_MODES: readonly LightingMode[] = ["auto", "bright", "dim"];

export interface GraphicsQualityPreset {
  label: string;
  /** Доля от нативного разрешения (devicePixelRatio). */
  renderScale: number;
}

export const GRAPHICS_QUALITY_PRESETS: Readonly<Record<GraphicsQuality, GraphicsQualityPreset>> = {
  low: { label: "Низкое", renderScale: 0.6 },
  medium: { label: "Среднее", renderScale: 0.8 },
  high: { label: "Высокое", renderScale: 1 },
};

export interface ShadowPreset {
  label: string;
  /** Размер карты теней, px; для «выключено» не используется. */
  mapSize: number;
}

export const SHADOW_PRESETS: Readonly<Record<ShadowQuality, ShadowPreset>> = {
  off: { label: "Выключены", mapSize: 512 },
  low: { label: "Низкие", mapSize: 512 },
  medium: { label: "Средние", mapSize: 1024 },
  high: { label: "Высокие", mapSize: 2048 },
};

export interface LightingPreset {
  label: string;
  /** Множители к яркости слота времени (SLOT_LOOK в core/phasedAssets.ts). */
  ambient: number;
  sun: number;
}

export const LIGHTING_PRESETS: Readonly<Record<LightingMode, LightingPreset>> = {
  auto: { label: "Авто (по времени)", ambient: 1, sun: 1 },
  bright: { label: "Ярче", ambient: 1.25, sun: 1.1 },
  dim: { label: "Тусклее", ambient: 0.65, sun: 0.75 },
};

/** Значения по умолчанию: нативное разрешение и тени среднего качества. */
export const DEFAULT_GRAPHICS_SETTINGS: Readonly<GraphicsSettings> = {
  quality: "high",
  shadows: "medium",
  lighting: "auto",
};

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

/** Разбор сохранённого JSON; отсутствующие/битые поля заменяются значениями по умолчанию. */
export function parseGraphicsSettings(raw: string | null): GraphicsSettings {
  const fallback: GraphicsSettings = { ...DEFAULT_GRAPHICS_SETTINGS };
  if (raw === null || raw === "") return fallback;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return fallback;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return fallback;
  const record = data as Record<string, unknown>;
  return {
    quality: isOneOf(GRAPHICS_QUALITIES, record.quality) ? record.quality : fallback.quality,
    shadows: isOneOf(SHADOW_QUALITIES, record.shadows) ? record.shadows : fallback.shadows,
    lighting: isOneOf(LIGHTING_MODES, record.lighting) ? record.lighting : fallback.lighting,
  };
}
