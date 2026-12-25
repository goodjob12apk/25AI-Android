"""Procedural scene builder for 25AI Engine 5.
Run inside Blender Python, not ordinary Termux Python.
"""

import math
import bpy
from mathutils import Vector


def make_material(name, color, roughness=0.7, metallic=0.0):
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*color, 1.0)
    material.use_nodes = True

    shader = material.node_tree.nodes.get("Principled BSDF")
    if shader:
        shader.inputs["Base Color"].default_value = (*color, 1.0)
        shader.inputs["Roughness"].default_value = roughness
        shader.inputs["Metallic"].default_value = metallic

    return material


def add_mountain(name, location, radius, height, material):
    bpy.ops.mesh.primitive_cone_add(
        vertices=8,
        radius1=radius,
        radius2=0.0,
        depth=height,
        location=location,
    )
    obj = bpy.context.object
    obj.name = name
    obj.data.materials.append(material)
    return obj


def add_sphere(name, location, scale, material):
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=24,
        ring_count=16,
        radius=1.0,
        location=location,
    )
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    obj.data.materials.append(material)
    bpy.ops.object.shade_smooth()
    return obj


def build_environment(prompt, style="realistic_3d"):
    """Build a basic procedural environment from supported prompt keywords."""
    prompt_lower = prompt.lower()

    ground_mat = make_material("25AI Ground", (0.12, 0.25, 0.12))
    mountain_mat = make_material("25AI Mountain", (0.22, 0.28, 0.34))
    sun_mat = make_material("25AI Sun", (1.0, 0.55, 0.12))
    cloud_mat = make_material("25AI Cloud", (0.85, 0.9, 1.0))

    bpy.ops.mesh.primitive_plane_add(
        size=200,
        location=(0, 0, -0.5),
    )
    ground = bpy.context.object
    ground.name = "25AI Environment Ground"
    ground.data.materials.append(ground_mat)

    objects = [ground]

    if any(word in prompt_lower for word in (
        "gunung", "pegunungan", "mountain", "bukit", "hills"
    )):
        for index, position in enumerate((
            (-5, 8, 2),
            (0, 10, 3),
            (5, 9, 2),
            (9, 13, 3),
            (-9, 14, 3),
        )):
            objects.append(
                add_mountain(
                    "25AI Mountain " + str(index + 1),
                    position,
                    4.0,
                    6.0,
                    mountain_mat,
                )
            )

    if any(word in prompt_lower for word in (
        "matahari", "sunrise", "sunset", "sun", "terbit"
    )):
        objects.append(
            add_sphere(
                "25AI Sun",
                (0, 15, 9),
                (2.0, 2.0, 2.0),
                sun_mat,
            )
        )

    if any(word in prompt_lower for word in (
        "awan", "cloud", "clouds"
    )):
        for index, position in enumerate((
            (-5, 7, 8),
            (0, 9, 9),
            (5, 8, 8),
        )):
            objects.append(
                add_sphere(
                    "25AI Cloud " + str(index + 1),
                    position,
                    (2.0, 0.8, 0.7),
                    cloud_mat,
                )
            )

    return objects


def build_camera_and_lighting(scene):
    bpy.ops.object.camera_add(location=(12, -18, 10))
    camera = bpy.context.object
    camera.name = "25AI Main Camera"

    direction = Vector((0, 5, 2)) - camera.location
    camera.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    camera.data.lens = 45
    scene.camera = camera

    bpy.ops.object.light_add(
        type="AREA",
        location=(0, -5, 12),
    )
    key_light = bpy.context.object
    key_light.name = "25AI Key Light"
    key_light.data.energy = 1800
    key_light.data.shape = "DISK"
    key_light.data.size = 8

    bpy.ops.object.light_add(
        type="AREA",
        location=(-8, 4, 6),
    )
    fill_light = bpy.context.object
    fill_light.name = "25AI Fill Light"
    fill_light.data.energy = 700
    fill_light.data.size = 6

    return camera


def build_scene(scene_plan):
    prompt = scene_plan["prompt"]
    style = scene_plan.get("style", "realistic_3d")

    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)

    scene = bpy.context.scene

    build_environment(prompt, style)
    build_camera_and_lighting(scene)

    scene.render.engine = (
        "BLENDER_EEVEE_NEXT"
        if bpy.app.version >= (4, 2, 0)
        else "BLENDER_EEVEE"
    )

    scene["25ai_job_id"] = scene_plan["job_id"]
    scene["25ai_prompt"] = prompt
    scene["25ai_style"] = style
    scene["25ai_contract_version"] = scene_plan["contract_version"]

    return scene
