"""Poly Haven scans (CC0) for the horizon renders: python3 tools/horizon/fetch.py <folder>"""
import json, os, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor

PICTURES = ['aerial_rocks_02', 'aerial_grass_rock', 'marble_cliff_03', 'cliff_side', 'rock_face_03', 'snow_field_aerial', 'terrain_red_01', 'aerial_ground_rock']
MODELS = ['island_tree_02', 'searsia_lucida', 'pachira_aquatica_01', 'shrub_04']


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'game-build'}), timeout=120).read()


def save(url, path):
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        data = get(url)
        with open(path, 'wb') as f:
            f.write(data)


def main(out):
    jobs = []
    for name in PICTURES:
        files = json.loads(get(f'https://api.polyhaven.com/files/{name}'))
        jobs.append((files['Diffuse']['2k']['jpg']['url'], f'{out}/{name}/color.jpg'))
        jobs.append((files['Displacement']['2k']['jpg']['url'], f'{out}/{name}/height.jpg'))
    for name in MODELS:
        g = json.loads(get(f'https://api.polyhaven.com/files/{name}'))['gltf']['1k']['gltf']
        jobs.append((g['url'], f'{out}/{name}/{name}.gltf'))
        for rel, f in g['include'].items():
            if '..' in rel or rel.startswith('/'):
                raise ValueError(rel)
            jobs.append((f['url'], f'{out}/{name}/{rel}'))
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda j: save(*j), jobs))
    print(len(jobs), 'files')


main(sys.argv[1])
