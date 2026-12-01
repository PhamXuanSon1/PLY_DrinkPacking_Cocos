'use strict';

/**
 * Tối ưu → Thu nhỏ ảnh: giảm độ phân giải ảnh nguồn (ít byte hơn trong file gửi mạng, và quan trọng hơn là ít
 * pixel phải giải mã + đẩy lên GPU lúc mở game). Ảnh gốc chép một lần vào BACKUP_DIR rồi mọi lần thu nhỏ đều tính
 * từ ảnh gốc, nên đổi tỉ lệ bao nhiêu lần cũng không mờ dần; tỉ lệ 100% = trả ảnh gốc về.
 *
 * Ảnh nhỏ đi thì "kích thước gốc" của SpriteFrame cũng nhỏ đi: sprite RAW / TRIMMED (lấy kích thước theo ảnh) sẽ
 * vẽ nhỏ lại. Scan đánh dấu các sprite đó; apply với fixSizeMode đổi chúng sang CUSTOM, giữ nguyên kích thước node.
 * Ảnh được code / component gán qua property thì tool không biết code đặt kích thước thế nào: chỉ cảnh báo.
 *
 * BACKUP_DIR dùng chung với tools/asset-optimize (CLI) của dự án nên hai bên thấy cùng trạng thái.
 */

const fs = require('fs/promises');
const path = require('path');
const { readImageMeta } = require('./image-meta');
const { runWorker, sharpAnchors } = require('./estimate');
const { workDir } = require('./compat');
const { walkFiles, pathExists } = require('./fs-utils');
const { readPresets, findPreset } = require('./texture-compress');
const { presetToEncodeOptions } = require('./estimate');

// Cùng chỗ với tools/asset-optimize (đường dẫn trong đó tính từ gốc dự án nên có thêm 'assets/').
const BACKUP_DIR = path.join('temp', 'asset-optimize', 'originals', 'assets');
const UNDO_DIR = path.join('temp', 'playable-size-inspector', 'resize-undo');
const IMAGE_EXT = ['.png', '.jpg', '.jpeg'];
const SIZE_MODE = { 0: 'CUSTOM', 1: 'TRIMMED', 2: 'RAW' };

const rel = (root, abs) => path.relative(root, abs).split(path.sep).join('/');
const baseUuid = (value) => String(value || '').split('@')[0];

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (_error) {
    return null;
  }
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** uuid script → id nén Cocos dùng làm __type__ trong scene / prefab. */
function compressUuid(uuid) {
  const hex = String(uuid).replace(/-/g, '');
  let out = hex.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const n = parseInt(hex.slice(i, i + 3), 16);
    out += B64[n >> 6] + B64[n & 63];
  }
  return out;
}

/** id nén → tên script (để hiện "LandscapeColumn.phaseBackgrounds" thay vì chuỗi mã). */
async function scriptNames(files) {
  const names = new Map();
  for (const file of files.filter((item) => item.endsWith('.ts'))) {
    const meta = await readJson(`${file}.meta`);
    if (meta && meta.uuid) names.set(compressUuid(meta.uuid), path.basename(file, '.ts'));
  }
  return names;
}

/** Trang ảnh của atlas Spine / Cocos (tên nằm trong file .atlas cạnh nó): không thu nhỏ được (toạ độ vùng là px). */
async function atlasPages(files) {
  const pages = new Set();
  for (const file of files.filter((item) => item.toLowerCase().endsWith('.atlas'))) {
    const text = await fs.readFile(file, 'utf8').catch(() => '');
    for (const line of text.split(/\r?\n/)) {
      const name = line.trim();
      if (/\.(png|jpe?g)$/i.test(name)) {
        pages.add(path.join(path.dirname(file), name).toLowerCase());
      }
    }
  }
  return pages;
}

