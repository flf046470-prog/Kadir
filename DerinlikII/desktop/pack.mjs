// The desktop build of DERİNLİK II: the first game's Electron shell (../../DerinlikDesktop: main.js, preload.js, node_modules)
// around the offline page of this game.  node DerinlikII/desktop/pack.mjs [--win] [--linux]   → DerinlikII/desktop/release/
import fs from 'fs'; import path from 'path'; import { execFileSync } from 'child_process'; import { fileURLToPath } from 'url'; import { createRequire } from 'module';
const here = path.dirname(fileURLToPath(import.meta.url)), shell = path.join(here, '../../DerinlikDesktop'), app = path.join(here, 'stage');
const python = process.platform === 'win32' ? 'python' : 'python3', first = JSON.parse(fs.readFileSync(path.join(shell, 'package.json'), 'utf8'));
fs.rmSync(app, { recursive: true, force: true }); fs.mkdirSync(path.join(app, 'app'), { recursive: true });
execFileSync(python, [path.join(here, '../make.py'), '--offline', '--out', path.join(app, 'app/index.html')], { stdio: 'inherit' });
for (const f of ['main.js', 'preload.js']) fs.copyFileSync(path.join(shell, f), path.join(app, f));
fs.cpSync(path.join(shell, 'build'), path.join(app, 'build'), { recursive: true });
// its own name and id: saves, the single-instance lock and a later store entry stay apart from the first game's
fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'derinlik-ii', productName: 'DERINLIK II', title: 'DERİNLİK II', version: '0.1.0', private: true, description: 'DERİNLİK II — 78° South', main: 'main.js', author: first.author, license: first.license }, null, 2));
const config = { ...first.build, appId: 'com.derinlik.game2', productName: 'DERINLIK II', executableName: 'DerinlikII', electronVersion: first.devDependencies.electron, npmRebuild: false, directories: { output: path.join(here, 'release'), buildResources: 'build' } };
fs.writeFileSync(path.join(here, 'stage.config.json'), JSON.stringify(config, null, 2));
const targets = process.argv.slice(2).filter((a) => a === '--win' || a === '--linux');
execFileSync(process.execPath, [createRequire(path.join(shell, 'package.json')).resolve('electron-builder/cli.js'), ...(targets.length ? targets : ['--win']), '--x64', '--projectDir', app, '--config', path.join(here, 'stage.config.json')], { stdio: 'inherit' });
