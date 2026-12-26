import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a script, without types
import { questGradle, questManifest, questRepositories } from './quest.mjs';

const manifest = `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="a.b">
  <uses-feature
        android:name="android.hardware.vr.headtracking"
        android:required="false"
        android:version="1" />
  <uses-feature android:name="oculus.software.handtracking" android:required="false" />
  <application android:name="Application" android:theme="@x/y">
    <activity android:name="LauncherActivity" android:exported="true"></activity>
  </application>
</manifest>`;

describe('the Quest package', () => {
  it('says what Meta reads in a manifest', () => {
    const out = questManifest(manifest);
    expect(out).toMatch(/headtracking"\s+android:required="true"/);
    // A player with controllers only may still install it.
    expect(out).toMatch(/handtracking" android:required="false"/);
    expect(out).toMatch(/<application[^>]*>\s*<meta-data android:name="com.oculus.supportedDevices"/);
    expect(out).toMatch(/LauncherActivity"\s+android:excludeFromRecents="true"/);
    expect(out).toContain('android:installLocation="auto"');
  });

  it('is built for the Android the headsets run', () => {
    const out = questGradle('compileSdkVersion 32\ntargetSdkVersion 32\nminSdkVersion 32');
    expect(out).toContain('targetSdkVersion 34');
    expect(out).toContain('minSdkVersion 32');
    expect(questRepositories('google()\njcenter()')).toBe('google()\nmavenCentral()');
    const template = JSON.parse(readFileSync(new URL('../../packaging/meta-quest/twa-manifest.template.json', import.meta.url), 'utf8'));
    expect(template.minSdkVersion).toBeGreaterThanOrEqual(29);
    // Without it there is no voice chat, and nothing says why.
    expect(template.enableMicrophone).toBe(true);
  });

  it('stops on a project it does not recognise', () => {
    expect(() => questManifest('<manifest />')).toThrow(/head tracking/);
    expect(() => questGradle('compileSdk 36')).toThrow(/compileSdkVersion/);
  });
});
