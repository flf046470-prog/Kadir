"""Paint what is too thin to have been lit.

A bevel a millimetre wide is less than a texel of the sheet, so what it shows is whatever lies beside it there:
black dashes along every shelf. Each such triangle takes one colour instead, the one the nearest broad face has.

    python3.11 -I tools/shop/slivers.py <shop.glb> <sheet size>        rewrites the file
"""
import json, struct, sys
import numpy as np

THIN = 1.7   # texels
path, size = sys.argv[1], int(sys.argv[2]); data = open(path, 'rb').read()
n = struct.unpack_from('<I', data, 12)[0]; doc = json.loads(data[20:20 + n]); blob = bytearray(data[28 + n:])
kinds = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}; wide = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}


def read(i):
    a = doc['accessors'][i]; v = doc['bufferViews'][a['bufferView']]; w = wide[a['type']]
    assert 'byteStride' not in v or v['byteStride'] == w * np.dtype(kinds[a['componentType']]).itemsize
    return np.frombuffer(bytes(blob), kinds[a['componentType']], a['count'] * w, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, w).copy()


def add(array, kind, target):
    while len(blob) % 4: blob.append(0)
    doc['bufferViews'].append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': array.nbytes, 'target': target}); blob.extend(array.tobytes())
    a = {'bufferView': len(doc['bufferViews']) - 1, 'componentType': {np.dtype(np.float32): 5126, np.dtype(np.uint32): 5125}[array.dtype], 'count': len(array), 'type': kind}
    if kind == 'VEC3': a['min'], a['max'] = array.min(0).tolist(), array.max(0).tolist()
    doc['accessors'].append(a); return len(doc['accessors']) - 1


for mesh in doc['meshes']:
    for prim in mesh['primitives']:
        at = prim['attributes']; p, uv, tri = read(at['POSITION']), read(at['TEXCOORD_0']), read(prim['indices']).reshape(-1, 3).astype(np.int64)
        if len(tri) < 100: continue
        # An island is triangles that share corners on the sheet.
        root = np.arange(len(p))
        while True:
            low = root[tri].min(1); new = root.copy()
            for k in range(3): np.minimum.at(new, tri[:, k], low)
            new = new[new]
            if (new == root).all(): break
            root = new
        island = root[tri[:, 0]]; t = uv[tri] * size; e1, e2 = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]; area = np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]) / 2
        total = np.zeros(len(p)); np.add.at(total, island, area); lo = np.full((len(p), 2), np.inf); hi = -lo
        for k in range(3): np.minimum.at(lo, island, t[:, k]); np.maximum.at(hi, island, t[:, k])
        thick = total / np.maximum(np.hypot(*(hi - lo).T), 1e-6); thin = thick[island] < THIN
        broad = np.flatnonzero(~thin & (area > 3)); middle = p[tri].mean(1); un = np.cross(p[tri[:, 1]] - p[tri[:, 0]], p[tri[:, 2]] - p[tri[:, 0]]); un /= np.maximum(np.linalg.norm(un, axis=1, keepdims=True), 1e-12)
        new_uv = uv[tri].reshape(-1, 3, 2).copy()
        for i in np.flatnonzero(thin):
            far = np.linalg.norm(middle[broad] - middle[i], axis=1) + 0.03 * (1 - un[broad] @ un[i]); j = broad[far.argmin()]; new_uv[i] = uv[tri[j]].mean(0)
        flat = tri[thin].ravel(); q = np.concatenate([p, p[flat]]); u = np.concatenate([uv, new_uv[thin].reshape(-1, 2)]); tri[thin] = len(p) + np.arange(len(flat)).reshape(-1, 3)
        used = np.unique(tri); back = np.zeros(len(q), np.int64); back[used] = np.arange(len(used))
        print(mesh.get('name'), len(tri), 'triangles,', int(thin.sum()), 'too thin')
        fresh = {'POSITION': add(q[used].astype(np.float32), 'VEC3', 34962), 'TEXCOORD_0': add(u[used].astype(np.float32), 'VEC2', 34962)}
        if 'NORMAL' in at: r = read(at['NORMAL']); fresh['NORMAL'] = add(np.concatenate([r, r[flat]])[used].astype(np.float32), 'VEC3', 34962)
        prim['attributes'] = fresh; prim['indices'] = add(back[tri].ravel().astype(np.uint32), 'SCALAR', 34963)

# Only what is still pointed at is kept.
out = bytearray(); views, accessors, seen = [], [], {}
def keep(i):
    if i in seen: return seen[i]
    a = dict(doc['accessors'][i]); v = dict(doc['bufferViews'][a['bufferView']]); start = v.get('byteOffset', 0)
    while len(out) % 4: out.append(0)
    piece = bytes(blob[start:start + v['byteLength']]); v['byteOffset'] = len(out); out.extend(piece); views.append(v); a['bufferView'] = len(views) - 1; accessors.append(a); seen[i] = len(accessors) - 1; return seen[i]
for mesh in doc['meshes']:
    for prim in mesh['primitives']: prim['attributes'] = {k: keep(i) for k, i in prim['attributes'].items()}; prim['indices'] = keep(prim['indices'])
while len(out) % 4: out.append(0)
doc.update(bufferViews=views, accessors=accessors, buffers=[{'byteLength': len(out)}]); head = json.dumps(doc, separators=(',', ':')).encode(); head += b' ' * (-len(head) % 4)
open(path, 'wb').write(struct.pack('<4sII', b'glTF', 2, 28 + len(head) + len(out)) + struct.pack('<I4s', len(head), b'JSON') + head + struct.pack('<I4s', len(out), b'BIN\0') + bytes(out))
