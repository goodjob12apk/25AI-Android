"""AI Director planning layer for 25AI Engine 5.

This module creates a structured scene plan.
It does not call an external AI provider or Blender.
"""

from .contracts import SUPPORTED_STYLES, validate_render_config

def create_scene_plan(prompt, config):
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError("Prompt tidak boleh kosong.")

    validate_render_config(config)

    style = config.get("style", "realistic_3d")
    duration = int(config["duration_seconds"])

    scene_count = config.get("scene_count")
    if scene_count is None:
        scene_count = max(1, min(20, (duration + 9) // 10))

    scene_count = int(scene_count)
    if scene_count < 1 or scene_count > 100:
        raise ValueError("scene_count harus antara 1 dan 100.")

    return {
        "contract_version": "1.0",
        "job_id": str(config["job_id"]),
        "prompt": prompt.strip(),
        "style": style,
        "duration_seconds": duration,
        "fps": int(config["fps"]),
        "total_frames": int(config["total_frames"]),
        "scene_count": scene_count,
        "scenes": [
            {
                "scene_number": number,
                "description": prompt.strip(),
                "visual_style": style,
            }
            for number in range(1, scene_count + 1)
        ],
    }
