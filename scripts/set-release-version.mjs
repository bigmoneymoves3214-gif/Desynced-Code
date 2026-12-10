import { readFileSync, writeFileSync } from 'node:fs';
const build = Number(process.env.GITHUB_RUN_NUMBER);
if (!Number.isInteger(build) || build < 1 || build > 65535) throw new Error('Release build number must fit the Windows MSI version range (1–65535).');
const path = 'src-tauri/tauri.conf.json';
const config = JSON.parse(readFileSync(path, 'utf8'));
config.version = `0.1.${build}`;
writeFileSync(path, JSON.stringify(config, null, 2) + '\n');
console.log(`Installer version: ${config.version}`);
