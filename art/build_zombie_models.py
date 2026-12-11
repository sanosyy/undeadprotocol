"""Build Blacksite-7 infected in Blender and export compact web geometry."""
import base64
import json
import math
from pathlib import Path
import struct

import bpy


ROOT = Path(__file__).resolve().parents[1]
# Positions use Three.js coordinates. Blender displays the same model Z-up.
RIG = [
    ('body', -1, (0, .78, 0)), ('head', 0, (.015, 1.51, .045)),
    ('leftArm', 0, (-.293, 1.385, 0)), ('rightArm', 0, (.293, 1.38, .008)),
    ('leftLeg', 0, (-.136, .765, 0)), ('rightLeg', 0, (.136, .765, 0)),
    ('leftElbow', 2, (-.343, 1.115, .019)), ('rightElbow', 3, (.34, 1.11, .029)),
    ('leftKnee', 4, (-.146, .408, -.015)), ('rightKnee', 5, (.152, .415, .008)),
]
PALETTE = {
    # Base colors multiply with skin/uniform tint in the game.
    'skin': (0, 0xcacbbc), 'cheek': (0, 0xa7a89b), 'bone': (0, 0xe7dfb9),
    'cloth': (1, 0xbcbcbc), 'hem': (1, 0x767c80), 'fold': (1, 0xa7a9a5),
    'boot': (2, 0x242a30), 'sole': (2, 0x141a20), 'strap': (2, 0x36302b),
    'mouth': (2, 0x3c2927), 'socket': (2, 0x665245), 'scar': (2, 0x705149), 'metal': (2, 0x505f65),
    'plate': (2, 0x455561), 'edge': (2, 0x748e94), 'id': (2, 0xdec89e),
    'warning': (2, 0xd8813d), 'lens': (3, 0xffb75b),
}
MATERIALS = {}
PARTS = {'base': [], 'armored': [], 'exploder': [], 'boss': [], 'crawler': []}


def blender_point(v):
    return v[0], -v[2], v[1]


def material(name):
    if name not in MATERIALS:
        mat = bpy.data.materials.get('UP Infected | ' + name) or bpy.data.materials.new('UP Infected | ' + name)
        mat['undead_palette'] = name
        slot, rgb = PALETTE[name]
        values = [((rgb >> shift) & 255) / 255 for shift in (16, 8, 0)]
        if slot in (0, 1):
            tint = (.64, .68, .52) if slot == 0 else (.33, .47, .49)
            values = [value * color for value, color in zip(values, tint)]
        mat.diffuse_color = (*values, 1)
        MATERIALS[name] = mat
    return MATERIALS[name]


def mesh(name, verts, faces, tones, bone, variant):
    data = bpy.data.meshes.new(name)
    data.from_pydata([blender_point(v) for v in verts], [], faces)
    obj = bpy.data.objects.new(name, data)
    COLLECTION.objects.link(obj)
    for tone in dict.fromkeys(tones):
        data.materials.append(material(tone))
    for face, tone in zip(data.polygons, tones):
        face.material_index = data.materials.find(MATERIALS[tone].name)
    obj['bone'] = RIG[bone][0]
    PARTS[variant].append((obj, bone))
    return obj


def loft(name, rings, tone, bone=0, *, count=8, accent=None, variant='base'):
    """Each ring is (x, y, z, half-width, half-depth), ordered bottom to top."""
    verts, faces, tones = [], [], []
    for x, y, z, wx, depth in rings:
        for i in range(count):
            angle = math.tau * (i + .5) / count
            verts.append((x + math.cos(angle) * wx, y, z + math.sin(angle) * depth))
    faces.append(tuple(range(count)))
    tones.append(tone)
    for layer in range(len(rings) - 1):
        lo = layer * count
        for i in range(count):
            j = (i + 1) % count
            faces.append((lo + i, lo + i + count, lo + j + count, lo + j))
            tones.append(accent(layer, i) if accent else tone)
    end = len(verts) - count
    faces.append(tuple(reversed(range(end, len(verts)))))
    tones.append(tone)
    return mesh(name, verts, faces, tones, bone, variant)


def piece(name, center, size, tone, bone=0, *, variant='base', taper=.8):
    x, y, z = center
    w, h, d = (extent / 2 for extent in size)
    rings = [(x, y-h, z, w*taper, d*taper), (x, y+h, z, w, d)]
    if h > .048:
        rings[1:1] = [(x, y+h*.5, z, w*1.07, d*1.07)]
    return loft(name, rings, tone, bone, variant=variant)


