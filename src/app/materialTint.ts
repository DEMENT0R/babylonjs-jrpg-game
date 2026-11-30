// Перекраска клонированных PBR/Standard материалов по имени — общая для
// персонажей и пропсов. Цвета задаются в sRGB (hex) и переводятся в linear.
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";

export interface TintOptions {
  /** Гасить ли emissive-канал (для стен/дверей с запечённым свечением). */
  emissive?: "keep" | "black";
}

export function tintMaterials(
  meshes: Iterable<AbstractMesh>,
  tint: Readonly<Record<string, string>>,
  options: TintOptions = {},
): void {
  const done = new Set<unknown>();
  for (const mesh of meshes) {
    const material = mesh.material;
    if (!material || done.has(material)) continue;
    done.add(material);
    const hex = tint[material.name];
    if (!hex) continue;
    const color = Color3.FromHexString(hex).toLinearSpace();
    if (material instanceof PBRMaterial) {
      material.albedoColor = color;
      if (options.emissive === "black") material.emissiveColor = Color3.Black();
    } else if (material instanceof StandardMaterial) {
      material.diffuseColor = color;
      if (options.emissive === "black") material.emissiveColor = Color3.Black();
    }
  }
}