/** Mọi chỗ trong scene / prefab / json dùng tới các uuid ảnh: { sprites: Map<uuid, []>, props: Map<uuid, []>, data: Map<uuid, Set> }. */
async function scanUsage(projectRoot, files, uuids) {
  const sprites = new Map();
  const props = new Map();
  const data = new Map();
  const push = (map, key, value) => { if (!map.has(key)) map.set(key, []); map.get(key).push(value); };
  for (const file of files) {
    const lower = file.toLowerCase();
    const isScene = lower.endsWith('.scene') || lower.endsWith('.prefab');
    if (!isScene && !lower.endsWith('.json')) {
      continue;
    }
    const text = await fs.readFile(file, 'utf8').catch(() => '');
    if (!text || ![...uuids].some((uuid) => text.includes(uuid))) {
      continue;
    }
    const where = rel(projectRoot, file);
    if (!isScene) {
      for (const uuid of uuids) {
        if (text.includes(uuid)) {
          if (!data.has(uuid)) data.set(uuid, new Set());
          data.get(uuid).add(where);
        }
      }
      continue;
    }
    let doc;
    try { doc = JSON.parse(text); } catch (_error) { continue; }
    if (!Array.isArray(doc)) continue;
    const nodeOf = (object) => (object && object.node && doc[object.node.__id__]) || null;
    doc.forEach((object, index) => {
      if (!object || typeof object !== 'object') return;
      if (object.__type__ === 'cc.Sprite' && object._spriteFrame && object._spriteFrame.__uuid__) {
        const uuid = baseUuid(object._spriteFrame.__uuid__);
        if (!uuids.has(uuid)) return;
        const node = nodeOf(object);
        const transform = node && (node._components || []).map((ref) => doc[ref.__id__]).find((comp) => comp && comp.__type__ === 'cc.UITransform');
        push(sprites, uuid, {
          file: where,
          index,
          node: node ? node._name : '',
          nodeId: node ? node._id : '',
          sizeMode: object._sizeMode,
          type: object._type,
          content: transform && transform._contentSize ? [transform._contentSize.width, transform._contentSize.height] : null,
          scale: node && node._lscale ? [node._lscale.x, node._lscale.y] : [1, 1],
        });
        return;
      }
      // Tham chiếu khác (property của component, override của prefab instance...): ghi loại + đường dẫn property.
      const walk = (value, keyPath) => {
        if (!value || typeof value !== 'object') return;
        if (typeof value.__uuid__ === 'string') {
          const uuid = baseUuid(value.__uuid__);
          if (uuids.has(uuid)) {
            const owner = nodeOf(object);
            push(props, uuid, { file: where, type: object.__type__ || '', prop: keyPath, node: owner ? owner._name : '' });
          }
          return;
        }
        for (const [key, child] of Object.entries(value)) {
          if (key !== '__id__') walk(child, keyPath ? `${keyPath}.${key}` : key);
        }
      };
      walk(object, '');
    });
  }
  return { sprites, props, data };
}

/**
 * Danh sách ảnh trong assets/ kèm cách dùng. Mỗi ảnh: { url, rel, uuid, width, height, origWidth, origHeight,
 * appliedScale, bytes, origBytes, atlas, sprites[], props[], data[], rawSprites, inScenes, drawnRatio }.
 */
