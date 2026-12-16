'use strict';

const prepared = new Map();
const keyOf = options => `${options.platform}:${options.outputName}`;

exports.throwError = true;
exports.onBeforeBuild = async function (options) {
    prepared.delete(keyOf(options));
    const result = await Editor.Message.request('drink-map-composer', 'prepare-build', options.scenes || []);
    if (!result.ok) throw new Error(result.error);
    if (!result.prepared) return;
    prepared.set(keyOf(options), result);
    console.log(`[drink-map-composer] Build: ${result.cups} cup, ${result.toppings} topping; legacy resources ${result.excludeLegacyResources ? 'scheduled for removal' : 'kept'}.`);
};

// Build hook options are copies in Creator 3.8.8: changing bundleConfigs in
// onBeforeBuild does not change the asset task. Prune the completed independent
// bundle once the final settings have been written, before HTML packaging.
exports.onAfterCompressSettings = async function (options, result) {
    const plan = prepared.get(keyOf(options));
    prepared.delete(keyOf(options));
    if (!plan?.excludeLegacyResources) return;
    require('fs').writeFileSync(require('path').join(result.dest, '.newdrink-trim.json'), JSON.stringify({ version: 1, legacyResources: true }));
};

exports.onAfterBuild = async function (options, result) {
    // Raw web builds also need finalization when no playable packager is enabled.
    const report = require('./trim-build-resources').finalizeBuildTrim(result.dest);
    if (report) console.log(`[drink-map-composer] Removed legacy resources: ${report.files} files, ${report.bytes} bytes.`);
};
