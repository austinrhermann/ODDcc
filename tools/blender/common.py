"""Shared helpers for exporting REF .blend assets to web-ready GLB files."""
import bpy
import os
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
REF = os.path.join(ROOT, "REF")
OUT_MODELS = os.path.join(ROOT, "public", "assets", "models")


def log(*a):
    print("[oddcc]", *a, flush=True)


def unhide_all():
    """Un-exclude every (nested) layer collection so all objects are selectable."""
    def rec(lc):
        lc.exclude = False
        lc.hide_viewport = False
        for c in lc.children:
            rec(c)
    rec(bpy.context.view_layer.layer_collection)
    # Linked-library data (the 050 set is linked from another .blend): make it local so it can be edited.
    for coll in (bpy.data.collections, bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.node_groups, bpy.data.curves):
        for idb in list(coll):
            if idb.library is not None:
                try:
                    idb.make_local()
                except Exception as e:
                    log("make_local failed", idb.name, e)
    # Collections only used through instancer empties are not in the view layer: link them.
    in_layer = set(bpy.context.view_layer.objects)
    for o in bpy.data.objects:
        if o not in in_layer and o.library is None:
            bpy.context.scene.collection.objects.link(o)
    for c in bpy.data.collections:
        c.hide_viewport = False
        c.hide_select = False


def object_mode():
    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")


def select_only(objs, active=None):
    object_mode()
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    objs = [o for o in objs if o is not None]
    for o in objs:
        o.hide_set(False)
        o.hide_viewport = False
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or (objs[0] if objs else None)


def descendants(obj):
    out = []
    for c in obj.children:
        out.append(c)
        out += descendants(c)
    return out


def delete_except(keep):
    keep = set(keep)
    object_mode()
    for o in list(bpy.data.objects):
        if o not in keep:
            bpy.data.objects.remove(o, do_unlink=True)


def _find_tint_group(node_tree):
    """The REF toon shader ('Illustration_*' group) mixes texture*shadowTint and texture*lightTint
    using a lighting ramp. Return (shadow, light) RGB if found."""
    for n in node_tree.nodes:
        if n.type == "GROUP" and n.node_tree:
            rgb = {x.name: x for x in n.node_tree.nodes if x.type == "RGB"}
            if "RGB" in rgb and "RGB.001" in rgb:
                s = list(rgb["RGB"].outputs[0].default_value)[:3]
                l = list(rgb["RGB.001"].outputs[0].default_value)[:3]
                return s, l
    return None


def _color_tex(node_tree):
    texs = [n for n in node_tree.nodes if n.type == "TEX_IMAGE" and n.image]
    if not texs:
        return None
    # Prefer a texture whose name says Color, else one feeding a group's Texture socket, else first.
    for t in texs:
        if "color" in t.image.name.lower() or "paint" in t.image.name.lower() or "_tex" in t.image.name.lower():
            return t
    for t in texs:
        for l in t.outputs[0].links:
            if l.to_node.type in ("GROUP", "BSDF_PRINCIPLED"):
                return t
    return texs[0]


_alpha_cache = {}


def image_has_cutout(img):
    """True if the texture has meaningful transparent areas (foliage cards etc.)."""
    if img.name in _alpha_cache:
        return _alpha_cache[img.name]
    res = False
    try:
        import numpy as np
        if img.channels == 4 and img.size[0] > 0:
            px = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32)
            img.pixels.foreach_get(px)
            a = px[3::4]
            res = float((a < 0.5).mean()) > 0.02
    except Exception as e:
        log("alpha check failed", img.name, e)
    _alpha_cache[img.name] = res
    return res


def flatten_materials(objs, overrides=None):
    """Rebuild every material used by objs as a plain Principled BSDF that the glTF exporter
    understands. Toon tints are stored as custom props (exported as glTF extras)."""
    overrides = overrides or {}
    seen = set()
    for o in objs:
        for slot in getattr(o, "material_slots", []):
            m = slot.material
            if not m or m.name in seen:
                continue
            seen.add(m.name)
            base = None
            alpha = False
            tint = None
            img = None
            if m.node_tree:
                tint = _find_tint_group(m.node_tree)
                t = _color_tex(m.node_tree)
                if t:
                    img = t.image
                    alpha = image_has_cutout(img)
                p = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
                if p and not p.inputs["Base Color"].is_linked:
                    base = list(p.inputs["Base Color"].default_value)
            if base is None:
                base = list(m.diffuse_color)
            if m.name in overrides:
                base = overrides[m.name]
                img = None
            m.use_nodes = True
            nt = m.node_tree
            nt.nodes.clear()
            out = nt.nodes.new("ShaderNodeOutputMaterial")
            bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
            bsdf.inputs["Roughness"].default_value = 1.0
            bsdf.inputs["Metallic"].default_value = 0.0
            nt.links.new(bsdf.outputs[0], out.inputs[0])
            if img:
                tex = nt.nodes.new("ShaderNodeTexImage")
                tex.image = img
                nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
                if alpha:
                    nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
                    try:
                        m.surface_render_method = "DITHERED"
                    except Exception:
                        pass
                    m.blend_method = "CLIP" if hasattr(m, "blend_method") else None
                    m["alphaTest"] = 0.5
            else:
                bsdf.inputs["Base Color"].default_value = base
            if tint:
                m["shadowTint"] = tint[0]
                m["lightTint"] = tint[1]
            log("material", m.name, "tex" if img else "flat", "alpha" if alpha else "", "tint" if tint else "")


def shrink_images(max_size=1024):
    for im in bpy.data.images:
        if im.size[0] > max_size or im.size[1] > max_size:
            w, h = im.size
            s = max_size / max(w, h)
            try:
                im.scale(max(1, int(w * s)), max(1, int(h * s)))
            except Exception as e:  # missing images
                log("skip scale", im.name, e)


