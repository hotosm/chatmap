import {readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const appRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const leafletRoot = join(appRoot, 'node_modules', 'leaflet');
const target = join(appRoot, 'src', 'features', 'location', 'leaflet-source.ts');

const version = JSON.parse(readFileSync(join(leafletRoot, 'package.json'), 'utf8')).version;
const license = readFileSync(join(leafletRoot, 'LICENSE'), 'utf8');
const script = readFileSync(join(leafletRoot, 'dist', 'leaflet.js'), 'utf8');
const style = readFileSync(join(leafletRoot, 'dist', 'leaflet.css'), 'utf8');

for (const [name, text, closingTag] of [
    ['leaflet.js', script, '</script'],
    ['leaflet.css', style, '</style'],
]) {
    if (text.toLowerCase().includes(closingTag)) {
        throw new Error(`${name} contains ${closingTag}, which would end the inline tag of the map page`);
    }
}

writeFileSync(
    target,
    [
        `export const LEAFLET_VERSION = ${JSON.stringify(version)};`,
        `export const LEAFLET_LICENSE = ${JSON.stringify(license)};`,
        `export const LEAFLET_SCRIPT = ${JSON.stringify(script)};`,
        `export const LEAFLET_STYLE = ${JSON.stringify(style)};`,
        '',
    ].join('\n'),
);

console.log(`Wrote Leaflet ${version} to ${target}`);
