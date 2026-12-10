"""Export the 0-MEGA delivery drone (REF/Drone_v03.12.blend).

The source model has no materials; colors are sampled from REF/crasehd drone.png.
Animations: propellers spin (frames 1-60) and the rope/claw lowers the package (22-45).
Run: blender -b REF/Drone_v03.12.blend --python tools/blender/export_drone.py
"""
import bpy
import sys
import os

sys.path.append(os.path.dirname(__file__))
from common import *  # noqa


def mat(name, hexcol):
    m = bpy.data.materials.new(name)
    h = hexcol.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    # sRGB -> linear for Blender color sockets
    c = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c] + [1]
    m.diffuse_color = c
    m.use_nodes = True
    p = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    p.inputs["Base Color"].default_value = c
    p.inputs["Roughness"].default_value = 1
    return m


M = {
    "body": mat("drone_body", "#282e3d"),
    "frame": mat("drone_frame", "#3a4658"),
    "prop": mat("drone_prop", "#4a5868"),
    "package": mat("drone_package", "#687c71"),
    "rope": mat("drone_rope", "#a7b439"),
    "skid": mat("drone_skid", "#1c212c"),
}

coll = bpy.data.collections["drone"]
objs = list(coll.objects)
delete_except(objs)

props = {"Cube.011", "Cube.012", "Cube.013", "Cube.014", "Cube.015", "Cube.016", "Cube.018", "Cube.019"}
for o in objs:
    if o.type != "MESH":
        continue
    if o.name == "body":
        m = M["body"]
    elif o.name in props:
        m = M["prop"]
        o.name = "prop_" + o.name.split(".")[1]
    elif o.name == "Cube.017":
        m = M["package"]
        o.name = "drone_package"
    elif o.name == "Circle":
        m = M["rope"]
        o.name = "rope"
    elif o.parent and o.parent.name.startswith("rail"):
        m = M["skid"]
    else:
        m = M["frame"]
    o.data.materials.clear()
    o.data.materials.append(m)

objs = list(bpy.data.objects)
apply_all_modifiers([o for o in objs if o.type == "MESH"])
export_glb("drone", list(bpy.data.objects), animations=True, frame_range=(1, 60), anim_mode="ACTIVE_ACTIONS")
