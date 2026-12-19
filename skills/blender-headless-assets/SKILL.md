---
name: blender-headless-assets
description: Blender Python headless mesh generation, GLB export, lighting rigs, and studio renders.
tags: [blender, python, glb, 3d-modeling, rendering]
category: 3d-media
source: curated/singularity-mind
badge: singularity
repo: 
---
# Blender Headless Asset Pipeline

## Scene Setup
- Run Blender with `blender --background --python script.py`.
- Always clear default objects with `bpy.ops.wm.read_factory_settings(use_empty=True)` before building.
- Set real-world metric scale (1 unit = 1 meter) and apply transforms (`bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)`) prior to export.

## Procedural Modeling & Shading
- Build clean hard-surface silhouettes using bmesh bevels, subdivision surface modifiers, and boolean cutouts followed by weighted normals.
- Author Principled BSDF materials in node trees: connect metallic, roughness, and subtle procedural NoiseTexture bump nodes so surfaces read clearly under both Eevee and Cycles.

## Export & Studio Renders
- Export web-ready assets via `bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_apply=True)`.
- For studio preview stills, place a 3-point area light rig (warm amber key, cool slate rim, soft overhead fill), set Cycles CPU denoised samples (32 to 64) or EEVEE Next, and render 1280x720 PNGs to the project assets folder.

## Headless Linux Rendering Note
- Always prefer `scene.render.engine = 'CYCLES'` with `scene.cycles.device = 'CPU'` and `scene.cycles.samples = 32` (with denoising) for fast, reliable headless renders without GPU/EGL issues.
- `blender_run` automatically wraps Blender in `xvfb-run` with `LIBGL_ALWAYS_SOFTWARE=1` so even EEVEE works when needed, though Cycles CPU is cleaner and faster.