def model():
    loft('Torn coveralls', [(-.025,.665,-.006,.214,.117), (-.015,.76,0,.249,.15),
        (-.025,.98,-.025,.23,.136), (.008,1.18,.023,.276,.169),
        (.017,1.345,.026,.322,.164), (.022,1.432,.023,.187,.132)], 'cloth',
        accent=lambda layer, face: 'hem' if layer == 0 else 'fold' if (layer + face) % 5 == 0 else 'cloth')
    loft('Belt', [(-.018,.805,.003,.25,.151), (-.014,.854,.004,.25,.153)], 'strap')
    piece('Buckle', (.035,.83,.15), (.08,.05,.032), 'metal')
    piece('Breast pocket', (-.128,1.19,.176), (.151,.138,.048), 'fold')
    piece('Blacksite ID plate', (.154,1.264,.169), (.11,.069,.046), 'id')
    mesh('Split coverall seam', [(-.168,.927,.139), (-.107,.998,.144), (-.09,.978,.15),
        (-.021,1.024,.16), (-.073,.95,.146), (-.112,.958,.147)],
        [(0,2,1), (0,5,2), (2,4,3), (2,5,4)], ['hem']*4, 0, 'base')
    loft('Collar', [(.017,1.366,.033,.145,.137), (.01,1.465,.029,.105,.105)], 'hem')
    loft('Neck', [(.013,1.39,.022,.092,.089), (.023,1.542,.039,.084,.095)], 'cheek', 1)
    loft('Sculpted skull', [(.035,1.465,.08,.065,.075), (.028,1.506,.07,.097,.094),
        (.018,1.562,.06,.122,.105), (.006,1.634,.05,.138,.113),
        (.003,1.708,.033,.129,.114), (-.01,1.771,.016,.112,.098),
        (-.019,1.795,.003,.065,.075)], 'skin', 1,
        accent=lambda layer, face: 'cheek' if layer < 2 or (layer + face) % 5 == 0 else 'skin')
    for sign, label in ((-1, 'Left'), (1, 'Right')):
        piece(label + ' sunken socket', (sign*.059,1.644,.146), (.062,.032,.028), 'socket', 1)
        piece(label + ' ember eye', (sign*.061,1.643,.162), (.026,.011,.011), 'lens', 1)
        piece(label + ' brow ridge', (sign*.063,1.664,.148), (.079,.022,.033), 'cheek', 1)
        piece(label + ' cheek ridge', (sign*.081,1.587,.145), (.058,.027,.043), 'cheek', 1)
        piece(label + ' ear', (sign*.12,1.62,.025), (.048,.072,.045), 'cheek', 1)
    piece('Nose bridge', (.009,1.608,.155), (.038,.078,.058), 'bone', 1)
    piece('Mouth', (.025,1.545,.155), (.093,.026,.026), 'mouth', 1)
    piece('Teeth', (.016,1.552,.166), (.042,.009,.008), 'bone', 1)
    mesh('Forehead scar', [(-.082,1.735,.119), (-.07,1.732,.122), (-.049,1.692,.15),
        (-.063,1.695,.149), (-.056,1.67,.152)], [(0,3,1), (1,3,2), (3,4,2)], ['scar']*3, 1, 'base')

    for sign, label, arm, elbow, leg, knee in [(-1, 'Left', 2, 6, 4, 8), (1, 'Right', 3, 7, 5, 9)]:
        ax, ay, az = RIG[arm][2]
        ex, ey, ez = RIG[elbow][2]
        lx, ly, lz = RIG[leg][2]
        kx, ky, kz = RIG[knee][2]
        loft(label+' sleeve', [(ex,ey-.035,ez,.074,.071), (ex,ey+.075,ez,.084,.088),
            (ax,ay-.066,az,.118,.115), (ax,ay+.064,az,.086,.089)], 'cloth', arm,
            accent=lambda layer, face: 'hem' if layer == 0 or face == 6 else 'cloth')
        loft(label+' forearm', [(ex+sign*.012,ey-.245,ez+.019,.054,.048),
            (ex+sign*.017,ey-.129,ez+.004,.068,.055), (ex,ey+.026,ez,.076,.066)], 'skin', elbow,
            accent=lambda layer, face: 'cheek' if face in (2, 5) else 'skin')
        piece(label+' palm', (ex+sign*.012,ey-.268,ez+.018), (.133,.113,.09), 'skin', elbow)
        for i in range(3):
            piece(label+' curled fingers', (ex+(i-1)*.034+sign*.012,ey-.322+abs(i-1)*.009,ez+.047),
                (.035,.066,.052), 'cheek' if i == 2 else 'skin', elbow, taper=.64)
        loft(label+' thigh', [(kx,ky-.043,kz,.093,.094), (lx,ly-.156,lz,.106,.13),
            (lx,ly+.041,lz,.132,.129)], 'cloth', leg,
            accent=lambda layer, face: 'hem' if face in (2, 5) else 'cloth')
        loft(label+' shin', [(kx, .125,kz,.076,.076), (kx,.249,kz,.083,.086),
            (kx,ky+.049,kz,.095,.099)], 'fold', knee)
        loft(label+' service boot', [(kx,.027,kz+.044,.11,.169), (kx,.061,kz+.046,.11,.17),
            (kx,.112,kz+.05,.1,.156), (kx,.192,kz-.007,.089,.09)], 'boot', knee,
            accent=lambda layer, face: 'sole' if layer == 0 else 'boot')

    for variant in ('armored', 'boss'):
        for sign, arm in ((-1, 2), (1, 3)):
            piece('Shoulder shell', (sign*.337,1.375,.026), (.277,.24,.253), 'plate', arm, variant=variant)
            piece('Riveted shoulder trim', (sign*.361,1.414,.146), (.174,.072,.039), 'edge', arm, variant=variant)
        piece('Ceramic chest shield', (0,1.163,.168), (.48,.42,.12), 'plate', variant=variant)
        piece('Lower plate lip', (0,1.025,.229), (.398,.074,.033), 'edge', variant=variant)
    loft('Response helmet', [(.004,1.687,.012,.162,.124), (.003,1.743,.012,.167,.139),
        (-.012,1.805,.004,.139,.123), (-.018,1.839,-.004,.077,.079)],
        'plate', 1, variant='armored', accent=lambda layer, face: 'edge' if layer == 0 else 'plate')
    piece('Containment respirator', (.024,1.524,.152), (.218,.121,.138), 'metal', 1, variant='boss')
    for sign in (-1, 1):
        piece('Scrubber intake', (sign*.103,1.539,.197), (.096,.081,.1), 'lens', 1, variant='boss')
        piece('Pressure vessel', (sign*.154,1.177,-.154), (.21,.495,.205), 'metal', variant='boss')
        piece('Vessel stripe', (sign*.154,1.258,-.237), (.157,.063,.039), 'warning', variant='boss')
    piece('Containment display', (0,1.265,.248), (.195,.077,.044), 'lens', variant='boss')
    piece('Volatile canister', (.003,1.126,.191), (.291,.291,.148), 'warning', variant='exploder')
    piece('Volatile indicator', (.003,1.15,.268), (.19,.079,.048), 'lens', variant='exploder')
    piece('Crawler wrist wrap', (-.344,1.013,.02), (.154,.126,.121), 'hem', 6, variant='crawler')
    piece('Crawler torn shoulder', (.308,1.390,.025), (.239,.173,.244), 'cheek', 3, variant='crawler')
    piece('Crawler knee patch', (.154,.403,.096), (.171,.143,.059), 'strap', 9, variant='crawler')


