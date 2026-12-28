"""Build the signed Meta Quest package for the /immersive tour.

  npm i -g @meta-quest/bubblewrap-cli      # needs a JDK and the Android SDK, see ~/.bubblewrap/config.json
  BUBBLEWRAP_KEYSTORE_PASSWORD=… BUBBLEWRAP_KEY_PASSWORD=… \
    python quest-app/build.py --keystore /safe/place/skysphere-release.keystore --out /tmp/skysphere-app

The keystore must never be committed. Raise appVersionCode in twa-manifest.json for every store upload.
--assets-from serves the web manifest and icons from another origin (e.g. a local dev server) before the site is deployed.
"""
import argparse, json, os, pathlib, re, shutil, subprocess
ap = argparse.ArgumentParser(); ap.add_argument('--keystore', required=True); ap.add_argument('--out', required=True)
ap.add_argument('--assets-from', default=None); ap.add_argument('--bubblewrap', default='bubblewrap'); a = ap.parse_args()
here = pathlib.Path(__file__).parent; out = pathlib.Path(a.out); out.mkdir(parents=True, exist_ok=True)
m = json.loads((here / 'twa-manifest.json').read_text()); live = m['webManifestUrl']; m['signingKey']['path'] = os.path.abspath(a.keystore)
if a.assets_from:
    for k in ('iconUrl', 'maskableIconUrl', 'webManifestUrl'): m[k] = m[k].replace(f"https://{m['host']}", a.assets_from)
(out / 'twa-manifest.json').write_text(json.dumps(m))
subprocess.run([a.bubblewrap, 'update', '--skipVersionUpgrade'], cwd=out, check=True, stdin=subprocess.DEVNULL)

def edit(path, *subs):
    p = out / path; s = p.read_text()
    for pat, rep in subs:
        s, n = re.subn(pat, rep, s, count=1, flags=re.S)
        if not n: raise SystemExit(f'{path}: template changed, no match for {pat}')
    p.write_text(s)
# Store rules for immersive apps: https://developers.meta.com/vr/resources/publish-mobile-manifest/
edit('app/build.gradle', (r'compileSdkVersion \d+', 'compileSdkVersion 34'), (r'targetSdkVersion \d+', '//noinspection ExpiredTargetSdkVersion\n            targetSdkVersion 34'),
     (r'("webManifestUrl", \')[^\']+', rf'\g<1>{live}'))
edit('app/src/main/AndroidManifest.xml',
     (r'<manifest ', '<manifest android:installLocation="auto" '),
     (r'(vr\.headtracking"\s+android:required=)"false"', r'\1"true"'),
     (r'(<activity android:name="LauncherActivity")', r'\1 android:excludeFromRecents="true"'),
     (r'(<application.*?>)(\s*\n)', r'\1\n        <meta-data android:name="com.oculus.supportedDevices" android:value="quest2|questpro|quest3|quest3s" />\2'))
g = out / 'build.gradle'; g.write_text(g.read_text().replace('jcenter()', 'mavenCentral()'))   # jcenter has shut down
subprocess.run([a.bubblewrap, 'build', '--skipPwaValidation'], cwd=out, check=True, stdin=subprocess.DEVNULL)
print('built', out / 'app-release-signed.apk')
