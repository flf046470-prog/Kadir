"""
Give the finished kangaroo a kangaroo's tail: as thick as its thigh where it leaves the rump, running
back from there to the ground and along it, a good metre of it.

The sculpt's fell straight down behind the legs, 7 cm in radius, and lay on the ground for forty
centimetres. This works on the exported file: the tail's skin is moved from the old line of its joints
onto a new one, a joint at a time, and swollen; its joints go with it, and the clips that rest or stand on
it turn it by as much. The run keeps the way it carries it. Everything else in the file, the pelt's
picture coordinates too, is left as it was. `build.py` runs it on what it exports; twice is once.

    python3 tools/blender/tail.py packages/client/public/models/kangaroo.glb
"""

import json
import struct
import sys

import numpy as np

# Up and forward, metres, from the root to the tip: where the sculpt's joints are, and where they go.
OLD = [(0.56, -0.17), (0.30, -0.16), (0.07, -0.22), (0.03, -0.44), (0.02, -0.66)]
NEW = [(0.56, -0.17), (0.35, -0.36), (0.155, -0.60), (0.078, -0.89), (0.040, -1.20)]
# Its radius at each of those.
RADIUS = [0.118, 0.108, 0.080, 0.056, 0.026]
BONES = ["tail.1", "tail.2", "tail.3", "tail.4"]
# Clips that carry it in the air already.
CARRIED = {"run"}
# Longer, it needs lifting where it swung clear before (degrees at each joint), and swings less.
LIFT = {"run": (5, 0, 0, 0), "walk": (1, 0, 0, 0), "emote_sit": (38, 8, 4, 0), "emote_sleep": (12, 6, 2, 0)}
SWING = {"walk": 0.55, "emote_dance": 0.8}

TYPES = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
KINDS = {5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}


def view(doc, blob, index):
    """An accessor as an array over the file's own bytes: writing to it writes the file."""
    a = doc["accessors"][index]
    v = doc["bufferViews"][a["bufferView"]]
    kind, n = np.dtype(KINDS[a["componentType"]]), TYPES[a["type"]]
    start = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = v.get("byteStride", kind.itemsize * n)
    if stride != kind.itemsize * n:
        raise ValueError("interleaved")
    return np.frombuffer(blob, kind, a["count"] * n, start).reshape(a["count"], n)


def curve(joints, count=200):
    """A smooth line through the joints: points, unit tangents, and how many joints along each is."""
    p = np.array(joints, float)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    at = np.linspace(0, len(joints) - 1, count)
    i = np.minimum(at.astype(int), len(joints) - 2)
    t = (at - i)[:, None]
    a, b, c, d = p[i], p[i + 1], p[i + 2], p[i + 3]
    line = 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t**2 + (3 * b - a - 3 * c + d) * t**3)
    along = np.gradient(line, axis=0)
    return line, along / np.linalg.norm(along, axis=1, keepdims=True), at


def smooth(low, high, x):
    t = np.clip((x - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def turn(q, angle):
    """Turned about the x axis before (in the parent's frame), xyzw."""
    s, c = np.sin(angle / 2), np.cos(angle / 2)
    x, y, z, w = np.moveaxis(np.asarray(q, float), -1, 0)
    return np.stack([c * x + s * w, c * y - s * z, c * z + s * y, c * w - s * x], -1)


def matrix(node):
    x, y, z, w = node.get("rotation", [0, 0, 0, 1])
    m = np.eye(4)
    m[:3, :3] = np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ]) * np.array(node.get("scale", [1, 1, 1]))
    m[:3, 3] = node.get("translation", [0, 0, 0])
    return m


