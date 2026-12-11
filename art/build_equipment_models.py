"""Author Blacksite-7's equipment in Blender and export the browser's rigid parts."""
import base64
import json
import math
from pathlib import Path
import struct

import bmesh
import bpy


ROOT = Path(__file__).resolve().parents[1]
COLLECTION_NAME = 'UP Equipment Source'
PALETTE = {
    'polymer': 0x293035, 'edge': 0x657580, 'metal': 0x454E54, 'black': 0x151B20,
    'sand': 0xA19373, 'ceramic': 0xA8B1AF, 'bronze': 0x956248, 'wood': 0x693D28,
    'sage': 0x74846E, 'marine': 0x496D73, 'hazard': 0xC78F3C, 'red': 0x9C4B39,
    'glass': 0x41618C, 'trim': 0xD0D4CC, 'bright': 0xFFFFFF, 'violet': 0x8068A4,
    'cream': 0xD0C19B, 'rust': 0xBD6042, 'teal': 0x61A5A3,
}
BARE_METAL = {'edge','metal','bronze','trim'}


def blender_point(x, y, z):
    return (x, -z, y)


def material(name):
    label = 'UP Equipment | ' + name
    mat = bpy.data.materials.get(label) or bpy.data.materials.new(label)
    mat['equipment_palette'] = name
    value = PALETTE[name]
    mat.diffuse_color = (*((value >> shift & 255) / 255 for shift in (16, 8, 0)), 1)
    return mat


