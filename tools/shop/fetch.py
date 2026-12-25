"""Fetches what the shop is made from: Poly Haven's CC0 furniture and boards, into $KC_SHOP."""
import concurrent.futures as f, json, os, urllib.request
WORK = os.environ.get('KC_SHOP', '/tmp/kc-shop')
H = {'User-Agent': 'Mozilla/5.0'}
MODELS = {'CashRegister_01': '2k', 'wooden_bookshelf_worn': '2k', 'painted_wooden_cabinet': '2k', 'standing_chalkboard_01': '1k', 'fishermans_hat': '2k', 'vintage_suitcase': '2k', 'wicker_basket_01': '1k', 'hanging_industrial_lamp': '1k', 'mantel_clock_01': '1k', 'wine_barrel_01': '1k', 'wooden_lantern_01': '1k', 'brass_goblets': '1k', 'wooden_table_02': '1k'}
BOARDS = ['blue_painted_planks', 'wood_floor_worn', 'dark_wooden_planks']


def get(job):
    url, path = job
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if not (os.path.exists(path) and os.path.getsize(path)):
        open(path, 'wb').write(urllib.request.urlopen(urllib.request.Request(url, headers=H), timeout=120).read())
    return path, os.path.getsize(path)


if __name__ == '__main__':
    os.makedirs(WORK, exist_ok=True); os.chdir(WORK); jobs = []
    for name, size in MODELS.items():
        j = json.loads(urllib.request.urlopen(urllib.request.Request(f'https://api.polyhaven.com/files/{name}', headers=H), timeout=60).read())['gltf'][size]['gltf']
        jobs.append((j['url'], f'models/{name}/{name}.gltf')); jobs += [(v['url'], f'models/{name}/{k}') for k, v in j['include'].items()]
    for t in BOARDS:
        for m in ('diff', 'nor_gl', 'arm'): jobs.append((f'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/{t}/{t}_{m}_2k.jpg', f'textures/{t}_{m}.jpg'))
    with f.ThreadPoolExecutor(8) as ex: print(sum(n for _, n in ex.map(get, jobs)) // 1024, 'kB in', len(jobs), 'files')
