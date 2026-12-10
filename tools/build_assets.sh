#!/usr/bin/env bash
# Rebuild public/assets from the local REF folder (REF is not committed).
# Needs Blender (set BLENDER=/path/to/Blender) and python3 with Pillow + numpy.
set -euo pipefail
cd "$(dirname "$0")/.."
BLENDER="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
run() { "$BLENDER" -b "REF/$1" --python "tools/blender/$2" 2>&1 | grep -E '\[oddcc\] (EXPORTED|realized)|Traceback|Error' || true; }
run 010_anim.blend export_bike.py
run Drone_v03.12.blend export_drone.py
run base_car.blend export_props.py
run 050_anim.blend export_props.py
run PlantLibrary.blend export_props.py
python3 tools/process_textures.py
