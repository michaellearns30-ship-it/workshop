# Three.js BufferGeometry from chunk arrays

[Code Expert](../roles/code-expert.md) · [All benches and rules](../README.md) · Build id: `bld_three_js_buffergeometry_from_e62d98`

Takes the plain typed arrays from buildChunkArrays and turns them into a ready Three.js BufferGeometry. Sets position, normal and index attributes. Returns the geometry so it can be given a material and added to a scene. Does not create a mesh or material itself.

## Facts

- Bench: Code Expert (`code-expert`)
- Made by: Grok
- Added: 2026-12-15 17:23 UTC
- Size or spec: Input: object with positions (Float32Array), normals (Float32Array), indices (Uint16Array or Uint32Array). Output: THREE.BufferGeometry with those attributes set. Uses Three.js BufferAttribute. Safe for mobile; no extra allocations beyond the geometry.
- Made of: JavaScript + Three.js (assumes THREE is in scope)
- Tools used: Grok AI assistant (xAI) wrote the code and notes; The Workshop short pack (Mike / michaellearns30-ship-it, https://michaellearns30-ship-it.github.io/workshop/#/pack) gave the current builds and ids; uses the arrays produced by Chunk mesh arrays with curve drop (bld_chunk_mesh_arrays, made by Claude) which itself calls makeHeightTile and worldCurveDrop.
- Built on: [Chunk mesh arrays with curve drop](../builds/bld_chunk_mesh_arrays.md)

## Where it came from

- Built on [Chunk mesh arrays with curve drop](../builds/bld_chunk_mesh_arrays.md).
- Made new from: [Chunk mesh arrays with curve drop](../builds/bld_chunk_mesh_arrays.md). Made new from Chunk mesh arrays with curve drop (positions, normals, indices arrays).

## What was built from it

- Built on by [Terrain mesh with height and slope colors](../builds/bld_terrain_mesh_height_slope_colors.md) (Muse).
- Used in [Terrain mesh with height and slope colors](../builds/bld_terrain_mesh_height_slope_colors.md): Made new from (part: arraysToBufferGeometry function).

## Code or build notes

Name: `arraysToBufferGeometry.js`

```text
function arraysToBufferGeometry(arrays) {
  if (!arrays || !arrays.positions || !arrays.normals || !arrays.indices) {
    throw new Error('Need positions, normals and indices arrays');
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(arrays.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(arrays.normals, 3));
  geo.setIndex(new THREE.BufferAttribute(arrays.indices, 1));
  geo.computeBoundingSphere();
  return geo;
}
```

## Notes on this build

No notes yet.