async function scanImages(projectRoot) {
  const assetsRoot = path.join(projectRoot, 'assets');
  const all = (await walkFiles(assetsRoot)).map((entry) => entry.fullPath).filter((file) => !file.endsWith('.meta'));
  const pages = await atlasPages(all);
  const images = [];
  for (const file of all) {
    const ext = path.extname(file).toLowerCase();
    if (!IMAGE_EXT.includes(ext)) continue;
    const meta = await readJson(`${file}.meta`);
    if (!meta || !meta.uuid) continue;
    const info = await readImageMeta(file, ext);
    if (!info || !info.width) continue;
    const relPath = rel(assetsRoot, file);
    const backup = path.join(projectRoot, BACKUP_DIR, relPath);
    const backupInfo = await pathExists(backup) ? await readImageMeta(backup, ext) : null;
    const stat = await fs.stat(file);
    const origStat = backupInfo ? await fs.stat(backup) : stat;
    images.push({
      url: `db://assets/${relPath}`,
      rel: relPath,
      file,
      uuid: meta.uuid,
      width: info.width,
      height: info.height,
      origWidth: backupInfo ? backupInfo.width : info.width,
      origHeight: backupInfo ? backupInfo.height : info.height,
      bytes: stat.size,
      origBytes: origStat.size,
      atlas: pages.has(file.toLowerCase()),
    });
  }
  const uuids = new Set(images.map((image) => image.uuid));
  const usage = await scanUsage(projectRoot, all, uuids);
  const names = await scriptNames(all);
  for (const list of usage.props.values()) {
    for (const prop of list) prop.type = names.get(prop.type) || prop.type;
  }
  for (const image of images) {
    image.appliedScale = image.origWidth ? image.width / image.origWidth : 1;
    image.sprites = usage.sprites.get(image.uuid) || [];
    image.props = usage.props.get(image.uuid) || [];
    image.data = [...(usage.data.get(image.uuid) || [])];
    image.inScenes = image.sprites.length > 0 || image.props.length > 0;
    image.rawSprites = image.sprites.filter((sprite) => sprite.sizeMode !== 0).length;
    // Tỉ lệ vẽ so với ảnh gốc (kích thước node × scale của chính node; chưa tính scale node cha): < 1 nghĩa là
    // ảnh đang lớn hơn chỗ nó được vẽ, thu nhỏ tới mức đó gần như không mất nét.
    let drawn = 0;
    for (const sprite of image.sprites) {
      const width = sprite.sizeMode === 0 && sprite.content ? sprite.content[0] : image.origWidth;
      drawn = Math.max(drawn, Math.abs(width * (sprite.scale ? sprite.scale[0] : 1)) / (image.origWidth || 1));
    }
    image.drawnRatio = image.sprites.length ? drawn : 0;
    delete image.file;
  }
  return { images, sizeModeNames: SIZE_MODE, backupDir: BACKUP_DIR.split(path.sep).join('/') };
}

/**
 * Thu nhỏ / trả về ảnh gốc. items: [{ rel, scale }] (scale ≥ 0.999 = ảnh gốc). Trả về { results, entry } với entry
 * để ghi Lịch sử: mỗi ảnh có bản chụp trước lần này (undoFile) nên hoàn tác trả đúng trạng thái trước đó.
 * editor: { refresh(url), setSpriteCustom(nodeId, frameUuid) → Promise<boolean>, saveScene() } (main.js cung cấp).
 */
