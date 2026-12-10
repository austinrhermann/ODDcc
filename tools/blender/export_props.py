"""Export static props from the REF .blend files.

Usage (the .blend decides which props are exported):
  blender -b REF/050_anim.blend     --python tools/blender/export_props.py
  blender -b REF/PlantLibrary.blend --python tools/blender/export_props.py
"""
import bpy
import sys
import os

sys.path.append(os.path.dirname(__file__))
from common import *  # noqa

src = os.path.basename(bpy.data.filepath)
log("source", src)



def fresh():
    bpy.ops.wm.revert_mainfile()
    unhide_all()


def visible(objs):
    return [o for o in objs if not o.hide_render]


def export_group(name, names, target_len=None, keep_hidden=False, clear_rot=False):
    fresh()
    objs = [bpy.data.objects[n] for n in names if n in bpy.data.objects]
    if not keep_hidden:
        objs = visible(objs)
    # Convert/apply while the whole scene exists (geometry nodes instance other objects,
    # booleans reference helper objects), then drop everything else.
    objs = to_mesh(objs)
    flatten_materials(objs)
    shrink_images(1024)
    apply_all_modifiers(objs)
    delete_except(objs)
    if clear_rot:
        for o in objs:
            o.rotation_euler = (0, 0, 0)
        bpy.context.view_layer.update()
    root = center_on_ground(objs, target_len)
    export_glb(name, objs + [root])


if src == "050_anim.blend":
    # The REF interchange highway (loop ramp), used as the off-ramp set piece
    export_group("interchange", ["Highway"])

elif src == "PlantLibrary.blend":
    export_group("palm", ["Sad Palm"])
    export_group("moss_tree", ["Moss Tree Trunk", "Moss 2", "Moss 3", "Moss 4", "Moss 5"])
    for n in ["Fern_1", "Fern_2", "Fern_1.002", "Fern_2.002"]:
        export_group("fern_" + n.replace(".", "_").lower().replace("fern_", ""), [n])

# The wrecked cars are built in code (src/vehicles.js) from the REF/cars_Highway drawings.