def export_section(parts):
    vertices, indices, existing = bytearray(), bytearray(), {}
    for obj, bone in parts:
        mesh_data = obj.data
        mesh_data.calc_loop_triangles()
        for tri in mesh_data.loop_triangles:
            material_slot = mesh_data.polygons[tri.polygon_index].material_index
            slot, rgb = PALETTE[mesh_data.materials[material_slot]['undead_palette']]
            n = tri.normal
            for i in tri.vertices:
                v = mesh_data.vertices[i].co
                packed = struct.pack('<3h3b5B', round(v.x*1000), round(v.z*1000), round(-v.y*1000),
                    round(n.x*127), round(n.z*127), round(-n.y*127),
                    rgb >> 16, (rgb >> 8) & 255, rgb & 255, bone, slot)
                if packed not in existing:
                    existing[packed] = len(existing)
                    vertices.extend(packed)
                indices.extend(struct.pack('<H', existing[packed]))
    encode = lambda data: base64.b64encode(data).decode('ascii')
    print(f'{len(existing)} vertices, {len(indices) // 6} triangles')
    return [encode(vertices), encode(indices)]


COLLECTION = bpy.data.collections.get('UP Infected Source')
if COLLECTION is None:
    COLLECTION = bpy.data.collections.new('UP Infected Source')
    bpy.context.scene.collection.children.link(COLLECTION)
for obj in list(COLLECTION.objects):
    bpy.data.objects.remove(obj, do_unlink=True)
model()
asset = {name: export_section(parts) for name, parts in PARTS.items()}
asset['rig'] = RIG
with (ROOT / 'js/zombie-model-data.js').open('w', encoding='ascii', newline='\n') as output:
    output.write('/* Generated by art/build_zombie_models.py in Blender. */\nUP.ZombieModelData = {\n')
    output.write(',\n'.join(f'  {name}: {json.dumps(value, separators=(",", ":"))}' for name, value in asset.items()))
    output.write('\n};\n')
