"""Versioned task contracts for 25AI Engine 5."""

CONTRACT_VERSION = "1.0"

SUPPORTED_STYLES = (
    "2d",
    "3d",
    "cartoon_2d",
    "cartoon_3d",
    "anime_2d",
    "anime_3d",
    "realistic_3d",
    "hybrid_2d_3d",
)

def validate_render_config(config):
    if not isinstance(config, dict):
        raise TypeError("Render config harus berupa dictionary.")

    required = (
        "job_id",
        "duration_seconds",
        "fps",
        "total_frames",
        "output_path",
    )

    missing = [key for key in required if key not in config]
    if missing:
        raise ValueError("Konfigurasi kurang: " + ", ".join(missing))

    if not str(config["job_id"]).strip():
        raise ValueError("job_id tidak boleh kosong.")

    if int(config["duration_seconds"]) <= 0:
        raise ValueError("duration_seconds harus lebih dari 0.")

    if int(config["fps"]) <= 0:
        raise ValueError("fps harus lebih dari 0.")

    expected_frames = int(config["duration_seconds"]) * int(config["fps"])
    if int(config["total_frames"]) != expected_frames:
        raise ValueError("total_frames tidak sesuai durasi dan FPS.")

    if not str(config["output_path"]).strip():
        raise ValueError("output_path tidak boleh kosong.")

    style = config.get("style", "realistic_3d")
    if style not in SUPPORTED_STYLES:
        raise ValueError("Gaya visual tidak didukung: " + str(style))

    return True
