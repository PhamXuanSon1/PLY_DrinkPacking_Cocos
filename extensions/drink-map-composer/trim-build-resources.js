'use strict';

const fs = require('fs');
const path = require('path');

/** Only for a verified NewDrink build without legacy resources.load consumers. */
function trimLegacyResources(dest) {
    const root = fs.realpathSync(dest);
    const assets = path.join(root, 'assets'), target = path.resolve(assets, 'resources');
    if (path.relative(root, target).replace(/\\/g, '/') !== 'assets/resources') throw new Error('Invalid resources output path.');
    const exists = fs.existsSync(target);
    if (exists && fs.lstatSync(target).isSymbolicLink()) throw new Error('Refusing to trim a linked resources directory.');
    // A compiled dependency is stronger evidence than the source scan. Retain
    // the bundle if another bundle depends on it, including redirects via deps.
    for (const entry of fs.readdirSync(assets, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name === 'resources') continue;
        for (const name of fs.readdirSync(path.join(assets, entry.name)).filter(n => /^config(?:\.[^.]+)?\.json$/.test(n))) {
            const config = JSON.parse(fs.readFileSync(path.join(assets, entry.name, name), 'utf8'));
            if ((config.deps || []).includes('resources')) throw new Error(`Bundle ${entry.name} still depends on resources; cannot remove it.`);
        }
    }
    const src = path.join(root, 'src');
    const settingsFiles = fs.readdirSync(src).filter(n => /^settings(?:\.[^.]+)?\.json$/.test(n));
    if (settingsFiles.length !== 1) throw new Error('Cannot identify the build settings file.');
    const settingsPath = path.join(src, settingsFiles[0]);
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    if (!settings.assets) throw new Error('Missing build asset settings.');
    for (const key of ['preloadBundles', 'projectBundles', 'remoteBundles', 'subpackages']) {
        if (Array.isArray(settings.assets[key])) settings.assets[key] = settings.assets[key].filter(b => (typeof b === 'string' ? b : b.bundle || b.name) !== 'resources');
    }
    if (settings.assets.bundleVers) delete settings.assets.bundleVers.resources;
    const report = { files: 0, bytes: 0 };
    function count(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, entry.name);
            if (entry.isSymbolicLink()) throw new Error('Refusing to trim linked build files.');
            if (entry.isDirectory()) count(p);
            else { report.files++; report.bytes += fs.statSync(p).size; }
        }
    }
    if (exists) count(target);
    fs.writeFileSync(settingsPath, JSON.stringify(settings), 'utf8');
    if (exists) fs.rmSync(target, { recursive: true });
    return report;
}

module.exports = { trimLegacyResources };

function finalizeBuildTrim(dest) {
    const marker = path.join(dest, '.newdrink-trim.json');
    if (!fs.existsSync(marker)) return null;
    const data = JSON.parse(fs.readFileSync(marker, 'utf8'));
    if (data.version !== 1 || data.legacyResources !== true) throw new Error('Invalid NewDrink build trim marker.');
    const report = trimLegacyResources(dest);
    fs.unlinkSync(marker);
    return report;
}

module.exports.finalizeBuildTrim = finalizeBuildTrim;
