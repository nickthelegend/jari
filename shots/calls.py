"""Jari's sealed calls and its traders, modelled and rendered here (Cycles). 
Run: blender -b --factory-startup -P calls.py -- <out dir> <px> <samples> <name,...>
Names: call-sealed, call-open, call-missed, trader. One unit is about the width of a hand."""
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix

OUT, PX, SPP, WHAT = sys.argv[sys.argv.index("--") + 1:]
PX, SPP, WHAT = int(PX), int(SPP), WHAT.split(",")


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    c = s.cycles
    c.device = "CPU"
    c.samples = SPP
    c.use_denoising = True
    c.max_bounces = 10
    c.sample_clamp_indirect = 6
    s.render.film_transparent = True
    s.view_settings.view_transform = "AgX"
    s.view_settings.look = "AgX - Medium High Contrast"
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA"
    w = bpy.data.worlds.new("w")
    s.world = w
    w.use_nodes = True
    n = w.node_tree
    tc = n.nodes.new("ShaderNodeTexCoord")
    sep = n.nodes.new("ShaderNodeSeparateXYZ")
    ramp = n.nodes.new("ShaderNodeValToRGB")
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.0, (0.02, 0.02, 0.02, 1)
    e[1].position, e[1].color = 1.0, (0.30, 0.30, 0.30, 1)
    for at, v in ((0.44, 0.03), (0.50, 0.55), (0.56, 0.16), (0.72, 0.05), (0.86, 0.75)):
        k = e.new(at)
        k.color = (v, v, v, 1)
    half = n.nodes.new("ShaderNodeMapRange")
    half.inputs["From Min"].default_value = -1
    n.links.new(tc.outputs["Generated"], sep.inputs[0])
    n.links.new(sep.outputs["Z"], half.inputs["Value"])
    n.links.new(half.outputs["Result"], ramp.inputs["Fac"])
    dim = n.nodes.new("ShaderNodeMix")
    dim.data_type = "RGBA"
    path = n.nodes.new("ShaderNodeLightPath")
    n.links.new(path.outputs["Is Glossy Ray"], dim.inputs["Factor"])
    dim.inputs[6].default_value = (0.05, 0.05, 0.05, 1)
    n.links.new(ramp.outputs["Color"], dim.inputs[7])
    n.links.new(dim.outputs[2], n.nodes["Background"].inputs[0])
    return s