def apply_all_modifiers(objs, keep_types=("ARMATURE",)):
    for o in objs:
        if o.type not in ("MESH",):
            continue
        select_only([o], o)
        for md in list(o.modifiers):
            if md.type in keep_types:
                continue
            try:
                bpy.ops.object.modifier_apply(modifier=md.name)
            except Exception as e:
                log("modifier apply failed", o.name, md.name, e)
                o.modifiers.remove(md)


def _restore_uv(me):
    """Geometry nodes can turn a UV map into a plain 3D corner attribute; turn it back into a UV map."""
    if len(me.uv_layers):
        return
    src = next((a for a in me.attributes if a.domain == "CORNER" and "uv" in a.name.lower() and a.data_type in ("FLOAT_VECTOR", "FLOAT2")), None)
    vals = None
    if src is not None:
        n = len(me.loops)
        if src.data_type == "FLOAT_VECTOR":
            flat = [0.0] * (n * 3)
            src.data.foreach_get("vector", flat)
            vals = [v for i in range(n) for v in (flat[i * 3], flat[i * 3 + 1])]
        else:
            flat = [0.0] * (n * 2)
            src.data.foreach_get("vector", flat)
            vals = flat
        name = src.name
        me.attributes.remove(src)
    else:
        name = "UVMap"
    uv = me.uv_layers.new(name="UVMap")
    if vals:
        uv.data.foreach_set("uv", vals)


def realize_instances(o):
    """Bake an object whose geometry nodes emit instances (e.g. palm leaves) into one mesh."""
    dg = bpy.context.evaluated_depsgraph_get()
    parts = []
    for inst in dg.object_instances:
        par = inst.parent.original if inst.parent else None
        if inst.is_instance and par == o and inst.object.type == "MESH":
            me = bpy.data.meshes.new_from_object(inst.object, preserve_all_data_layers=True, depsgraph=dg)
            _restore_uv(me)
            ob = bpy.data.objects.new(o.name + "_part", me)
            bpy.context.scene.collection.objects.link(ob)
            ob.matrix_world = inst.matrix_world.copy()
            parts.append(ob)
    if not parts:
        return None
    select_only(parts, parts[0])
    bpy.ops.object.join()
    res = bpy.context.view_layer.objects.active
    res.name = o.name.replace(" ", "_")
    bpy.data.objects.remove(o, do_unlink=True)
    log("realized instances ->", res.name, len(res.data.vertices), "verts")
    return res


def to_mesh(objs):
    """Convert curves / geometry-node objects into plain meshes (evaluated)."""
    res = []
    dg = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        has_instances = any(i.is_instance and i.parent and i.parent.original == o for i in dg.object_instances)
        if has_instances:
            r = realize_instances(o)
            if r:
                res.append(r)
                continue
        if o.type in ("CURVE", "FONT", "SURFACE") or (o.type == "MESH" and any(m.type == "NODES" for m in o.modifiers)):
            select_only([o], o)
            try:
                bpy.ops.object.convert(target="MESH")
                res.append(bpy.context.view_layer.objects.active)
                continue
            except Exception as e:
                log("convert failed", o.name, e)
        res.append(o)
    return res


def export_glb(name, objs, animations=False, cameras=False, frame_range=None, anim_mode="SCENE", extra=None):
    os.makedirs(OUT_MODELS, exist_ok=True)
    path = os.path.join(OUT_MODELS, name + ".glb")
    select_only(objs)
    sc = bpy.context.scene
    if frame_range:
        sc.frame_start, sc.frame_end = frame_range
    kw = dict(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_extras=True,
        export_cameras=cameras,
        export_lights=False,
        export_animations=animations,
        export_image_format="WEBP",
        export_image_quality=82,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    if animations:
        kw.update(
            export_frame_range=bool(frame_range),
            export_force_sampling=True,
            export_animation_mode=anim_mode,
            export_skins=True,
            export_optimize_animation_size=True,
        )
    if extra:
        kw.update(extra)
    try:
        bpy.ops.export_scene.gltf(**kw)
    except TypeError as e:
        log("export arg issue, retrying without image quality/webp", e)
        kw.pop("export_image_quality", None)
        kw["export_image_format"] = "AUTO"
        bpy.ops.export_scene.gltf(**kw)
    log("EXPORTED", path, os.path.getsize(path) // 1024, "KB")
    return path


def center_on_ground(objs, target_len=None, axis="Y"):
    """Move a group so its footprint is centered at the origin and resting on z=0. Optional uniform
    rescale so the longest horizontal dimension equals target_len."""
    pts = []
    for o in objs:
        if o.type != "MESH":
            continue
        for c in o.bound_box:
            pts.append(o.matrix_world @ mathutils.Vector(c))
    if not pts:
        return
    mn = mathutils.Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    mx = mathutils.Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    ctr = (mn + mx) / 2
    root = bpy.data.objects.new("root", None)
    bpy.context.scene.collection.objects.link(root)
    root.location = (ctr.x, ctr.y, mn.z)
    bpy.context.view_layer.update()
    for o in objs:
        if o.parent is None or o.parent not in objs:
            mw = o.matrix_world.copy()
            o.parent = root
            o.matrix_world = mw
    s = 1.0
    if target_len:
        s = target_len / max(mx.x - mn.x, mx.y - mn.y)
    root.location = (0, 0, 0)
    root.scale = (s, s, s)
    bpy.context.view_layer.update()
    log("centered; size", tuple(round(v * s, 2) for v in (mx - mn)), "scale", round(s, 3))
    return root
