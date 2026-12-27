import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a script, without types
import { questGradle, questManifest, questRepositories } from './quest.mjs';
// @ts-expect-error a script, without types
import { versionCodeAt } from './twa.mjs';

const manifest = `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="a.b">
  <uses-permission android:name="android.permission.POST_NOTIFICATIONS"/>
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
    // Asked for by the tool, used by nothing in the game.
    expect(out).not.toContain('POST_NOTIFICATIONS');
  });

  it('is built for the Android the headsets run', () => {
    const out = questGradle('compileSdkVersion 32\ndefaultConfig {\ntargetSdkVersion 32\nminSdkVersion 32\n}');
    expect(out).toContain('targetSdkVersion 34');
    expect(out).toContain('minSdkVersion 32');
    expect(out).toContain("abiFilters 'arm64-v8a'");
    expect(questRepositories('google()\njcenter()')).toBe('google()\nmavenCentral()');
    const template = JSON.parse(readFileSync(new URL('../../packaging/meta-quest/twa-manifest.template.json', import.meta.url), 'utf8'));
    expect(template.minSdkVersion).toBeGreaterThanOrEqual(29);
    // Without it there is no voice chat, and nothing says why.
    expect(template.enableMicrophone).toBe(true);
    // Meta's tool leaves purchases out, with a line in its log, unless all four are so.
    expect(template.applicationId).toMatch(/^[1-9][0-9]{9,}$/);
    expect(template.features.horizonBilling).toEqual({ enabled: true, horizonOSAppMode: 'immersive' });
    expect(template.alphaDependencies.enabled).toBe(true);
    expect(template.enableNotifications).toBe(true);
  });

  it('has a higher number every time, over a new year as well', () => {
    const at = (iso: string) => versionCodeAt(new Date(iso));
    expect(at('2026-12-26T20:30:00Z')).toBe(26122620);
    expect(at('2027-01-01T00:00:00Z')).toBeGreaterThan(at('2026-12-31T23:59:00Z'));
    expect(at('2099-12-31T23:00:00Z')).toBeLessThan(2_100_000_000);
  });

  it('stops on a project it does not recognise', () => {
    expect(() => questManifest('<manifest />')).toThrow(/head tracking/);
    expect(() => questGradle('compileSdk 36')).toThrow(/compileSdkVersion/);
  });
});