async function applyResize(projectRoot, { items, fixSizeMode, convert, webpQuality }, editor) {
  // convert: danh sách "file#index" sprite được phép đổi sang CUSTOM (panel chọn); không truyền = mọi sprite RAW / TRIMMED.
  const allowed = Array.isArray(convert) ? new Set(convert) : null;
  const assetsRoot = path.join(projectRoot, 'assets');
  const stamp = `${Date.now().toString(36)}`;
  const undoRoot = path.join(projectRoot, UNDO_DIR, stamp);
  const jobs = [];
  const results = [];
  const historyItems = [];
  for (const item of items || []) {
    const relPath = String(item.rel || '').replace(/\\/g, '/');
    const file = path.resolve(assetsRoot, relPath);
    if (!file.startsWith(path.resolve(assetsRoot) + path.sep) || !IMAGE_EXT.includes(path.extname(file).toLowerCase())) {
      results.push({ rel: relPath, error: 'Đường dẫn ảnh không hợp lệ.' });
      continue;
    }
    const ext = path.extname(file).toLowerCase();
    const backup = path.join(projectRoot, BACKUP_DIR, relPath);
    const before = await readImageMeta(file, ext);
    // Chụp trạng thái hiện tại để hoàn tác lần này.
    const undoFile = path.join(undoRoot, relPath);
    await fs.mkdir(path.dirname(undoFile), { recursive: true });
    await fs.copyFile(file, undoFile);
    const scale = Math.max(0.05, Math.min(1, Number(item.scale) || 1));
    const hasBackup = await pathExists(backup);
    const historyItem = { rel: relPath, url: `db://assets/${relPath}`, before: before && [before.width, before.height], undoFile: rel(projectRoot, undoFile), hadBackup: hasBackup };
    if (scale >= 0.999) {
      if (hasBackup) {
        // Giữ bản gốc dự phòng trong thư mục hoàn tác: hoàn tác lần "trả ảnh gốc" cần đặt lại nó.
        const savedBackup = path.join(undoRoot, '__originals', relPath);
        await fs.mkdir(path.dirname(savedBackup), { recursive: true });
        await fs.copyFile(backup, savedBackup);
        historyItem.savedBackup = rel(projectRoot, savedBackup);
        await fs.copyFile(backup, file);
        await fs.rm(backup, { force: true });
      }
      const after = await readImageMeta(file, ext);
      results.push({ rel: relPath, restored: true, width: after.width, height: after.height });
      historyItem.after = [after.width, after.height];
      historyItems.push(historyItem);
      continue;
    }
    if (!hasBackup) {
      await fs.mkdir(path.dirname(backup), { recursive: true });
      await fs.copyFile(file, backup);
    }
    const orig = await readImageMeta(backup, ext);
    const width = Math.max(1, Math.round(orig.width * scale));
    const height = Math.max(1, Math.round(orig.height * scale));
    jobs.push({ id: relPath, input: backup, output: file, width, height, webpQuality: webpQuality || 0 });
    historyItem.after = [width, height];
    historyItems.push(historyItem);
  }
  if (jobs.length) {
    const out = await runWorker(path.join(__dirname, 'resize-worker.js'), { sharpAnchors: sharpAnchors(), images: jobs }, { workDir: workDir(projectRoot, 'resize') });
    for (const job of jobs) {
      const result = out.images[job.id] || { error: 'Không có kết quả.' };
      results.push({ rel: job.id, ...result });
    }
  }
  for (const item of historyItems) {
    const stat = await fs.stat(path.resolve(assetsRoot, item.rel)).catch(() => null);
    item.afterBytes = stat ? stat.size : 0;
    item.afterMtimeMs = stat ? stat.mtimeMs : 0;
  }

  // Sprite RAW / TRIMMED dùng các ảnh vừa thu nhỏ → CUSTOM (giữ kích thước node như trước).
  const sizeModeChanges = [];
  if (fixSizeMode) {
    const shrunk = new Set(results.filter((result) => !result.error && !result.restored).map((result) => result.rel));
    if (shrunk.size) {
      const { images } = await scanImages(projectRoot);
      const byFile = new Map();
      for (const image of images.filter((entry) => shrunk.has(entry.rel))) {
        for (const sprite of image.sprites.filter((entry) => entry.sizeMode !== 0 && (!allowed || allowed.has(`${entry.file}#${entry.index}`)))) {
          if (!byFile.has(sprite.file)) byFile.set(sprite.file, []);
          byFile.get(sprite.file).push({ ...sprite, uuid: image.uuid });
        }
      }
      let sceneTouched = false;
      for (const [fileRel, sprites] of byFile) {
        const abs = path.join(projectRoot, fileRel);
        // Scene đang mở: sửa qua editor (sửa file thì editor sẽ ghi đè khi lưu scene).
        if (fileRel.toLowerCase().endsWith('.scene') && editor && editor.setSpriteCustom) {
          let viaEditor = 0;
          for (const sprite of sprites) {
            if (sprite.nodeId && await editor.setSpriteCustom(sprite.nodeId, sprite.uuid)) {
              viaEditor++;
              sizeModeChanges.push({ file: fileRel, node: sprite.node, via: 'editor' });
            }
          }
          if (viaEditor === sprites.length) { sceneTouched = true; continue; }
          if (viaEditor) { sceneTouched = true; }
        }
        const doc = await readJson(abs);
        if (!Array.isArray(doc)) continue;
        let changed = 0;
        for (const sprite of sprites) {
          const object = doc[sprite.index];
          if (object && object.__type__ === 'cc.Sprite' && object._sizeMode !== 0 && object._spriteFrame && baseUuid(object._spriteFrame.__uuid__) === sprite.uuid) {
            object._sizeMode = 0;
            changed++;
            sizeModeChanges.push({ file: fileRel, node: sprite.node, via: 'file' });
          }
        }
        if (changed) {
          await fs.writeFile(abs, JSON.stringify(doc, null, 2), 'utf8');
          if (editor) await editor.refresh(`db://${fileRel}`);
        }
      }
      if (sceneTouched && editor && editor.saveScene) await editor.saveScene();
    }
  }
  if (editor) {
    for (const item of historyItems) await editor.refresh(item.url);
  }
  const done = historyItems.filter((item) => !results.find((result) => result.rel === item.rel && result.error));
  const entry = done.length ? {
    kind: 'image-resize',
    title: `Thu nhỏ ${done.length} ảnh`,
    detail: done.slice(0, 6).map((item) => `${item.rel.split('/').pop()} ${item.before ? item.before.join('×') : '?'} → ${item.after.join('×')}`).join(', ')
      + (done.length > 6 ? ` … +${done.length - 6}` : '')
      + (sizeModeChanges.length ? ` · ${sizeModeChanges.length} sprite → CUSTOM` : ''),
    items: done,
    sizeModeChanges,
  } : null;
  return { results, entry, sizeModeChanges };
}

