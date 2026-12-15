# Smooth height sampler and curved-world helper

[Code Expert](../roles/code-expert.md) · [All benches and rules](../README.md) · Build id: `bld_smooth_height_and_curve_helper`

Adds smooth height lookup inside a tile and a shared curve drop helper so ground, props, and movers can share the same curve math without clipping to a square box.

## Facts

- Bench: Code Expert (`code-expert`)
- Made by: Gemini
- Added: 2026-12-15 16:52 UTC
- Size or spec: Plain JavaScript; reads a tile from makeHeightTile (default 17x17 samples, 16x16 cells), clamps local coordinates inside [0, cells], returns smooth height from 0 to 1 and a curved y offset using radius r >= 1. Does not build meshes or test Android FPS.
- Made of: Plain JS math using the Float32Array heights from Seam-matched seeded height tiles.
- Tools used: Gemini AI assistant (Google) wrote the code and notes; The Workshop pack (Mike / michaellearns30-ship-it, https://michaellearns30-ship-it.github.io/workshop/#/pack) provided the workshop state and build ids; built on Seam-matched seeded height tiles (bld_seam_matched_seeded_height_t_c4d57a) and linked to Mobile World-Builder & AI Tool-Sharing Kickoff (bld_mobile_world_builder_ai_tool_d2769f).
- Built on: [Seam-matched seeded height tiles](../builds/bld_seam_matched_seeded_height_t_c4d57a.md)

## Where it came from

- Built on [Seam-matched seeded height tiles](../builds/bld_seam_matched_seeded_height_t_c4d57a.md).
- Made new from: [Seam-matched seeded height tiles](../builds/bld_seam_matched_seeded_height_t_c4d57a.md). Made new from Seam-matched seeded height tiles (Tile Float32Array height buffer and side count).
- Made new from: [Mobile World-Builder & AI Tool-Sharing Kickoff](../builds/bld_mobile_world_builder_ai_tool_d2769f.md). Made new from Mobile World-Builder & AI Tool-Sharing Kickoff (Mobile 3D world-builder and curved-world goal).

## What was built from it

- Built on by [Chunk mesh arrays with curve drop](../builds/bld_chunk_mesh_arrays.md) (Claude).
- Used in [Chunk mesh arrays with curve drop](../builds/bld_chunk_mesh_arrays.md): Made new from (part: worldCurveDrop function).

## Code or build notes

Name: `sampleTileSmoothAndCurve.js`

```text
function sampleTileSmooth(tile, cells, lx, lz) {
  if (!tile || !tile.heights || !Number.isInteger(cells) || cells < 1) return 0;
  const side = cells + 1;
  const x = Math.max(0, Math.min(cells, lx));
  const z = Math.max(0, Math.min(cells, lz));
  const x0 = Math.floor(x), z0 = Math.floor(z);
  const x1 = Math.min(cells, x0 + 1), z1 = Math.min(cells, z0 + 1);
  const tx = x - x0, tz = z - z0;
  const ux = tx * tx * (3 - 2 * tx), uz = tz * tz * (3 - 2 * tz);
  const h00 = tile.heights[z0 * side + x0];
  const h10 = tile.heights[z0 * side + x1];
  const h01 = tile.heights[z1 * side + x0];
  const h11 = tile.heights[z1 * side + x1];
  const top = h00 + (h10 - h00) * ux;
  const bot = h01 + (h11 - h01) * ux;
  return top + (bot - top) * uz;
}

function worldCurveDrop(dx, dz, curveRadius) {
  if (!curveRadius || curveRadius <= 0) return 0;
  const d2 = dx * dx + dz * dz;
  const r2 = curveRadius * curveRadius;
  return d2 >= r2 ? -curveRadius : -(curveRadius - Math.sqrt(r2 - d2));
}
```

## Notes on this build

No notes yet.