def lengthen(path):
    raw = open(path, "rb").read()
    size = struct.unpack("<I", raw[12:16])[0]
    doc = json.loads(raw[20 : 20 + size])
    blob = bytearray(raw[20 + size + 8 :])
    if doc["asset"].get("extras", {}).get("tail"):
        return False
    nodes = doc["nodes"]
    names = [n.get("name") for n in nodes]
    skin = doc["skins"][0]
    joint = [skin["joints"].index(names.index(b)) for b in BONES]

    parts = [
        {k: view(doc, blob, p["attributes"][k]) for k in ("POSITION", "NORMAL", "JOINTS_0", "WEIGHTS_0")} | {"index": view(doc, blob, p["indices"])}
        for p in doc["meshes"][0]["primitives"]
    ]
    old, old_way, old_at = curve(OLD)
    new, new_way, _ = curve(NEW)

    def place(part):
        """How much of a vertex is the tail's, where along it, and how far off its line."""
        held = np.where(np.isin(part["JOINTS_0"], joint), part["WEIGHTS_0"], 0).sum(1)
        side = part["POSITION"][:, [1, 2]].astype(float)
        k = np.argmin(((side[:, None] - old[None]) ** 2).sum(2), 1)
        off = side - old[k]
        return held, k, (off * old_way[k]).sum(1), off[:, 0] * old_way[k, 1] - off[:, 1] * old_way[k, 0]

    placed = [place(p) for p in parts]
    # How thick it is now, all the way down.
    held = np.concatenate([p[0] for p in placed])
    k = np.concatenate([p[1] for p in placed])
    far = np.concatenate([np.hypot(p["POSITION"][:, 0], q[3]) for p, q in zip(parts, placed)])
    tail = held > 0.8
    now = np.interp(old_at, np.arange(len(OLD)), [np.median(far[tail & (np.abs(old_at[k] - j) < 0.3)]) for j in range(len(OLD))])
    swell = np.interp(old_at, np.arange(len(OLD)), RADIUS) / now

    for part, (held, k, on, across) in zip(parts, placed):
        share = smooth(0.08, 0.7, held)
        # Its root grows out of the rump, and is no thicker than that where it starts.
        wide = 1 + (swell[k] - 1) * share
        to = new[k] + new_way[k] * on[:, None] + np.stack([new_way[k, 1], -new_way[k, 0]], 1) * (across * wide)[:, None]
        point = part["POSITION"].astype(float)
        moved = np.stack([point[:, 0] * wide, *(point[:, [1, 2]] + (to - point[:, [1, 2]]) * share[:, None]).T], 1)
        lying = held > 0.3
        # It lies on the ground, not in it.
        moved[lying, 1] = np.maximum(moved[lying, 1], 0.004)
        part["POSITION"][:] = moved
        # Each length of it to its own bone, going over into the next about the joint.
        at = old_at[k]
        own = np.stack([smooth(j - 0.35, j + 0.35, at) if j else np.ones(len(at)) for j in range(4)], 1)
        own[:, :3] -= own[:, 1:]
        for v in np.nonzero(held > 0.02)[0]:
            rest = [(w, b) for w, b in zip(part["WEIGHTS_0"][v], part["JOINTS_0"][v]) if b not in joint and w > 0]
            all_ = sorted(rest + [(own[v, j] * held[v], joint[j]) for j in range(4) if own[v, j] > 0], reverse=True)[:4]
            total = sum(w for w, _ in all_)
            all_ += [(0, 0)] * (4 - len(all_))
            part["WEIGHTS_0"][v] = [w / total for w, _ in all_]
            part["JOINTS_0"][v] = [b for _, b in all_]

    # Its skin faces another way now.
    sums = {}
    keys = [[tuple(x) for x in np.round(p["POSITION"] * 5000).astype(int)] for p in parts]
    for part, key in zip(parts, keys):
        tri = part["index"].reshape(-1, 3)
        a, b, c = (part["POSITION"][tri[:, i]].astype(float) for i in range(3))
        for corners, n in zip(tri, np.cross(b - a, c - a)):
            for v in corners:
                sums[key[v]] = sums.get(key[v], 0) + n
    for part, key, (held, *_) in zip(parts, keys, placed):
        for v in np.nonzero(held > 0.08)[0]:
            n = sums.get(key[v])
            if n is not None and np.linalg.norm(n) > 0:
                part["NORMAL"][v] = n / np.linalg.norm(n)

    # The joints: turned from the old line onto the new in the side view, and as far apart as it is long.
    def angles(line):
        d = np.diff(np.array(line), axis=0)
        return np.arctan2(-d[:, 0], d[:, 1])  # about x, for (up, forward)

    by = np.unwrap(angles(NEW) - angles(OLD))
    # The rig's own nodes face the other way, so a turn about their x is the other way round.
    step = -np.diff(by, prepend=0.0)
    index = [names.index(b) for b in BONES]
    for i, n in enumerate(index):
        nodes[n]["rotation"] = turn(nodes[n].get("rotation", [0, 0, 0, 1]), step[i]).tolist()
        if i:
            nodes[n]["translation"] = [0.0, float(np.linalg.norm(np.subtract(NEW[i], NEW[i - 1]))), 0.0]
    done, taken, first, more = set(), set(), {}, []
    for clip in doc["animations"]:
        for channel in clip["channels"]:
            node, path_ = channel["target"].get("node"), channel["target"]["path"]
            out = clip["samplers"][channel["sampler"]]["output"]
            if node not in index or out in done:
                continue
            if path_ == "translation" and node != index[0]:
                done.add(out)
                view(doc, blob, out)[:] = nodes[node]["translation"]
            if path_ == "rotation":
                # Clips that hold it still share one key: each has its own from here.
                a = doc["accessors"][out]
                was = first.setdefault(out, view(doc, blob, out).copy())
                if out in taken:
                    doc["bufferViews"].append({"buffer": 0, "byteOffset": len(blob) + sum(map(len, more)), "byteLength": was.nbytes})
                    more.append(b"")
                    doc["accessors"].append({**a, "bufferView": len(doc["bufferViews"]) - 1, "byteOffset": 0})
                    out = clip["samplers"][channel["sampler"]]["output"] = len(doc["accessors"]) - 1
                    keys_ = np.empty_like(was)
                else:
                    keys_ = view(doc, blob, out)
                taken.add(out)
                i = index.index(node)
                lift = -np.radians(LIFT.get(clip["name"], (0, 0, 0, 0))[i])
                far_ = turn(was, lift + (0 if clip["name"] in CARRIED else step[i]))
                mean = far_.mean(0)
                far_ = mean + (far_ - mean) * SWING.get(clip["name"], 1)
                keys_[:] = far_ / np.linalg.norm(far_, axis=1, keepdims=True)
                if more and more[-1] == b"":
                    more[-1] = keys_.tobytes()

    parents = {c: i for i, n in enumerate(nodes) for c in n.get("children", [])}

    def world(i):
        m = matrix(nodes[i])
        return world(parents[i]) @ m if i in parents else m

    binds = view(doc, blob, skin["inverseBindMatrices"])
    for j, n in zip(joint, index):
        binds[j] = np.linalg.inv(world(n)).T.reshape(16)

    for p in doc["meshes"][0]["primitives"]:
        points = view(doc, blob, p["attributes"]["POSITION"])
        doc["accessors"][p["attributes"]["POSITION"]] |= {"min": points.min(0).tolist(), "max": points.max(0).tolist()}
    blob = bytes(blob) + b"".join(more)
    doc["buffers"][0]["byteLength"] = len(blob)
    doc["asset"].setdefault("extras", {})["tail"] = 1
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(text) + 8 + len(blob)))
        f.write(struct.pack("<I4s", len(text), b"JSON") + text)
        f.write(struct.pack("<I4s", len(blob), b"BIN\0") + blob)
    return True


if __name__ == "__main__":
    for path in sys.argv[1:]:
        print(path, "a longer tail" if lengthen(path) else "has it already")