class Part:
    def __init__(self, asset, name, pivot):
        self.label = f'{asset} | {name}'
        self.pivot = pivot
        self.objects = []

    def mesh(self, name, points, faces, tone, smooth=False):
        label = self.label + ' | ' + name
        data = bpy.data.meshes.new(label)
        data.from_pydata([blender_point(*p) for p in points], [], faces)
        # All parts are closed volumes. Recalculate after mirroring or extrusion.
        bm = bmesh.new()
        bm.from_mesh(data)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(data)
        bm.free()
        obj = bpy.data.objects.new(label, data)
        COLLECTION.objects.link(obj)
        data.materials.append(material(tone))
        if smooth:
            for face in data.polygons:
                face.use_smooth = len(face.vertices) == 4
        self.objects.append(obj)

    def softened(self, name, center, size, tone, radius, segments=3):
        """Apply Blender's bevel to a rectangular blank and bake the sculpted edges."""
        x,y,z = center
        a,b,c = (n/2 for n in size)
        corners = [(x+u*a,y+v*b,z+w*c) for u,v,w in
                   [(-1,-1,-1),(1,-1,-1),(1,1,-1),(-1,1,-1),(-1,-1,1),(1,-1,1),(1,1,1),(-1,1,1)]]
        self.mesh(name,corners,[(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],tone)
        obj = self.objects[-1]
        bevel = obj.modifiers.new('Rounded cast edges','BEVEL')
        bevel.width,bevel.segments = radius,segments
        bevel.harden_normals = True
        normal = obj.modifiers.new('Weighted surfaces','WEIGHTED_NORMAL')
        normal.keep_sharp = True
        bpy.context.view_layer.update()
        evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        raw = obj.data
        obj.data = bpy.data.meshes.new_from_object(evaluated)
        obj.modifiers.clear()
        if raw.users == 0:
            bpy.data.meshes.remove(raw)

    def box(self, name, center, size, tone, bevel=.12):
        x, y, z = center
        sx, sy, sz = (n/2 for n in size)
        cut = min(sx, sz)*bevel
        ring = [(-sx+cut,-sz), (sx-cut,-sz), (sx,-sz+cut), (sx,sz-cut),
                (sx-cut,sz), (-sx+cut,sz), (-sx,sz-cut), (-sx,-sz+cut)]
        points = [(x+u,y+dy,z+v) for dy in (-sy,sy) for u,v in ring]
        faces = [tuple(range(8)), tuple(reversed(range(8,16)))]
        faces += [(i,i+8,(i+1)%8+8,(i+1)%8) for i in range(8)]
        self.mesh(name, points, faces, tone)

    def side(self, name, outline, width, tone, x=0, chamfer=.13):
        """Extrude an angular y/z silhouette with narrow beveled side edges."""
        yc = sum(y for y,z in outline)/len(outline)
        zc = sum(z for y,z in outline)/len(outline)
        n = len(outline)
        points = [(x+width*ox, yc+(y-yc)*scale, zc+(z-zc)*scale)
                  for ox,scale in [(-.5,1-chamfer),(-.36,1),(.36,1),(.5,1-chamfer)] for y,z in outline]
        faces = [tuple(range(n)), tuple(reversed(range(3*n,4*n)))]
        faces += [(r*n+i,(r+1)*n+i,(r+1)*n+(i+1)%n,r*n+(i+1)%n) for r in range(3) for i in range(n)]
        self.mesh(name, points, faces, tone)

    def tube(self, name, center, rings, tone, axis='z', sides=8, hollow=False, smooth=False):
        x,y,z = center
        points = []
        for axial,r in rings:
            for i in range(sides):
                a = math.tau*(i+.5)/sides
                u,v = math.cos(a)*r, math.sin(a)*r
                points.append((x+axial,y+u,z+v) if axis == 'x' else
                              (x+u,y+axial,z+v) if axis == 'y' else (x+u,y+v,z+axial))
        faces = [] if hollow else [tuple(range(sides)), tuple(reversed(range(len(points)-sides,len(points))))]
        for layer in range(len(rings) if hollow else len(rings)-1):
            a = layer*sides
            b = (layer+1)%len(rings)*sides
            faces += [(a+i,b+i,b+(i+1)%sides,a+(i+1)%sides) for i in range(sides)]
        self.mesh(name, points, faces, tone, smooth)

    def export(self, make_lod=False):
        vertices, indices, existing = bytearray(), bytearray(), {}
        reduced = bytearray()
        px, py, pz = self.pivot
        for obj in self.objects:
            detail = make_lod and any(word in obj.name.lower().split(' | ')[-1] for word in
                                     ('band','screw','fastener','tooth','rib','port','relief','marker','inset','seam','strip','recess'))
            mesh = obj.data
            mesh.calc_loop_triangles()
            color = list(PALETTE).index(mesh.materials[0]['equipment_palette'])
            for tri in mesh.loop_triangles:
                for index, loop in zip(tri.vertices, tri.loops):
                    n = mesh.corner_normals[loop].vector
                    v = mesh.vertices[index].co
                    entry = struct.pack('<3h3bB', round((v.x-px)*2000), round((v.z-py)*2000), round((-v.y-pz)*2000),
                                      round(n.x*127), round(n.z*127), round(-n.y*127), color)
                    if entry not in existing:
                        existing[entry] = len(existing)
                        vertices.extend(entry)
                    reference = struct.pack('<H', existing[entry])
                    indices.extend(reference)
                    if make_lod and not detail:
                        reduced.extend(reference)
        data = [self.pivot, base64.b64encode(vertices).decode(), base64.b64encode(indices).decode()]
        lod = base64.b64encode(reduced).decode() if 0 < len(reduced) < len(indices)*.94 else None
        return data, lod


class Model:
    def __init__(self, name, **meta):
        self.name, self.meta = name, meta
        self.parts = {}

    def part(self, name, pivot=(0,0,0)):
        part = Part(self.name, name, pivot)
        self.parts[name] = part
        return part

    def export(self):
        parts = {name: part.export(name == 'body' and self.meta.get('polished')) for name, part in self.parts.items()}
        data = {**self.meta, 'parts': {name: geometry for name,(geometry,_) in parts.items()}}
        if parts['body'][1]:
            data['bodyLod'] = parts['body'][1]
        return data


def muzzle(body, front, y, size, accents='edge'):
    body.tube('Recessed muzzle', (0,y,front), [(0,size*.61),(0,size),(.022,size),(.03,size*.89),(.03,size*.61)],
              accents, hollow=True)
    body.tube('Deep shadow', (0,y,front+.024), [(0,size*.62),(.003,size*.62)], 'black')


def handgun():
    gun = Model('m1911', muzzle=[0,.035,-.243], sight=.072, motion='slide', polished=True,
                mark=['B7 / SIDEARM',.064,.015,-.033,.029,-.062])
    body = gun.part('body')
    body.side('Lower frame', [(.018,-.215),(.024,.112),(-.041,.10),(-.034,.02),(-.02,-.16)], .052, 'polymer')
    body.side('Grip contour', [(-.012,.078),(-.143,.142),(-.161,.076),(-.059,.023)], .065, 'wood',chamfer=.21)
    for side in (-1,1):
        x=side*.032
        body.side('Checkered grip panel',[(-.054,.064),(-.127,.092),(-.137,.122),(-.053,.101)],.006,'bronze',x=x,chamfer=.20)
        for y,z in [(-.071,.096),(-.119,.11)]:
            body.tube('Recessed screw',(x,y,z),[(-.004,.006),(.004,.006)],'black',axis='x',sides=10,smooth=True)
    body.box('Front of trigger loop', (0,-.039,-.092),(.021,.053,.018),'polymer')
    body.box('Foot of trigger loop', (0,-.063,-.055),(.021,.014,.09),'polymer')
    muzzle(body, -.243, .035, .018, 'metal')
    slide = gun.part('action')
    slide.side('Sculpted slide', [(.021,-.228),(.054,-.228),(.068,-.16),(.066,.10),(.049,.117),(.024,.10)], .062, 'bronze', chamfer=.09)
    slide.box('Recess on slide', (.031,.049,-.048),(.006,.023,.074),'black')
    slide.box('Copper slide badge', (-.032,.045,-.099),(.006,.013,.067),'cream')
    for i in range(4):
        slide.box('Chevrons', (0,.058,.025+i*.016),(.063,.01,.005),'polymer')
    for i in range(3):
        slide.box('Front slide relief',(0,.052,-.18-i*.012),(.061,.008,.005),'metal')
    slide.box('Front sight', (0,.074,-.186),(.009,.016,.018),'edge')
    slide.box('Rear sight', (0,.072,.079),(.033,.014,.02),'black')
    mag = gun.part('mag', (0,-.138,.107))
    mag.side('Magazine', [(-.046,.046),(-.14,.079),(-.157,.135),(-.043,.084)], .039, 'metal')
    mag.box('Base of magazine', (0,-.157,.111),(.059,.022,.061),'black')
    return gun


def prototype_ranger():
    gun = Model('ranger', muzzle=[0,.028,-.646], sight=.087, motion='bolt', polished=True,
                mark=['B7 / RANGER',.078,.020,-.046,.019,-.053])
    body = gun.part('body')
    action = gun.part('action',(.041,.038,-.092))
    magazine = gun.part('mag',(0,-.056,-.139))
    body.side('Forged upper', [(.019,-.354),(.052,-.339),(.067,-.219),(.067,.111),(.040,.147),(-.005,.093)],
              .087,'metal',chamfer=.10)
    body.side('Polymer lower receiver', [(-.053,-.235),(-.069,-.183),(-.057,-.076),(-.023,.011),
              (-.029,.087),(.014,.131),(.022,-.292),(-.025,-.295)],.081,'polymer',chamfer=.10)
    body.softened('Raised side guard',(0,.016,-.118),(.082,.041,.209),'edge',.006)
    for side in (-1,1):
        x = side*.044
        body.softened('Receiver ejection recess',(x,.044,-.097),(.012,.025,.085),'black',.004)
        body.tube('Receiver pin',(x,.013,-.198),[(-.007,.007),(.007,.007)],'edge',axis='x',sides=12,smooth=True)
        body.tube('Front pivot cap',(x,-.017,-.255),[(-.007,.009),(.007,.009)],'metal',axis='x',sides=12,smooth=True)
        body.softened('Safety lever',(x,-.025,.024),(.018,.011,.039),'edge',.003)
    body.side('Handguard main extrusion', [(-.044,-.538),(.023,-.552),(.061,-.525),(.066,-.228),(-.047,-.229)],
              .081,'sand',chamfer=.16)
    for i in range(5):
        z = -.465+i*.050
        for side in (-1,1):
            x = side*.038
            body.softened('Cooling slot',(x,.011,z),(.009,.016,.031),'black',.003,2)
        body.softened('Split lower handguard rail',(0,-.041,z),(.035,.017,.034),'polymer',.004,2)
    body.softened('Continuous rail bed',(0,.062,-.236),(.043,.020,.626),'metal',.004,2)
    for i in range(18):
        body.box('Rail tooth',(0,.073,-.506+i*.03),(.049,.009,.013),'edge',bevel=.29)
    body.tube('Barrel jacket',(0,.028,-.585),[(-.065,.012),(-.022,.012),(.018,.019),(.06,.019)],'edge',sides=16,smooth=True)
    body.tube('Muzzle shroud',(0,.028,-.626),[(-.020,.016),(-.015,.022),(.009,.022),(.027,.016),(.027,.011),(-.020,.011)],
              'metal',sides=16,hollow=True,smooth=True)
    for z in (-.609,-.627):
        body.box('Shroud port',(0,.046,z),(.031,.008,.007),'black')
    body.side('Swept grip', [(-.011,.03),(-.031,.085),(-.139,.129),(-.154,.104),(-.153,.062),(-.072,.038),(-.055,.013)],
              .054,'polymer',chamfer=.22)
    for i in range(4):
        body.softened('Grip band',(0,-.076-i*.018,.069+i*.006),(.056,.009,.047),'black',.003,2)
    body.side('Loop guard', [(-.035,-.15),(-.079,-.134),(-.094,-.074),(-.069,.019),(-.057,.041),(-.057,.01),
              (-.074,-.073),(-.072,-.107),(-.042,-.133)],.024,'metal',chamfer=.18)
    body.side('Overswept trigger',[(-.026,-.067),(-.052,-.071),(-.069,-.043),(-.067,-.035),(-.044,-.049)],.013,'edge')
    body.tube('Stock spine',(0,.032,.165),[(-.085,.024),(.013,.024),(.042,.029),(.112,.024)],'metal',sides=14,smooth=True)
    body.side('Floating stock shell',[(.011,.188),(.051,.211),(.048,.334),(-.021,.333),(-.057,.308),(-.027,.253)], .067,'sand')
    body.side('Lower butt brace',[(-.008,.177),(-.038,.195),(-.087,.328),(-.058,.337),(-.019,.232)],.045,'polymer')
    body.softened('Rubber butt cap',(0,-.015,.345),(.071,.151,.033),'black',.010)
    body.tube('Rear aperture', (0,.089,.014), [(-.009,.016),(.009,.016),(.009,.008),(-.009,.008)],
              'polymer',sides=12,hollow=True,smooth=True)
    body.softened('Front post',(0,.088,-.49),(.012,.026,.022),'edge',.003)
    action.tube('Charging latch',(.044,.048,-.091),[(-.02,.012),(.013,.012),(.025,.01)],'edge',axis='x',sides=14,smooth=True)
    action.softened('Receiver insert',(.018,.043,-.122),(.056,.019,.094),'metal',.004)
    magazine.side('Curved magazine', [(-.041,-.178),(-.05,-.101),(-.111,-.103),(-.217,-.137),
                  (-.226,-.20),(-.149,-.191)],.052,'polymer',chamfer=.17)
    for z in (-.132,-.16,-.183):
        magazine.side('Recessed magazine rib',[(-.076,z+.009),(-.081,z-.004),(-.181,z-.014),(-.193,z-.024)],.055,'metal')
    magazine.softened('Magazine shoe',(0,-.22,-.169),(.067,.023,.079),'black',.006)
    return gun


RIFLE = {
    # front, shroud end, painted alloy, furniture, magazine style, sight, motion
    'smg': (-.458,-.365,'marine','polymer','long',.069,'bolt'),
    'shotgun': (-.56,-.427,'bronze','wood',None,.058,'pump'),
    'dmr': (-.688,-.50,'sage','polymer','straight',.105,'bolt'),
    'ak': (-.618,-.42,'metal','wood','curve',.066,'bolt'),
    'sniper': (-.812,-.51,'ceramic','polymer','short',.125,'lever'),
    'lmg': (-.70,-.505,'metal','hazard','drum',.072,'bolt'),
    'sentinel': (-.527,-.399,'violet','polymer','short',.074,'bolt'),
}


def long_gun(name, spec):
    front, shroud, paint, furniture, cartridge, sight, motion = spec
    compact = name == 'smg'
    heavy = name in ('sniper','lmg')
    w = .084 if heavy else .064
    barrel_y = .015 if name != 'shotgun' else .027
    gun = Model(name, muzzle=[0,barrel_y,front], sight=sight, motion=motion, polished=True,
                mark=['B7 / '+name.upper(),.071,.017,-w*.522,.037,-.077])
    body = gun.part('body')
    body.side('Cast receiver', [(-.038,-.282),(.03,-.295),(.054,-.222),(.054,.057),(.025,.125),(-.038,.091)], w,paint)
    marking = {'ranger':'cream','smg':'teal','shotgun':'rust','dmr':'cream','ak':'bronze',
               'sniper':'marine','lmg':'hazard','sentinel':'violet'}[name]
    for side in (-1, 1):
        x = side*w*.505
        body.side('Painted sideplate',[(.012,-.176),(.034,-.148),(.029,-.05),(.009,-.06)],.007,marking,x=x)
        for z in (-.187,-.039):
            body.tube('Panel fastener',(x,.013,z),[(-.004,.007),(.004,.007)],'edge',axis='x',sides=10,smooth=True)
    body.side('Lower frame', [(-.071,-.136),(-.033,-.254),(-.019,.079),(-.054,.074)],w*.86,'polymer')
    body.side('Palm grip', [(-.049,.019),(-.151,.068),(-.163,.121),(-.05,.067)],.051,'polymer')
    body.box('Grip insert', (0,-.126,.098),(.057,.033,.037),furniture)
    body.box('Trigger loop', (0,-.071,-.022),(.023,.014,.085),'black')
    body.box('Trigger loop post', (0,-.050,-.061),(.023,.036,.014),'black')
    butt = .246 if compact else .345 if heavy else .308
    body.side('Stock spine', [(.033,.08),(.047,butt-.049),(.029,butt),(-.022,butt),(-.008,butt-.078),(.001,.13)],.057,furniture)
    if compact or name in ('ranger','sniper'):
        body.side('Heel brace', [(-.017,.135),(-.072,butt),(-.047,butt),(.008,.139)],.044,'metal')
    else:
        body.side('Stock insert', [(-.005,.124),(-.075,butt-.017),(-.07,butt),(.006,butt-.008),(.014,butt-.045)],.055,furniture)
    body.softened('Recoil pad', (0,-.026,butt),(.065,.108,.027),'black',.008)
    midpoint = (front-.218)/2
    body.tube('Barrel silhouette', (0,barrel_y,midpoint), [((front+.022)-midpoint,.014 if heavy else .012),(-.218-midpoint,.017)],'metal',sides=14,smooth=True)
    muzzle(body,front,barrel_y,.032 if heavy else .022,'edge')
    if motion == 'pump':
        body.tube('Guide silhouette', (0,-.033,-.329), [(-.17,.013),(.132,.016)],'edge')
        pump = gun.part('action')
        pump.side('Ribbed foregrip', [(-.058,shroud+.014),(.001,shroud),(.004,-.268),(-.052,-.257)],.079,'wood')
        for i in range(6):
            pump.softened('Grip bands', (0,-.025,shroud+.018+i*.022),(.084,.049,.009),'bronze',.003,2)
        rounds = gun.part('load',(.046,-.072,-.125))
        rounds.tube('Shell prop', (.046,-.072,-.125), [(-.027,.013),(.014,.013),(.025,.01)],'red')
        rounds.tube('Shell band', (.046,-.072,-.104), [(-.005,.013),(.005,.013)],'hazard')
    else:
        body.side('Vented forward shroud', [(-.053,shroud+.015),(.035,shroud),(.051,-.23),(-.044,-.217)],w*.92, furniture if name == 'ak' else paint)
        for i in range(4):
            body.softened('Vent inset', (0,.013,shroud+.026+i*.028),(w*.95,.018,.012),'black',.003,2)
        action = gun.part('action',(.038,.018,-.008))
        action.box('Moving cover', (.015,.037,-.105),(.069,.032,.136),'edge')
        action.box('Side latch', (.047,.021,-.008),(.034,.02,.027),'edge')
        if motion == 'lever':
            action.tube('Large latch knob', (.064,.021,-.006),[(0,.017),(.016,.013)],'black',axis='x')
    if name in ('dmr','sniper'):
        scope = .105 if name == 'dmr' else .125
        body.box('Optic mount', (0,.066,-.104),(.052,.039,.137),'black')
        body.tube('Optic body',(0,scope,-.095),[(-.14,.034),(-.1,.032),(-.065,.023),(.046,.023),(.067,.032),(.101,.032)],'polymer',sides=18,smooth=True)
        body.tube('Optic lens', (0,scope,-.095),[(-.141,.022),(-.14,.027)],'glass',sides=16,smooth=True)
        body.tube('Optic adjustment',(0,scope+.026,-.092),[(-.006,.021),(.017,.021),(.020,.018)],'edge',axis='y',sides=14,smooth=True)
    else:
        body.box('Front post', (0,sight-.008,shroud+.021),(.017,.038,.025),'edge')
        body.box('Rear notch', (0,sight-.008,.027),(.039,.023,.025),'black')
    if name == 'lmg':
        body.side('Carry loop',[(.044,-.182),(.092,-.156),(.103,-.027),(.082,.016),(.065,-.022),(.076,-.135),(.038,-.15)],.027,'hazard')
        body.box('Folded supports', (0,-.063,-.437),(.105,.017,.137),'black')
        body.softened('Belt-feed casing',(-.043,-.013,-.163),(.039,.099,.176),'hazard',.014)
    elif name == 'ak':
        body.tube('Rounded receiver cover',(0,.039,-.078),[(-.182,.032),(-.154,.034),(.099,.031),(.139,.021)],'metal',sides=12,smooth=True)
        body.side('Long selector lever',[(.003,.049),(.015,.06),(.025,-.064),(.014,-.094),(-.003,-.083)],.012,'black',x=-w*.57)
    elif name == 'smg':
        body.softened('Telescopic cheek pad',(0,.015,.205),(.061,.048,.109),'marine',.013)
        body.softened('Side sling bracket',(-.04,.023,.087),(.024,.038,.062),'edge',.008)
    elif name == 'sniper':
        body.softened('Sliding cheek riser',(0,.058,.231),(.052,.051,.132),'polymer',.018)
        for x in (-.032,.032):
            body.side('Fold flat brace',[(-.031,-.466),(-.057,-.412),(-.095,-.288),(-.058,-.322)],.024,'metal',x=x)
    elif name == 'dmr':
        body.tube('Secondary optic knob',(-.029,.107,-.095),[(-.021,.014),(0,.017),(.009,.017)],'edge',axis='x',sides=12,smooth=True)
        body.softened('Cheek pad',(0,.044,.222),(.053,.037,.123),'black',.013)
    elif name == 'sentinel':
        body.softened('Burst control panel',(-.036,.019,-.114),(.029,.043,.097),'violet',.009)
        for i in range(3):
            body.softened('Burst mode marker',(-.052,.024,-.143+i*.017),(.007,.017,.008),'cream',.002)

    if cartridge:
        if cartridge == 'drum':
            mag = gun.part('mag', (0,-.112,-.132))
            mag.tube('Round magazine', (0,-.112,-.132), [(-.043,.055),(-.033,.079),(.032,.079),(.046,.065)],'polymer',sides=10)
            mag.tube('Drum face', (0,-.112,-.132), [(.046,.047),(.051,.042)],'hazard',sides=10)
        else:
            length = {'long':.21,'straight':.137,'curve':.153,'short':.093}[cartridge]
            end_z = -.16 if cartridge == 'curve' else -.123
            mag = gun.part('mag', (0,-.06,-.119))
            mag.side('Magazine shell', [(-.052,-.158),(-.053,-.083),(-.058-length,end_z+.045),
                (-.06-length,end_z-.041),(-.075-length*.38,-.178)],.051,'metal')
            mag.softened('Magazine bumper', (0,-.059-length,end_z),(.065,.019,.085),'black',.005)
            for offset in (-.024,.003,.025):
                mag.box('Magazine relief',(0,-.071-length*.55,end_z+offset),(.054,.062,.005),'polymer')
    return gun


def energy(name):
    ray = name == 'raygun'
    arc = name == 'arc'
    lobber = name == 'mortar'
    launch = name == 'launcher' or lobber
    front, center_y, size = {'raygun':(-.413,.025,.032),'plasma':(-.565,.017,.035),
        'launcher':(-.697,.034,.063),'arc':(-.521,.028,.051),'mortar':(-.581,.046,.075)}[name]
    gun = Model(name,muzzle=[0,center_y,front], sight=.086 if launch else .072, motion='charge', polished=True,
                mark=['B7 / '+name.upper(),.083,.017,-.061 if launch else -.05,.015,-.096])
    body = gun.part('body')
    metal = 'red' if ray else 'violet' if arc else 'rust' if lobber else 'sage' if launch else 'marine'
    body.side('Experimental housing', [(-.064,-.252),(.053,-.212),(.068,-.052),(.049,.122),(-.032,.111)],.116 if launch else .095,metal)
    for side in (-1,1):
        x=side*(.053 if launch else .043)
        body.side('Ceramic containment spine',[(.012,-.265),(.063,-.217),(.071,-.104),(.044,-.089),(.009,-.171)],.029,'ceramic',x=x)
        for i in range(3):
            body.softened('Exhaust fins',(x,-.005,-.181+i*.031),(.025,.024,.013),'black',.004,2)
    body.side('Underframe', [(-.019,.012),(-.153,.081),(-.161,.123),(-.022,.09)],.059,'polymer')
    body.box('Grip insert', (0,-.126,.098),(.064,.038,.041),metal)
    body.tube('Outer containment jacket',(0,center_y,(front-.19)/2),[(front-(front-.19)/2+.019,size*.83),(-.19-(front-.19)/2,size*1.17)],'polymer')
    muzzle(body,front,center_y,size,'edge' if not launch else 'hazard')
    if not ray:
        body.side('Rear brace', [(.048,.083),(.031,.31),(-.049,.295),(-.024,.135)],.063,'polymer')
        body.box('Shoulder insert', (0,-.006,.301),(.075,.094,.026),metal)
    body.box('Sight housing',(0,.069,-.098),(.027,.04,.045),'black')
    if arc:
        for side in (-1, 1):
            body.side('Arc collector fin',[(.016,-.519),(.095,-.489),(.107,-.29),(.048,-.261)],.029,'violet',x=side*.048)
            body.box('Ceramic isolation', (side*.052,.063,-.415),(.035,.032,.12),'ceramic')
    if lobber:
        body.tube('Heavy drum rim',(0,center_y,-.405),[(-.048,.081),(-.034,.079),(.034,.078),(.045,.082)],'hazard',sides=10)
        body.side('Wide side shield',[(-.035,-.44),(.048,-.43),(.081,-.17),(-.04,-.152)],.032,'rust',x=-.073)
    emitter = gun.part('emitter')
    action = gun.part('action',(0,center_y,-.243))
    for side in (-1, 1):
        x = side*(.061 if launch else .044)
        emitter.tube('Lit chamber', (x,center_y,-.236), [(-.084,.014),(.065,.016)],'bright')
        for position in (-.29,-.193):
            action.tube('Chamber braces', (x,center_y,position), [(-.012,.027),(.012,.027)],'edge')
    emitter.box('Sight indicator',(0,.086,-.113),(.018,.01,.024),'bright')
    charge = gun.part('mag',(0,-.07,-.111))
    charge.side('Exchangeable charge', [(-.046,-.165),(-.047,-.074),(-.16,-.054),(-.174,-.133)],.062,metal)
    charge.box('Charge latch',(0,-.146,-.114),(.075,.025,.087),'black')
    return gun


def prototype_station():
    machine = Model('trauma', polished=True)
    body = machine.part('body')
    trim = machine.part('accent')
    lamp = machine.part('light')
    glass = machine.part('glass')
    body.softened('Rounded enamel chassis',(0,1.01,-.047),(.91,1.78,.62),'ceramic',.112,5)
    body.softened('Rubber toe bumper',(0,.117,.02),(.888,.22,.71),'polymer',.055)
    body.softened('Head unit',(0,1.796,.027),(.975,.316,.725),'ceramic',.065,5)
    body.softened('Nameplate bezel',(0,1.806,.382),(.867,.248,.105),'metal',.026)
    trim.softened('Nameplate painted rim',(0,1.81,.427),(.83,.216,.029),'bright',.011)
    body.softened('Steel sterilizer frame',(-.092,1.31,.285),(.635,.605,.20),'edge',.047,4)
    body.softened('Recessed sterilizer lining',(-.092,1.31,.388),(.53,.49,.048),'polymer',.022,3)
    glass.softened('Sterilizer glazing',(-.092,1.31,.436),(.52,.48,.017),'glass',.007)
    for x,y,w,h in [(-.153,1.335,.154,.053),(-.153,1.335,.053,.157)]:
        lamp.softened('Illuminated clinical cross',(x,y,.423),(w,h,.019),'bright',.008)
    for x in (-.01,.074,.154):
        body.tube('Sterile indicator bottle',(x,1.24,.417),[(-.065,.024),(.035,.024),(.073,.014)],'ceramic',axis='y',sides=12,smooth=True)
    body.softened('Sculpted access door',(0,.784,.299),(.756,.293,.133),'ceramic',.031,4)
    for x in (-.275,-.209,-.143,-.077,-.011):
        body.softened('Intake seam',(x,.797,.370),(.039,.139,.011),'black',.005)
    body.softened('Control housing',(.319,1.12,.325),(.212,.397,.13),'polymer',.040)
    for i, color in enumerate(('red','edge','cream')):
        body.tube('Tactile control',(.32,1.29-i*.09,.414),[(-.020,.039),(.016,.039),(.026,.029)],color,sides=12,smooth=True)
    lamp.softened('Ready indicator',(.331,1.007,.413),(.071,.034,.017),'bright',.008)
    body.softened('Vending recess',(0,.513,.384),(.623,.389,.17),'black',.038,4)
    body.softened('Sanitary drip tray',(0,.338,.467),(.602,.091,.202),'edge',.031)
    for x in (-.321,.321):
        trim.softened('Powder-coated bumper',(x,.51,.47),(.027,.311,.048),'bright',.011)
    for x in (-.40,.40):
        for y in (.264,1.07,1.64):
            body.tube('Flush cabinet fastener',(x,y,.314),[(-.009,.012),(.009,.01)],'edge',sides=8)
    body.softened('Sterilizer beacon mount',(0,1.98,-.034),(.319,.11,.277),'metal',.042)
    lamp.tube('Sterilizer terminal beacon',(0,2.059,-.034),[(-.055,.084),(.015,.083),(.05,.058)],'bright',axis='y',sides=16,smooth=True)
    hatch = machine.part('hatch',(0,.52,.505))
    hatch.softened('Sterile bay shutter',(0,.52,.505),(.538,.246,.038),'ceramic',.015)
    hatch.softened('Recessed handle',(0,.464,.527),(.217,.025,.019),'polymer',.007)
    rotor = machine.part('rotor',(.097,1.42,.467))
    rotor.tube('Sterilizer status dial',(.097,1.42,.441),[(0,.052),(.018,.052),(.026,.042)],'edge',sides=14,smooth=True)
    rotor.box('Status dial pointer',(.097,1.437,.468),(.011,.060,.010),'trim')
    vial = machine.part('vial',(0,.63,.562))
    vial.tube('Medical drink',(0,.63,.562),[(-.086,.038),(-.073,.045),(.021,.045),(.046,.035),(.071,.023)],'bright',axis='y',sides=16,smooth=True)
    vial.tube('Crimp cap',(0,.63,.562),[(.062,.025),(.087,.024)],'trim',axis='y',sides=16,smooth=True)
    return machine


def perk_details(name):
    model = Model(name)
    body = model.part('body')
    trim = model.part('accent')
    if name == 'jug':
        for x in (-.32,.32):
            body.tube('Pressure bottle',(x,1.95,-.048),[(-.07,.11),(.035,.108),(.118,.063),(.21,.063)],'metal',axis='y')
            trim.tube('Safety collar',(x,2.035,-.048),[(-.023,.09),(.023,.09)],'bright',axis='y')
        body.box('Armored intake',(0,1.99,.14),(.34,.15,.23),'polymer')
    elif name == 'quick':
        body.side('Service hood',[(1.91,-.31),(2.15,-.12),(2.05,.23),(1.91,.31)],.82,'metal')
        for x in (-.23,0,.23):
            trim.box('Ready strip',(x,2.012,.254),(.13,.063,.051),'bright')
    elif name == 'rapid':
        for x in (-.24,.24):
            body.tube('Twin manifold',(x,1.99,0),[(-.23,.138),(.17,.135),(.23,.11)],'metal')
            trim.tube('Manifold tips',(x,1.99,0),[(.208,.085),(.24,.085)],'bright')
    elif name == 'overcharge':
        body.tube('Ceramic insulator',(0,2.12,-.06),[(-.205,.158),(-.15,.164),(.12,.085),(.165,.074)],'ceramic',axis='y')
        for y in (1.99,2.08,2.18):
            trim.tube('Insulator vane',(0,y,-.06),[(-.018,.18),(.018,.18)],'bright',axis='y')
    elif name == 'stamin':
        body.side('Forward air intake',[(1.91,-.15),(2.05,-.23),(2.20,.04),(2.04,.34),(1.91,.29)],.63,'metal')
        trim.box('Air intake inset',(0,2.015,.331),(.36,.072,.032),'bright')
    elif name == 'deadeye':
        body.box('Rangefinder stand',(0,1.99,-.105),(.18,.23,.26),'polymer')
        body.tube('Rangefinder housing',(0,2.105,.013),[(-.178,.12),(-.116,.122),(.134,.157),(.21,.174)],'metal',sides=10)
        trim.tube('Optic disc',(0,2.105,.013),[(.212,.128),(.226,.105)],'bright',sides=10)
    else:
        for i in range(3):
            body.box('Ammo case',(i*.24-.24,1.982,0),(.225,.135+i*.06,.395),'sage')
            trim.box('Case latch',(i*.24-.24,1.985+i*.022,.203),(.066,.045,.035),'bright')
    return model


def complete_cabinet(name):
    machine = perk_details(name)
    machine.meta.update(polished=True)
    body, trim = machine.parts['body'], machine.parts['accent']
    light = machine.part('light')
    glass = machine.part('glass')
    # The dispensing opening has a consistent reach height. The chassis and
    # working equipment around it are authored separately for each station.
    families = {
        'jug': ('red',1.03, .78,.104), 'quick': ('sage',.98,.72,.032),
        'rapid': ('metal',1.08,.78,.047), 'overcharge': ('marine',.95,.76,.054),
        'stamin': ('hazard',.85,.67,.111), 'deadeye': ('marine',.96,.70,.034),
        'scav': ('sage',1.06,.82,.039),
    }
    case, width, depth, radius = families[name]
    body.softened('Cast base housing',(0,.302,-.012),(width,.49,depth),case,radius,4)
    body.softened('Ground bumper',(0,.092,.031),(width+.052,.158,depth+.05),'black',.031)
    if name == 'jug':
        body.softened('Rolled beverage body',(0,1.223,-.025),(1.018,1.303,.704),'red',.134,5)
        body.softened('Cast front hatch',(-.011,1.314,.271),(.775,.685,.245),'red',.109,5)
        glass.softened('Bottle inspection port',(0,1.379,.414),(.436,.33,.023),'glass',.011)
        for x in (-.147,0,.147):
            body.tube('Rounded beverage bottle',(x,1.365,.375),[(-.127,.051),(-.095,.058),(.034,.051),(.077,.033),(.11,.031)],'bronze',axis='y',sides=12,smooth=True)
        trim.softened('Enamel stripe',(0,1.126,.434),(.631,.069,.038),'bright',.017)
    elif name == 'quick':
        body.side('Slanted mechanical cabinet',[(.423,-.36),(1.69,-.36),(1.65,.275),(1.17,.397),(.46,.351)],.92,'sage')
        for x in (-.305,.28):
            body.side('Hydraulic support',[(.61,.315),(1.48,.253),(1.57,.359),(.68,.45)],.125,'metal',x=x)
            body.tube('Feeder piston',(x,1.144,.367),[(-.238,.027),(-.135,.039),(.271,.041),(.3,.027)],'edge',axis='y',sides=12,smooth=True)
        glass.softened('Feeder shield',(0,1.283,.415),(.46,.37,.018),'glass',.008)
        for x in (-.133,.133):
            trim.side('Speed chevron',[(1.16,.42),(1.35,.42),(1.422,.454),(1.25,.455)],.11,'bright',x=x)
    elif name == 'rapid':
        body.side('Heat-sink sidewalls',[(.38,-.365),(1.81,-.365),(1.69,.25),(1.58,.385),(.49,.402)],1.012,'metal')
        for y in (.90,1.02,1.14,1.26,1.38,1.50):
            body.softened('Slotted cooling shelf',(0,y,.368),(.752,.056,.113),'black',.013)
            light.softened('Visible heating element',(0,y,.429),(.55,.022,.019),'bright',.007)
        for x in (-.406,.409):
            body.side('Angled armor rails',[(.61,.321),(1.61,.24),(1.75,.331),(.54,.447)],.165,'polymer',x=x)
    elif name == 'overcharge':
        body.softened('Open reactor chassis',(0,1.206,-.285),(.908,1.356,.195),'metal',.047)
        for x in (-.263,.263):
            body.tube('Reactor vessel',(x,1.21,.076),[(-.489,.093),(-.398,.124),(.357,.127),(.488,.093)],'edge',axis='y',sides=16,smooth=True)
            for y in (.91,1.09,1.27,1.45):
                light.tube('Ion window',(x,y,.076),[(-.044,.133),(.044,.133)],'bright',axis='y',sides=14,smooth=True)
        glass.softened('Arc containment plate',(0,1.27,.3),(.668,.796,.037),'glass',.013)
        body.softened('Isolated bridge',(0,1.27,.316),(.21,.692,.052),'polymer',.025)
    elif name == 'stamin':
        body.softened('Retro yellow shell',(0,1.141,-.066),(.848,1.48,.64),'hazard',.14,6)
        body.softened('Curved beverage fascia',(0,1.308,.238),(.713,.736,.274),'cream',.087,5)
        for x in (-.311,.311):
            light.tube('Curved supply light',(x,1.342,.359),[(-.327,.018),(-.255,.029),(.25,.029),(.321,.015)],'bright',axis='y',sides=14,smooth=True)
        glass.softened('Beverage display',(0,1.351,.386),(.427,.363,.025),'glass',.012)
        body.softened('Bottle shelf',(0,1.177,.373),(.441,.033,.052),'red',.011)
    elif name == 'deadeye':
        body.side('Weaver optical pedestal',[(.44,-.311),(1.58,-.364),(1.82,-.247),(1.68,.294),(1.48,.424),(.46,.302)],.911,'marine')
        for x,y,r in [(-.181,1.366,.117),(.129,1.47,.099),(.192,1.19,.080)]:
            body.tube('Precision optics',(x,y,.375),[(-.059,r*.72),(.004,r),(.071,r),(.102,r*.91)],'metal',sides=16,smooth=True)
            glass.tube('Optical glass',(x,y,.375),[(.093,r*.71),(.099,r*.79)],'glass',sides=16,smooth=True)
            light.tube('Alignment light',(x,y,.375),[(.095,r*.12),(.102,r*.13)],'bright',sides=12)
        trim.softened('Calibration ledge',(0,1.10,.409),(.463,.045,.076),'bright',.012)
    else:
        body.softened('Supply cabinet',(0,1.126,-.039),(1.052,1.468,.748),'sage',.045)
        for i,y in enumerate((.87,1.13,1.42)):
            body.softened('Armored drawer',(0,y,.355),(1.004,.198,.143),'sage',.034)
            x = -.231 if i%2 else .231
            body.softened('Recessed drawer pull',(x,y,.437),(.268,.057,.046),'black',.015)
            trim.softened('Indexed drawer tag',(-x,y,.441),(.18,.058,.028),'bright',.009)
        for x in (-.457,.457):
            body.softened('Cargo rail',(x,.92,.442),(.112,1.071,.05),'black',.012)

    body.softened('Recessed sign cradle',(0,1.806,.325),(.919,.270,.221),'black',.039)
    trim.softened('Painted sign frame',(0,1.805,.427),(.846,.218,.029),'bright',.009)
    body.softened('Dispensing bay',(0,.513,.363),(.593,.393,.197),'black',.047)
    body.softened('Dispensing tray',(0,.338,.483),(.602,.088,.215),'metal',.029)
    body.softened('Physical button plate',(.329,.939,.432),(.129,.156,.063),'polymer',.018)
    light.tube('Purchase button',(.329,.925,.477),[(-.018,.029),(.010,.027)],'bright',sides=12,smooth=True)
    for x in (-width*.431,width*.431):
        for y in (.249,.839,1.605):
            body.tube('Armored case fastener',(x,y,.337),[(-.007,.013),(.022,.013)],'edge',sides=10,smooth=True)
    hatch = machine.part('hatch',(0,.52,.505))
    hatch.softened('Rounded delivery gate',(0,.52,.505),(.491,.252,.045),case,.019)
    hatch.softened('Recessed gate pull',(0,.47,.534),(.226,.027,.026),'black',.010)
    rotor = machine.part('rotor',(0,1.42,.467))
    dial_x = -.325 if name in ('overcharge','deadeye') else .341
    rotor.tube('Bearing-mounted indicator',(dial_x,1.42,.407),[(0,.063),(.030,.065),(.04,.053)],'edge',sides=14,smooth=True)
    rotor.box('Mechanical sweep',(dial_x,1.447,.458),(.014,.046,.018),'trim')
    # The dial is offset on the face, but turns about its own center.
    rotor.pivot = (dial_x,1.42,.467)
    vial = machine.part('vial',(0,.63,.562))
    vial.tube('Enamel drink canister',(0,.63,.562),[(-.085,.036),(-.063,.046),(.048,.044),(.076,.025)],'bright',axis='y',sides=12,smooth=True)
    vial.tube('Canister cap',(0,.63,.562),[(.07,.026),(.094,.024)],'trim',axis='y',sides=12,smooth=True)
    return machine


def reward_equipment():
    cache = Model('cache')
    shell = cache.part('body')
    lid = cache.part('lid',(0,.75,-.40))
    marker = cache.part('accent')
    shell.box('Cargo shell',(0,.40,0),(1.48,.67,.8),'marine',bevel=.37)
    shell.box('Raised service base',(0,.103,0),(1.54,.18,.86),'black')
    for x in (-.61,.61):
        shell.box('End frame',(x,.444,0),(.16,.66,.86),'metal')
        shell.box('Shock bumper',(x,.18,.42),(.21,.195,.11),'polymer')
        lid.box('Clamshell band',(x,.83,0),(.16,.14,.86),'edge')
    lid.box('Reinforced clamshell',(0,.829,0),(1.52,.154,.83),'polymer',bevel=.32)
    lid.box('Release handle',(0,.825,.465),(.36,.103,.12),'edge')
    marker.box('Cargo serial recess',(0,.602,.414),(.88,.081,.043),'bright')
    for x in (-.27,.27):
        marker.box('Latch status',(x,.721,.431),(.077,.072,.04),'bright')

    press = Model('press')
    shell = press.part('body')
    light = press.part('accent')
    wheel = press.part('rotor',(0,1.30,.32))
    tray = press.part('tray',(0,.69,.42))
    shell.box('Forging table',(0,.31,0),(1.64,.54,.97),'marine',bevel=.29)
    shell.box('Armored processing head',(0,1.55,-.015),(1.39,.435,.87),'polymer',bevel=.26)
    for x in (-.68,.68):
        shell.box('Press upright',(x,.981,-.075),(.29,1.31,.64),'metal')
        light.box('Status channel',(x,1.036,.261),(.08,.72,.043),'bright')
    shell.box('Recessed back wall',(0,.99,-.344),(1.10,.80,.13),'black')
    light.box('Upper optic',(0,1.465,.432),(.84,.045,.035),'bright')
    tray.box('Weapon cradle',(0,.69,.29),(1.12,.10,.57),'edge')
    tray.box('Cradle grip',(0,.69,.602),(.51,.064,.06),'polymer')
    wheel.tube('Forging iris',(0,1.30,.32),[(0,.14),(.046,.142),(.046,.082),(0,.082)],'edge',hollow=True,sides=10)
    for x in (-.078,.078):
        wheel.box('Iris segment',(x,1.30,.36),(.068,.112,.03),'bright')
    return cache, press


COLLECTION = bpy.data.collections.get(COLLECTION_NAME)
if COLLECTION is None:
    COLLECTION = bpy.data.collections.new(COLLECTION_NAME)
    bpy.context.scene.collection.children.link(COLLECTION)
for obj in list(COLLECTION.objects):
    mesh = obj.data
    bpy.data.objects.remove(obj, do_unlink=True)
    if mesh.users == 0:
        bpy.data.meshes.remove(mesh)

models = [handgun(), prototype_ranger(), *(long_gun(name, config) for name, config in RIFLE.items()),
          *(energy(name) for name in ('raygun','plasma','launcher','arc','mortar')),
          *(complete_cabinet(name) for name in ('jug','quick','rapid','overcharge','stamin','deadeye','scav')),
          *reward_equipment(), prototype_station()]
with (ROOT/'js/equipment-model-data.js').open('w', encoding='ascii', newline='\n') as file:
    file.write('/* Generated by art/build_equipment_models.py in Blender. */\nUP.EquipmentModelData = {\n')
    file.write(f'  palette: {json.dumps(list(PALETTE.values()))},\n')
    file.write(f'  bareMetal: {json.dumps([name in BARE_METAL for name in PALETTE])},\n')
    file.write(',\n'.join(f'  {model.name}: {json.dumps(model.export(), separators=(",", ":"))}' for model in models))
    file.write('\n};\n')
print(f'Exported {len(models)} equipment models with {sum(len(model.parts) for model in models)} rigid parts.')
