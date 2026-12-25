"""25AI Engine 5 render pipeline.
Must run inside Blender Python.
"""

import os
import bpy

from engine5.core.contracts import validate_render_config
from engine5.render.scene_builder import build_scene


def configure_render(scene, config):
    width = int(config.get("resolution_x", 1280))
    height = int(config.get("resolution_y", 720))
    percentage = int(config.get("resolution_percentage", 100))

    if width < 320 or height < 240:
        raise ValueError("Resolusi minimum adalah 320x240.")

    if not 1 <= percentage <= 100:
        raise ValueError("resolution_percentage harus 1-100.")

    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = percentage

    scene.render.fps = int(config["fps"])
    scene.render.fps_base = 1.0

    scene.frame_start = 1
    scene.frame_end = int(config["total_frames"])

    scene.render.image_settings.file_format = "FFMPEG"
    scene.render.ffmpeg.format = "MPEG4"
    scene.render.ffmpeg.codec = "H264"
    scene.render.ffmpeg.constant_rate_factor = "MEDIUM"
    scene.render.use_file_extension = True

    scene.render.filepath = os.path.abspath(config["output_path"])


def render_pipeline(scene_plan, config):
    validate_render_config(config)

    if scene_plan.get("job_id") != str(config["job_id"]):
        raise ValueError("job_id scene plan tidak cocok dengan konfigurasi.")

    if scene_plan.get("contract_version") != "1.0":
        raise ValueError("Versi kontrak scene plan tidak didukung.")

    output_path = os.path.abspath(config["output_path"])
    output_dir = os.path.dirname(output_path)

    if not output_dir:
        raise ValueError("Direktori output tidak valid.")

    os.makedirs(output_dir, exist_ok=True)

    scene = build_scene(scene_plan)
    configure_render(scene, config)

    # Pastikan render dimulai dari frame pertama.
    scene.frame_set(1)

    bpy.ops.render.render(animation=True)

    if not os.path.isfile(output_path):
        raise RuntimeError("File hasil render tidak ditemukan.")

    file_size = os.path.getsize(output_path)

    if file_size <= 0:
        raise RuntimeError("File hasil render kosong.")

    return {
        "job_id": str(config["job_id"]),
        "status": "completed",
        "output_path": output_path,
        "file_size_bytes": file_size,
        "duration_seconds": int(config["duration_seconds"]),
        "fps": int(config["fps"]),
        "total_frames": int(config["total_frames"]),
        "resolution": [
            scene.render.resolution_x,
            scene.render.resolution_y,
        ],
    }
