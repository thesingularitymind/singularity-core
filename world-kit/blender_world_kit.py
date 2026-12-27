# blender_world_kit.py : PBR HDRI lighting + export helpers for headless Blender.
# Use inside a blender_run script:
#   import sys; sys.path.append("/app/world-kit")
#   import blender_world_kit as wk
#   wk.light_with_hdri("dusk")                  # world lighting from the built-in HDRI pack
#   wk.setup_render(width=1280, height=720)     # Filmic/AgX, soft shadows
#   wk.export_glb("/data/world/assets/scene.glb")
import math
import os

HDRI_DIR = os.environ.get("MIND_HDRI_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "hdri"))
PRESETS = ("dawn", "day", "dusk", "night", "studio")


def hdri_path(preset="dusk"):
    preset = preset if preset in PRESETS else "dusk"
    return os.path.join(HDRI_DIR, preset + ".hdr")


def light_with_hdri(preset="dusk", strength=1.0, rotation_deg=0.0):
    """Set the scene world to the built-in equirectangular HDRI for real PBR reflections."""
    import bpy
    scene = bpy.context.scene
    world = scene.world or bpy.data.worlds.new("MindWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    env = nt.nodes.new("ShaderNodeTexEnvironment")
    mapping = nt.nodes.new("ShaderNodeMapping")
    coord = nt.nodes.new("ShaderNodeTexCoord")
    env.image = bpy.data.images.load(hdri_path(preset), check_existing=True)
    mapping.inputs["Rotation"].default_value[2] = math.radians(rotation_deg)
    bg.inputs["Strength"].default_value = strength
    nt.links.new(coord.outputs["Generated"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], env.inputs["Vector"])
    nt.links.new(env.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])
    return env.image


def setup_render(width=1280, height=720, samples=64, engine=None):
    import bpy
    scene = bpy.context.scene
    engines = {e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items}
    if engine is None:
        engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in engines else ("BLENDER_EEVEE" if "BLENDER_EEVEE" in engines else "CYCLES")
    scene.render.engine = engine
    if engine == "CYCLES":
        scene.cycles.samples = samples
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    try:
        scene.view_settings.view_transform = "AgX"
    except Exception:
        try:
            scene.view_settings.view_transform = "Filmic"
        except Exception:
            pass
    return engine


def pbr_material(name, base_color=(0.6, 0.45, 0.3, 1.0), roughness=0.6, metallic=0.0):
    import bpy
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = base_color
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
    return mat


def export_glb(filepath, draco=False):
    """Export the scene as .glb. Run optimize-glb.mjs afterwards for meshopt compression."""
    import bpy
    os.makedirs(os.path.dirname(os.path.abspath(filepath)), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=filepath, export_format="GLB", export_draco_mesh_compression_enable=draco)
    return filepath