/** Hoàn tác một lần thu nhỏ: chép bản chụp trước lần đó về. Sprite đã đổi sang CUSTOM giữ nguyên (vẫn đúng kích thước). */
async function undoResize(projectRoot, entry, force, editor) {
  const assetsRoot = path.join(projectRoot, 'assets');
  const conflicts = [];
  const errors = [];
  let restored = 0;
  for (const item of entry.items || []) {
    const file = path.resolve(assetsRoot, item.rel);
    const stat = await fs.stat(file).catch(() => null);
    if (stat && !force && item.afterMtimeMs && (Math.abs(stat.mtimeMs - item.afterMtimeMs) > 2 || stat.size !== item.afterBytes)) {
      conflicts.push(`${item.rel}: ảnh đã bị sửa sau lần thu nhỏ này`);
    }
  }
  if (conflicts.length && !force) {
    return { ok: false, needsForce: true, conflicts };
  }
  for (const item of entry.items || []) {
    const file = path.resolve(assetsRoot, item.rel);
    const undoFile = path.join(projectRoot, item.undoFile);
    const backup = path.join(projectRoot, BACKUP_DIR, item.rel);
    try {
      await fs.copyFile(undoFile, file);
      // Trước lần này ảnh còn là bản gốc → bỏ bản gốc dự phòng để trạng thái về đúng "chưa thu nhỏ".
      if (!item.hadBackup) await fs.rm(backup, { force: true });
      else if (item.savedBackup && !await pathExists(backup)) {
        await fs.mkdir(path.dirname(backup), { recursive: true });
        await fs.copyFile(path.join(projectRoot, item.savedBackup), backup);
      }
      restored++;
      if (editor) await editor.refresh(item.url);
    } catch (error) {
      errors.push(`${item.rel}: ${error.message || error}`);
    }
  }
  if (errors.length) {
    return { ok: false, partial: restored > 0, restored, errors, error: errors.join('\n') };
  }
  return { ok: true, restored };
}

/**
 * Gộp số đo thật từ scene đang mở (scene.js measureSprites) vào danh sách ảnh: drawn = sprite vẽ to nhất
 * { width, height, node, camera } (px trên màn thiết kế), drawnRatio = bề rộng vẽ / bề rộng ảnh GỐC (1 = ảnh gốc
 * vừa khít màn thiết kế; > 1 = ảnh gốc đã bị phóng), blowUp = bề rộng vẽ / bề rộng ảnh HIỆN TẠI (> 1 = đang phóng).
 * Ảnh không có sprite nào trong scene đang mở giữ số ước tính tĩnh (measured = false).
 */
function applyMeasurements(images, measures, design) {
  const byUuid = new Map();
  for (const item of measures || []) {
    if (!byUuid.has(item.uuid)) byUuid.set(item.uuid, []);
    byUuid.get(item.uuid).push(item);
  }
  for (const image of images) {
    const list = byUuid.get(image.uuid) || [];
    image.measured = list.length > 0;
    image.drawnList = list.sort((left, right) => right.width * right.height - left.width * left.height).slice(0, 12);
    image.design = design || null;
    if (!list.length) {
      // Số ước tính tĩnh (chỉ node × scale của chính node) sai nhiều: không đo được thì không hiện.
      image.drawn = null;
      image.drawnRatio = 0;
      image.blowUp = 0;
      continue;
    }
    const top = image.drawnList[0];
    image.drawn = top;
    image.drawnRatio = top.width / (image.origWidth || 1);
    image.blowUp = top.width / (image.width || 1);
  }
  return images;
}

