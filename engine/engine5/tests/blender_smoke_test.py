"""Real Blender integration test for 25AI Engine 5."""

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
ENGINE_DIR = ROOT / "engine"

sys.path.insert(0, str(ENGINE_DIR))

import bpy
from engine5.core import create_scene_plan
from engine5.render.pipeline import render_pipeline


def main():
    output = "/tmp/25ai-engine5-smoke-test.mp4"

    config = {
        "job_id": "ENGINE5-SMOKE-TEST",
        "duration_seconds": 2,
        "fps": 24,
        "total_frames": 48,
        "output_path": output,
        "style": "cartoon_3d",
        "resolution_x": 640,
        "resolution_y": 360,
    }

    prompt = (
        "Pegunungan hijau dengan matahari terbit "
        "dan awan di langit."
    )

    print("BLENDER VERSION:", bpy.app.version_string)

    plan = create_scene_plan(prompt, config)
    result = render_pipeline(plan, config)

    assert result["status"] == "completed"
    assert os.path.isfile(output)
    assert os.path.getsize(output) > 0

    print("ENGINE 5 SMOKE TEST: LULUS")
    print("HASIL:", result)


if __name__ == "__main__":
    main()
