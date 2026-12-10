"""Export courier + motorcycle (REF/010_anim.blend) with its riding animation baked to keyframes.

The source rig is driven by constraints (follow path, IK, shrinkwrap to the highway). We bake the
visual pose for frames F0..F1, drop the path so the bike sits at the origin, and export one clip.
Run: blender -b REF/010_anim.blend --python tools/blender/export_bike.py
"""
import bpy
import sys
import os
import mathutils

sys.path.append(os.path.dirname(__file__))
from common import *  # noqa

F0, F1 = 100, 215
sc = bpy.context.scene
rig = bpy.data.objects["Motorcycle Rig"]
skel = bpy.data.objects["Skeleton v2.001"]

# Make everything selectable
unhide_all()

# Report the lean (Tilt bone) curve so the game can map steering onto clip time.
tilt = rig.pose.bones["Tilt"]
fork = rig.pose.bones["Fork"]
samples = []
for f in range(F0, F1 + 1):
    sc.frame_set(f)
    # visual roll of the tilt bone in armature space
    m = tilt.matrix
    e = m.to_euler()
    samples.append((f, round(e.x, 3), round(e.y, 3), round(e.z, 3), round(fork.matrix.to_euler().z, 3)))
for s in samples:
    print("LEAN", *s)


def bake(obj, types):
    select_only([obj], obj)
    if "POSE" in types:
        arm = obj.data
        for bc in getattr(arm, "collections_all", []):
            bc.is_visible = True
        for b in arm.bones:
            b.hide = False
        bpy.ops.object.mode_set(mode="POSE")
        bpy.ops.pose.select_all(action="SELECT")
    bpy.ops.nla.bake(
        frame_start=F0,
        frame_end=F1,
        step=1,
        only_selected=False,
        visual_keying=True,
        clear_constraints=True,
        clear_parents=False,
        use_current_action=True,
        bake_types=types,
    )
    object_mode()


# 1) Bake poses (armature space; independent of the follow-path object motion)
bake(skel, {"POSE"})
bake(rig, {"POSE"})

# 2) Wheel empties: bake their constrained local transforms
for n in ("Wheel Front Empty", "Wheel Back Empty"):
    o = bpy.data.objects[n]
    if o.constraints:
        bake(o, {"OBJECT"})

# 3) Axle empties copied wheel-empty world transforms; parent them directly instead
sc.frame_set(F0)
for axel, wheel in (("Axel Front Empty", "Wheel Front Empty"), ("Axel Back Empty", "Wheel Back Empty")):
    a = bpy.data.objects[axel]
    w = bpy.data.objects[wheel]
    for c in list(a.constraints):
        a.constraints.remove(c)
    kids = [(k, k.matrix_world.copy()) for k in a.children]
    a.parent = w
    a.matrix_parent_inverse = mathutils.Matrix.Identity(4)
    a.matrix_basis = mathutils.Matrix.Identity(4)
    bpy.context.view_layer.update()
    # keep children (wheel meshes) where they were
    for k, mw in kids:
        k.matrix_world = mw
    bpy.context.view_layer.update()

# 4) Drop the path: bike rests at the origin
for c in list(rig.constraints):
    rig.constraints.remove(c)
act = rig.animation_data.action if rig.animation_data else None
if act:
    try:
        fcs = act.fcurves
        for fc in [fc for fc in fcs if fc.data_path.startswith("constraints") or fc.data_path in ("location", "rotation_euler")]:
            fcs.remove(fc)
    except Exception:
        for layer in act.layers:
            for strip in layer.strips:
                for cb in strip.channelbags:
                    for fc in [fc for fc in cb.fcurves if fc.data_path.startswith("constraints") or fc.data_path in ("location", "rotation_euler")]:
                        cb.fcurves.remove(fc)
rig.location = (0, 0, 0)
rig.rotation_euler = (0, 0, 0)
bpy.context.view_layer.update()

# 5) Keep only the bike + rider hierarchy
keep = [rig] + descendants(rig)
for n in ("Axel Front Empty", "Axel Back Empty"):
    o = bpy.data.objects[n]
    keep += [o] + descendants(o)
keep = [o for o in keep if o.name not in ("Fork Track", "MAIN GAME CAMERA")]
delete_except(keep)

# Rename for the game
names = {
    "Idiot": "courier",
    "POV camera": "POV_CAM",
    "Dash Camera": "DASH_CAM",
    "wheel front": "wheel_front",
    "wheel back": "wheel_back",
}
for a, b in names.items():
    if a in bpy.data.objects:
        bpy.data.objects[a].name = b

objs = list(bpy.data.objects)
objs = to_mesh([o for o in objs if o.type == "CURVE"]) + [o for o in objs if o.type != "CURVE"]
objs = list(bpy.data.objects)

# Wheels spin in-game: make sure their origin is the hub
for n in ("wheel_front", "wheel_back"):
    o = bpy.data.objects[n]
    select_only([o], o)
    bpy.ops.object.origin_set(type="ORIGIN_GEOMETRY", center="BOUNDS")

# Keep the packed phone-UI image for the HUD texture step
cache = os.path.join(ROOT, "tools", "cache")
os.makedirs(cache, exist_ok=True)
for im in bpy.data.images:
    if im.packed_file and im.name.startswith("UI"):
        with open(os.path.join(cache, "UI.png"), "wb") as fh:
            fh.write(im.packed_file.data)

flatten_materials([o for o in objs if o.type == "MESH"])
shrink_images(1024)
apply_all_modifiers([o for o in objs if o.type == "MESH"])

export_glb("courier_bike", list(bpy.data.objects), animations=True, cameras=True, frame_range=(F0, F1), anim_mode="ACTIVE_ACTIONS")
