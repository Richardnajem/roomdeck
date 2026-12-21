#!/usr/bin/env node
/**
 * Build the signed RoomDeck release APK. Run through npm run cap:android (it syncs web assets first).
 * The release signing key lives in android/keystore.properties + android/roomdeck-release.keystore (git-ignored).
 * Gradle is launched through cmd on Windows, and the JDK 21 path is pinned in
 * android/gradle.properties because the system JDK 26 is too new for this Gradle.
 */
const { copyFileSync, existsSync, statSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

const root = resolve(__dirname, '..');
const android = join(root, 'android');
const wrapper = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
const version = require(join(root, 'package.json')).version;

if (!existsSync(join(android, wrapper))) {
  console.error(`[android] ${wrapper} not found in ${android} — run: npx cap add android`);
  process.exit(1);
}

if (!existsSync(join(android, 'keystore.properties')) || !existsSync(join(android, 'roomdeck-release.keystore'))) {
  console.error('[android] release keystore missing: android/keystore.properties + android/roomdeck-release.keystore');
  process.exit(1);
}

const command = process.platform === 'win32' ? '.\\gradlew.bat assembleRelease' : './gradlew assembleRelease';
const [bin, args] = process.platform === 'win32'
  ? ['cmd', ['/c', command]]
  : [join(android, wrapper), ['assembleRelease']];

console.log(`[android] ${command} (JDK pinned in android/gradle.properties)`);
const run = spawnSync(bin, args, {
  cwd: process.platform === 'win32' ? android : root,
  stdio: 'inherit',
  env: { ...process.env }
});
if (run.error) throw run.error;
if (run.status !== 0) {
  console.error(`[android] gradle failed (exit ${run.status})`);
  process.exit(run.status ?? 1);
}

const built = join(android, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
if (!existsSync(built)) {
  console.error(`[android] gradle reported success but ${built} is missing`);
  process.exit(1);
}

const target = join(root, `RoomDeck-${version}.apk`);
copyFileSync(built, target);
const mb = (statSync(target).size / 1048576).toFixed(1);
console.log(`[android] ${target} (${mb} MB)`);