def mat(name, base, rough, metal=0.0, coat=0.0, spec=0.5, bump=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree
    b = n.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (base, base, base, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = 0.03
    b.inputs["Specular IOR Level"].default_value = spec
    if bump:
        t = n.nodes.new("ShaderNodeTexVoronoi")
        t.inputs["Scale"].default_value = 70
        u = n.nodes.new("ShaderNodeBump")
        u.inputs["Strength"].default_value = bump
        u.inputs["Distance"].default_value = 0.01
        n.links.new(t.outputs["Distance"], u.inputs["Height"])
        n.links.new(u.outputs["Normal"], b.inputs["Normal"])
    return m


def smooth(o, bevel=0.0, seg=4):
    for p in o.data.polygons:
        p.use_smooth = True
    if bevel:
        b = o.modifiers.new("b", "BEVEL")
        b.width, b.segments, b.limit_method, b.angle_limit = bevel, seg, "ANGLE", math.radians(35)
        b.harden_normals = False
    return o


def lathe(name, pts, m, steps=192, bevel=0.0, sx=1.0, sy=1.0):
    """Turns a profile [(r, z)] around Z. A profile that starts and ends at r=0 is closed."""
    bm = bmesh.new()
    vs = [bm.verts.new((r, 0, z)) for r, z in pts]
    es = [bm.edges.new((a, b)) for a, b in zip(vs, vs[1:])]
    bmesh.ops.spin(bm, geom=vs + es, cent=(0, 0, 0), axis=(0, 0, 1), dvec=(0, 0, 0), angle=2 * math.pi, steps=steps, use_merge=True)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    o.scale = (sx, sy, 1)
    me.materials.append(m)
    smooth(o)
    if bevel:
        smooth(o, bevel)
    return o


def arc(cx, cz, r, a0, a1, n, rz=None):
    """Points of an elliptical arc, degrees, 0 = +r, 90 = +z."""
    rz = r if rz is None else rz
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cz + rz * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def softbox(at, to, size, power, spread=180):
    d = bpy.data.lights.new("a", "AREA")
    d.shape, d.size, d.size_y, d.energy = "RECTANGLE", size[0], size[1], power
    o = bpy.data.objects.new("a", d)
    bpy.context.scene.collection.objects.link(o)
    o.location = at
    o.rotation_euler = (Vector(to) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    return o


def camera(at, to, lens, res):
    s = bpy.context.scene
    d = bpy.data.cameras.new("c")
    d.lens = lens
    o = bpy.data.objects.new("c", d)
    s.collection.objects.link(o)
    o.location = at
    o.rotation_euler = (Vector(to) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    s.camera = o
    s.render.resolution_x, s.render.resolution_y = res


def shoot(name):
    s = bpy.context.scene
    s.render.filepath = f"{OUT}/{name}.png"
    bpy.ops.render.render(write_still=True)


def parent(parts, m):
    for o in parts:
        o.matrix_world = m @ o.matrix_world


# ---------------------------------------------------------------- the capsule
R, WALL = 0.62, 0.075


def seal(m, half=None):
    """A black ceramic button on the band, facing the camera's left. half: 'top' or 'bottom' piece only."""
    bm = bmesh.new()
    r, n = 0.17, 96
    a0, a1 = {None: (0, 360), "top": (0, 180), "bottom": (180, 360)}[half]
    ring = [Vector((r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), 0, r * math.sin(math.radians(a0 + (a1 - a0) * i / n)))) for i in range(n + (0 if half is None else 1))]
    f = bm.faces.new([bm.verts.new(v) for v in ring])
    g = bmesh.ops.extrude_face_region(bm, geom=[f])
    bmesh.ops.translate(bm, verts=[v for v in g["geom"] if isinstance(v, bmesh.types.BMVert)], vec=(0, -0.085, 0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("seal")
    bm.to_mesh(me)
    o = bpy.data.objects.new("seal", me)
    bpy.context.scene.collection.objects.link(o)
    me.materials.append(m)
    smooth(o, 0.028, 6)
    return o


def on_band(o, z=1.0, out=R - 0.02, turn=-28, roll=0.0):
    a = math.radians(turn)
    o.matrix_world = Matrix.Translation((math.sin(a) * out, -math.cos(a) * out, z)) @ Matrix.Rotation(a, 4, "Z") @ Matrix.Rotation(math.radians(roll), 4, "Y")
    return o


def capsule(kind):
    missed = kind == "call-missed"
    white = mat("porcelain", 0.20 if missed else 0.90, 0.62 if missed else 0.16, coat=0.0 if missed else 0.55)
    chrome = mat("chrome", 0.55 if missed else 0.86, 0.34 if missed else 0.07, metal=1)
    black = mat("ceramic", 0.006, 0.4 if missed else 0.07, coat=0.0 if missed else 1.0)
    leather = mat("leather", 0.012, 0.42, bump=0.28)
    r = R - WALL
    # the lower half: a cup with a flat foot
    outer = [(0, 0), (0.40, 0)] + arc(0.40, 0.22, 0.22, -90, 0, 24, 0.22) + [(R, 0.60), (R, 0.93)]
    inner = [(r, 0.93), (r, 0.5)] + arc(r - 0.24, 0.5, 0.24, 0, -90, 20, 0.24) + [(0, 0.26)]
    low = lathe("low", outer + inner, white, bevel=0.012)
    liner = lathe("liner", [(r - 0.004, 0.915), (r - 0.03, 0.90), (r - 0.05, 0.60)] + arc(r - 0.27, 0.6, 0.22, 0, -90, 20, 0.26) + [(0, 0.34)], leather)
    # the upper half: a dome
    top = 2.12
    dome = [(R, 1.07), (R, 1.42)] + [(R * math.cos(t) ** 0.86, 1.42 + (top - 1.42) * math.sin(t) ** 0.92) for t in [i / 40 * math.pi / 2 for i in range(1, 40)]] + [(0, top)]
    hollow = [(0, top - WALL)] + [(r * math.cos(t) ** 0.86, 1.42 + (top - WALL - 1.42) * math.sin(t) ** 0.92) for t in [i / 40 * math.pi / 2 for i in range(39, 0, -1)]] + [(r, 1.42), (r, 1.07)]
    up = lathe("up", [*dome][::-1] + [*hollow][::-1], white, bevel=0.012)
    band = lambda z0, z1: lathe("band", [(r, z0), (R + 0.03, z0), (R + 0.03, z1), (r, z1), (r, z0)], chrome, bevel=0.016)
    if kind == "call-open":
        b0, b1 = band(0.93, 0.995), band(1.005, 1.07)
        on_band(seal(black, "bottom"), z=0.985)
        s1 = on_band(seal(black, "top"), z=1.015)
        coin = lathe("coin", [(0, 0), (0.27, 0), (0.27, 0.06), (0.21, 0.06), (0.20, 0.045), (0, 0.045)], chrome, bevel=0.012)
        coin.matrix_world = Matrix.Translation((-0.02, 0.02, 0.76)) @ Matrix.Rotation(math.radians(20), 4, "X") @ Matrix.Rotation(math.radians(-8), 4, "Y")
        lin2 = lathe("liner2", [(r - 0.004, 1.085), (r - 0.03, 1.10), (r - 0.05, 1.42)] + [((r - 0.05) * math.cos(t) ** 0.86, 1.42 + (top - WALL - 0.03 - 1.42) * math.sin(t) ** 0.92) for t in [i / 30 * math.pi / 2 for i in range(1, 30)]] + [(0, top - WALL - 0.03)], leather)
        # tilted back on a hinge at the right
        hinge = Matrix.Translation((R + 0.02, 0.18, 1.0))
        parent([up, b1, s1, lin2], hinge @ Matrix.Rotation(math.radians(-14), 4, "X") @ Matrix.Rotation(math.radians(62), 4, "Y") @ hinge.inverted())
        pin = lathe("pin", [(0, -0.16), (0.045, -0.16), (0.045, 0.16), (0, 0.16)], chrome, steps=48, bevel=0.012)
        pin.matrix_world = Matrix.Translation((R + 0.035, 0.18, 1.0)) @ Matrix.Rotation(math.radians(90), 4, "X")
    else:
        lathe("band", [(r, 0.93), (R + 0.03, 0.93), (R + 0.03, 1.07), (r, 1.07), (r, 0.93)], chrome, bevel=0.018)
        if missed:
            on_band(seal(black), z=0.80, out=R + 0.005, turn=-24, roll=24)
            crack(up, low)
        else:
            on_band(seal(black))


def crack(*bodies):
    """One clean crack down the front, cut through both halves."""
    pts = [(-0.02, 2.3, 0.004), (0.05, 1.95, 0.012), (-0.05, 1.78, 0.016), (0.07, 1.60, 0.021), (0.0, 1.42, 0.022), (0.10, 1.26, 0.020), (0.05, 1.05, 0.018), (0.13, 0.86, 0.015), (0.08, 0.66, 0.010), (0.13, 0.50, 0.003)]
    bm = bmesh.new()
    ring = [(x - w, z) for x, z, w in pts] + [(x + w, z) for x, z, w in reversed(pts)]
    f = bm.faces.new([bm.verts.new((x, -1.2, z)) for x, z in ring])
    g = bmesh.ops.extrude_face_region(bm, geom=[f])
    bmesh.ops.translate(bm, verts=[v for v in g["geom"] if isinstance(v, bmesh.types.BMVert)], vec=(0, 1.1, 0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("cut")
    bm.to_mesh(me)
    c = bpy.data.objects.new("cut", me)
    bpy.context.scene.collection.objects.link(c)
    c.hide_render = True
    for o in bodies:
        m = o.modifiers.new("crack", "BOOLEAN")
        m.object, m.operation, m.solver = c, "DIFFERENCE", "EXACT"
        o.modifiers.move(len(o.modifiers) - 1, 0)


def studio(mid):
    softbox((3.4, -3.0, 4.2), mid, (2.4, 3.4), 760)
    softbox((-3.6, 0.9, 2.0), mid, (0.5, 3.6), 300)
    softbox((-3.4, -4.4, 1.4), mid, (1.4, 4.0), 26)
    softbox((0.5, 4.0, 3.2), mid, (3.0, 1.0), 160)


# ---------------------------------------------------------------- the trader
def trader():
    black = mat("ceramic", 0.005, 0.06, coat=1.0)
    chrome = mat("chrome", 0.9, 0.05, metal=1)
    # bust: foot, chest, collar, neck, head
    lathe("foot", [(0, 0), (0.80, 0), (0.80, 0.17), (0, 0.17)], black, bevel=0.045, sy=0.82)
    chest = [(0, 0.17), (0.70, 0.17), (0.73, 0.26), (0.84, 0.46), (0.96, 0.64), (1.02, 0.77), (1.00, 0.88), (0.92, 0.98), (0.80, 1.06), (0.68, 1.14), (0.60, 1.21), (0.57, 1.26), (0.52, 1.265), (0.48, 1.22), (0.47, 1.12), (0, 1.12)]
    o = lathe("chest", chest, black, sy=0.76)
    sub = o.modifiers.new("s", "SUBSURF")
    sub.levels = sub.render_levels = 2
    lathe("neck", [(0, 1.0), (0.42, 1.0), (0.42, 1.8), (0, 1.8)], black, bevel=0.02)
    lathe("trim", [(0.985, 0.835), (1.012, 0.835), (1.012, 0.85), (0.985, 0.85), (0.985, 0.835)], chrome, sy=0.76)
    n = 96
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=192, v_segments=96, radius=1)
    p = 2.35
    size = Vector((1.02, 0.98, 0.98))

    def onto(v, lift=0.0):
        """A direction to its point on the head: a rounded box, a little narrower at the chin."""
        k = sum(abs(c) ** p for c in v) ** (-1 / p)
        q = Vector((v.x * k, v.y * k, v.z * k)) * (1 + lift)
        s = 1 - 0.11 * max(0, -q.z) ** 1.5
        return Vector((q.x * size.x * s, q.y * size.y * s, q.z * size.z))

    for v in bm.verts:
        v.co = onto(v.co.normalized())
    me = bpy.data.meshes.new("head")
    bm.to_mesh(me)
    head = bpy.data.objects.new("head", me)
    bpy.context.scene.collection.objects.link(head)
    me.materials.append(black)
    smooth(head)
    # the pulse: one chrome line across the face
    line = [(-44, 0), (-24, 0), (-17, 8), (-9, -13), (1, 21), (10, -10), (16, 0), (40, 0)]
    pts = []
    for (a0, e0), (a1, e1) in zip(line, line[1:]):
        k = max(2, int(abs(a1 - a0) + abs(e1 - e0)))
        pts += [(a0 + (a1 - a0) * i / k, e0 + (e1 - e0) * i / k) for i in range(k)]
    pts.append(line[-1])
    cu = bpy.data.curves.new("pulse", "CURVE")
    cu.dimensions, cu.bevel_depth, cu.bevel_resolution, cu.use_fill_caps = "3D", 0.030, 8, True
    sp = cu.splines.new("POLY")
    sp.points.add(len(pts) - 1)
    for i, (a, e) in enumerate(pts):
        a, e = math.radians(a), math.radians(e + 4)
        v = onto(Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))), 0.004)
        sp.points[i].co = (*v, 1)
    pulse = bpy.data.objects.new("pulse", cu)
    bpy.context.scene.collection.objects.link(pulse)
    cu.materials.append(chrome)
    turn = Matrix.Translation((-0.05, -0.08, 2.42)) @ Matrix.Rotation(math.radians(-24), 4, "Z") @ Matrix.Rotation(math.radians(9), 4, "X")
    head.matrix_world = turn
    pulse.matrix_world = turn


for name in WHAT:
    s = reset()
    if name == "trader":
        trader()
        mid = (0, 0, 1.6)
        softbox((3.4, -3.6, 5.4), (0, 0, 2.3), (2.2, 2.2), 800)
        softbox((-3.8, 1.2, 2.4), mid, (0.4, 4.4), 420)
        softbox((3.8, 1.6, 2.2), mid, (0.3, 3.6), 160)
        softbox((-3.2, -5.4, 1.2), mid, (1.2, 3.4), 60)
        camera((0, -11.5, 2.9), (0, 0, 1.70), 104, (int(PX * 0.62), PX))
    else:
        capsule(name)
        studio((0, 0, 1.05))
        camera((0, -9.2, 4.6), (0.30, 0, 1.20), 100, (PX, PX))
    shoot(name)