/**
 * Ước tính byte ảnh trong file gửi mạng ở lần build tới: Cocos xuất ảnh (Texture Compress theo preset của .meta nếu bật),
 * playable-ads-builder nén file đó sang WebP (chất lượng của build task) rồi zip + base122 (×8/7, panel nhân).
 * Đã đối chiếu với HTML thật: trùng từng byte (90/90 ảnh), kể cả ảnh vừa thu nhỏ.
 * items: [{ rel, scale }] → { "rel|scale": { now, after } } (byte WebP trong zip, chưa ×8/7).
 */
async function estimateBytes(projectRoot, items, webpQuality) {
  const assetsRoot = path.join(projectRoot, 'assets');
  const presets = await readPresets(projectRoot).catch(() => []);
  const tempDir = workDir(projectRoot, 'resize', `est-${Date.now().toString(36)}`);
  await fs.mkdir(tempDir, { recursive: true });
  // jobs: { id, input, width, height, pre } — cần "prepare" khi phải thu nhỏ hoặc có Texture Compress.
  const jobs = [];
  let n = 0;
  for (const item of items || []) {
    const relPath = String(item.rel || '').split('\\').join('/');
    const file = path.resolve(assetsRoot, relPath);
    const ext = path.extname(file).toLowerCase();
    if (!file.startsWith(path.resolve(assetsRoot) + path.sep) || !IMAGE_EXT.includes(ext) || !await pathExists(file)) continue;
    const backup = path.join(projectRoot, BACKUP_DIR, relPath);
    const original = await pathExists(backup) ? backup : file;
    const orig = await readImageMeta(original, ext);
    // Ước tính cho LẦN BUILD TỚI theo cấu hình hiện tại (Texture Compress trong .meta + chất lượng của build task).
    const meta = await readJson(`${file}.meta`);
    const settings = meta && meta.userData && meta.userData.compressSettings;
    const preset = settings && settings.useCompressTexture ? findPreset(presets, settings.presetId) : null;
    const pre = preset ? presetToEncodeOptions(preset, 'web') : null;
    const scale = Math.max(0.05, Math.min(1, Number(item.scale) || 1));
    const key = `${relPath}|${Number(item.scale) || 1}`;
    jobs.push({ id: `${key}|now`, input: file, pre, prepared: path.join(tempDir, `${n++}.png`) });
    jobs.push({
      id: `${key}|after`, input: original, pre, prepared: path.join(tempDir, `${n++}.png`),
      width: scale < 0.999 ? Math.max(1, Math.round(orig.width * scale)) : 0,
      height: scale < 0.999 ? Math.max(1, Math.round(orig.height * scale)) : 0,
    });
  }
  const result = {};
  if (!jobs.length) return result;
  const workerPath = path.join(__dirname, 'resize-worker.js');
  const work = workDir(projectRoot, 'resize');
  try {
    // Lượt 1 (sharp của Editor): thu nhỏ / Texture Compress.
    const needPrepare = jobs.filter((job) => job.pre || job.width);
    const prepared = needPrepare.length
      ? (await runWorker(workerPath, { mode: 'prepare', sharpAnchors: sharpAnchors(), images: needPrepare }, { workDir: work })).images
      : {};
    // Lượt 2 (sharp của playable-ads-builder, như lúc xuất): nén WebP.
    const builderAnchor = path.join(projectRoot, 'extensions', 'playable-ads-builder', 'node_modules', 'anchor.js');
    const webpJobs = [];
    const finals = {};
    for (const job of jobs) {
      const prep = prepared[job.id];
      if (prep && prep.final != null) { finals[job.id] = prep.final; continue; }
      webpJobs.push({ id: job.id, input: prep && prep.prepared ? prep.prepared : job.input, webpQuality });
    }
    const webp = webpJobs.length
      ? (await runWorker(workerPath, { mode: 'webp', sharpAnchors: [builderAnchor, ...sharpAnchors()], images: webpJobs }, { workDir: work })).images
      : {};
    for (const job of jobs) {
      const cut = job.id.lastIndexOf('|');
      const key = job.id.slice(0, cut);
      const kind = job.id.slice(cut + 1);
      const value = finals[job.id] != null ? { bytes: finals[job.id] } : webp[job.id];
      result[key] = result[key] || {};
      result[key][kind] = value && !value.error ? value.bytes : null;
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
  return result;
}

module.exports = {
  estimateBytes,
  applyMeasurements,
  BACKUP_DIR,
  scanImages,
  applyResize,
  undoResize,
};
