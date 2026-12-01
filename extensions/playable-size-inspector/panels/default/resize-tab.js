'use strict';

/**
 * Tối ưu → Ảnh: phần "thu nhỏ độ phân giải", gắn vào chính tab Ảnh (texture-tab.js) chứ không có tab riêng.
 * Dùng chung dấu tick của tab Ảnh; thanh "Thu nhỏ" thu nhỏ các ảnh đã tick, khung Chi tiết có mục thu nhỏ cho ảnh
 * đang chọn, ô ảnh trong lưới ghi kích thước / tỉ lệ đã thu nhỏ.
 *
 * Ít pixel hơn = file gửi mạng nhẹ hơn và lúc mở game giải mã + đẩy lên GPU ít hơn. Ảnh gốc giữ ở
 * temp/asset-optimize/originals, mọi tỉ lệ tính từ ảnh gốc (100% = trả ảnh gốc). Sprite RAW / TRIMMED được đổi
 * sang CUSTOM để giữ kích thước trên màn. Ghi qua main.js (resize-scan / resize-apply), hoàn tác trong Lịch sử.
 */

const { formatBytes } = require('../../lib/build-scan');

const PACKAGE_NAME = 'playable-size-inspector';
const SCALES = [1, 0.9, 0.8, 0.75, 0.7, 0.6, 0.5, 0.4];
/** Ảnh từ chừng này pixel trở lên coi là "nhiều pixel" (bộ lọc của tab Ảnh). */
const BIG_PIXELS = 500000;

const SELECTORS = {
  rsSummary: '#rs-summary',
  rsFix: '#rs-fix',
  rsBulk: '#rs-bulk',
  rsApply: '#rs-apply',
};

const pct = (value) => `${Math.round(value * 100)}%`;
const mpx = (pixels) => `${(pixels / 1e6).toFixed(pixels >= 1e6 ? 1 : 2)} Mpx`;
const sameScale = (left, right) => Math.abs(left - right) < 0.005;
const spriteKey = (sprite) => `${sprite.file}#${sprite.index}`;

/** Sprite RAW / TRIMMED có đổi sang CUSTOM không: mặc định có, trừ khi ảnh còn được gán qua code (code có thể tự canh theo kích thước ảnh). */
function willConvert(state, image, sprite) {
  const key = spriteKey(sprite);
  return state.convert.has(key) ? state.convert.get(key) : image.props.length === 0;
}

function imageFor(panel, url) {
  const state = panel.state.resize;
  return state && state.byUrl ? state.byUrl.get(url) || null : null;
}

function setup(panel, helpers) {
  const $ = panel.$;
  const { escapeHtml, setStatus, onAction } = helpers;
  const state = {
    scanned: false,
    busy: false,
    images: [],
    byUrl: new Map(),
    /** "file#index" sprite -> có đổi sang CUSTOM không (ghi đè mặc định của willConvert). */
    convert: new Map(),
    stamp: Date.now(),
    /** "rel|scale" -> { now, after } byte WebP trong zip (resize-estimate), null = đang tính. */
    estimates: new Map(),
    quality: 0,
  };
  panel.state.resize = state;

  /** Ước tính byte trong HTML cho các cặp (ảnh, tỉ lệ) chưa có; gom vào một hàng đợi, xong thì vẽ lại thanh + chi tiết. */
  let estimateTimer = null;
  let estimating = false;
  const queue = new Map();
  const flush = async () => {
    if (estimating || !queue.size) return;
    estimating = true;
    const todo = [...queue.values()];
    queue.clear();
    try {
      const result = await Editor.Message.request(PACKAGE_NAME, 'resize-estimate', { items: todo.map(({ image, scale }) => ({ rel: image.rel, scale })) });
      state.quality = result.quality;
      for (const { image, scale } of todo) {
        const value = (result.bytes || {})[`${image.rel}|${scale}`];
        // "now" giống nhau cho mọi tỉ lệ; "after" theo tỉ lệ của cặp này.
        state.estimates.set(`${image.rel}|${scale}`, value || { now: null, after: null });
      }
    } catch (error) {
      for (const { image, scale } of todo) state.estimates.set(`${image.rel}|${scale}`, { now: null, after: null, error: String(error && error.message || error) });
    }
    estimating = false;
    state.renderBar();
    if (panel.state.step === 'optimize' && panel.state.optimizeKind === 'texture') panel.renderDetail();
    if (queue.size) void flush();
  };
  state.requestEstimates = (pairs) => {
    for (const { image, scale } of pairs) {
      const key = `${image.rel}|${scale}`;
      if (!image || state.estimates.has(key)) continue;
      state.estimates.set(key, null);
      queue.set(key, { image, scale });
    }
    if (!queue.size) return;
    clearTimeout(estimateTimer);
    estimateTimer = setTimeout(() => { void flush(); }, 200);
  };

  const checkedImages = () => {
    const texture = panel.state.texture;
    if (!texture) return [];
    return [...texture.checked].map((url) => state.byUrl.get(url)).filter((image) => image && !image.atlas);
  };

  state.renderBar = () => {
    const fit = $.rsBulk.value === 'fit';
    const scaleOf = (image) => (fit ? Math.round(sharpScale(image) * 100) / 100 : Number($.rsBulk.value) || 0);
    const scale = fit ? 1 : Number($.rsBulk.value) || 0;
    const checked = checkedImages();
    const changes = (fit || scale) ? checked.filter((image) => scaleOf(image) && !sameScale(scaleOf(image), image.appliedScale)) : [];
    $.rsApply.disabled = state.busy || !changes.length;
    $.rsApply.textContent = changes.length ? `Thu nhỏ ${changes.length} ảnh` : 'Thu nhỏ';
    if (!state.scanned) {
      $.rsSummary.textContent = 'Đang đọc kích thước ảnh...';
      return;
    }
    const used = state.images.filter((image) => image.inScenes && !image.atlas);
    const now = used.reduce((sum, image) => sum + image.width * image.height, 0);
    const orig = used.reduce((sum, image) => sum + image.origWidth * image.origHeight, 0);
    let text = `<b>Độ phân giải</b> · ảnh scene / prefab dùng: <b>${escapeHtml(mpx(now))}</b> phải giải mã lúc mở`
      + (orig !== now ? ` <span class="muted">(gốc ${escapeHtml(mpx(orig))})</span>` : '');
    if (checked.length) {
      const before = checked.reduce((sum, image) => sum + image.width * image.height, 0);
      text += ` · đã tick ${checked.length} ảnh: ${escapeHtml(mpx(before))}`;
      if (fit || scale) {
        const after = checked.reduce((sum, image) => { const s = scaleOf(image) || image.appliedScale; return sum + Math.round(image.origWidth * s) * Math.round(image.origHeight * s); }, 0);
        text += ` → <b>${escapeHtml(mpx(after))}</b> ${fit ? 'khi vừa khít màn' : `ở ${pct(scale)}`}`;
      }
      const pairs = checked.map((image) => ({ image, scale: Math.round(((fit || scale) ? (scaleOf(image) || image.appliedScale) : image.appliedScale) * 100) / 100 }));
      state.requestEstimates(pairs);
      const values = pairs.map(({ image, scale: s }) => state.estimates.get(`${image.rel}|${s}`));
      if (values.every((value) => value && value.now != null && value.after != null)) {
        const k = 8 / 7;
        const nowBytes = values.reduce((sum, value) => sum + value.now, 0) * k;
        const afterBytes = values.reduce((sum, value) => sum + value.after, 0) * k;
        text += ` · trong HTML ≈ ${escapeHtml(formatBytes(nowBytes))}${(fit || scale) ? ` → <b>${escapeHtml(formatBytes(afterBytes))}</b>` : ''} <span class="muted">(WebP q${state.quality})</span>`;
      } else {
        text += ' · <span class="muted">đang tính dung lượng...</span>';
      }
      const blurry = checked.filter((image) => image.measured && (fit ? false : (scale ? image.drawn.width / (image.origWidth * scale) : image.blowUp) >= 1.25)).length;
      if (blurry) text += ` · <span class="warn">${blurry} ảnh sẽ bị phóng ≥ ×1.25 (mờ)</span>`;
      const raw = checked.reduce((sum, image) => sum + image.sprites.filter((sprite) => sprite.sizeMode !== 0 && !willConvert(state, image, sprite)).length, 0);
      if (raw && (fit || (scale && scale < 0.999))) text += ` · <span class="warn">${raw} sprite giữ RAW</span>`;
    }
    $.rsSummary.innerHTML = text;
  };

  state.scan = async ({ silent } = {}) => {
    try {
      const result = await Editor.Message.request(PACKAGE_NAME, 'resize-scan');
      state.images = result.images || [];
      state.byUrl = new Map(state.images.map((image) => [image.url, image]));
      state.scanned = true;
      state.stamp = Date.now();
      state.estimates.clear();
    } catch (error) {
      if (!silent) setStatus(`Không đọc được kích thước ảnh: ${error.message || error}`);
    }
    state.renderBar();
    const texture = panel.state.texture;
    if (texture && texture.scanned && texture.refresh) texture.refresh();
    if (panel.state.step === 'optimize' && panel.state.optimizeKind === 'texture') panel.renderDetail();
  };

  /** items: [{ image, scale }]. Hỏi lại, áp dụng, ghi Lịch sử, quét lại. */
  state.apply = async (items) => {
    const list = items.filter(({ image, scale }) => image && !image.atlas && !sameScale(scale, image.appliedScale));
    if (!list.length || state.busy) return;
    const fix = $.rsFix.checked;
    const shrinking = list.filter(({ scale }) => scale < 0.999);
    const convert = [];
    let kept = 0;
    for (const { image } of shrinking) {
      for (const sprite of image.sprites.filter((entry) => entry.sizeMode !== 0)) {
        if (fix && willConvert(state, image, sprite)) convert.push(spriteKey(sprite)); else kept++;
      }
    }
    const coded = shrinking.filter(({ image }) => image.props.length).length;
    const notes = [];
    if (convert.length) notes.push(`${convert.length} sprite RAW / TRIMMED sẽ đổi sang CUSTOM để giữ kích thước (scene đang mở được lưu lại).`);
    if (kept) notes.push(fix
      ? `${kept} sprite giữ RAW (ảnh gán qua code): chỉ đúng nếu code tự canh theo tỉ lệ ảnh.`
      : `${kept} sprite RAW / TRIMMED sẽ vẽ nhỏ lại (chưa tick "Giữ kích thước sprite").`);
    if (coded) notes.push(`${coded} ảnh được gán qua code: xem lại trong preview, nếu code lấy kích thước theo ảnh thì hình sẽ nhỏ lại.`);
    const lines = list.slice(0, 10).map(({ image, scale }) => `• ${image.rel.split('/').pop()}: ${pct(image.appliedScale)} → ${pct(scale)}`);
    if (!window.confirm(`Thu nhỏ / đổi ${list.length} ảnh?\n${lines.join('\n')}${list.length > 10 ? `\n… +${list.length - 10}` : ''}${notes.length ? `\n\n${notes.join('\n')}` : ''}\n\nẢnh gốc giữ ở temp/asset-optimize/originals, hoàn tác được trong Lịch sử.`)) return;
    state.busy = true;
    state.renderBar();
    setStatus(`Đang thu nhỏ ${list.length} ảnh...`);
    try {
      const result = await Editor.Message.request(PACKAGE_NAME, 'resize-apply', {
        items: list.map(({ image, scale }) => ({ rel: image.rel, scale })),
        fixSizeMode: fix,
        convert,
      });
      const failed = (result.results || []).filter((item) => item.error);
      const message = `Đã đổi ${list.length - failed.length} ảnh${result.sizeModeChanges && result.sizeModeChanges.length ? `, ${result.sizeModeChanges.length} sprite → CUSTOM` : ''}${failed.length ? ` · ${failed.length} lỗi: ${failed[0].rel}: ${failed[0].error}` : ''}. Build lại để thấy giảm bao nhiêu.`;
      if (result.historyId) helpers.offerUndo(result.historyId, message);
      else setStatus(message);
    } catch (error) {
      setStatus(`Thu nhỏ lỗi: ${error.message || error}`);
    } finally {
      state.busy = false;
      await state.scan({ silent: true });
      // Ảnh đổi file: tab Ảnh quét lại dung lượng nguồn.
      const texture = panel.state.texture;
      if (texture && texture.scan) void texture.scan({ silent: true });
    }
  };

  $.rsBulk.innerHTML = `<option value="">— tỉ lệ —</option><option value="fit" title="Mỗi ảnh tới tỉ lệ vừa khít chỗ nó được vẽ trên màn thiết kế (đo trong scene đang mở): không phải phóng nên không mờ">Vừa khít màn (mỗi ảnh)</option>${SCALES.map((scale) => `<option value="${scale}">${pct(scale)}${scale === 1 ? ' (ảnh gốc)' : ''}</option>`).join('')}`;
  $.rsBulk.addEventListener('change', () => state.renderBar());
  $.rsFix.addEventListener('change', () => { state.renderBar(); panel.renderDetail(); });
  onAction($.rsApply, () => {
    const value = $.rsBulk.value;
    if (value === 'fit') {
      // Mỗi ảnh tới đúng tỉ lệ vừa khít chỗ vẽ của nó (đo trong scene); ảnh chưa đo được thì bỏ qua.
      void state.apply(checkedImages().filter((image) => sharpScale(image)).map((image) => ({ image, scale: Math.round(sharpScale(image) * 100) / 100 })));
      return;
    }
    const scale = Number(value);
    if (!scale) return;
    void state.apply(checkedImages().map((image) => ({ image, scale })));
  });

  state.renderBar();
  void state.scan({ silent: true });
}

/** Tỉ lệ thu nhỏ mà ảnh vẫn vừa khít chỗ vẽ trên màn thiết kế (không phải phóng): min(1, vẽ / gốc). */
function sharpScale(image) {
  return image && image.measured && image.drawnRatio ? Math.min(1, image.drawnRatio) : 0;
}

/** Ảnh đang bị phóng khi vẽ (ảnh hiện tại nhỏ hơn chỗ vẽ): ≥ 1.25 lần thì nhìn rõ là mờ. */
function blowUpLabel(image) {
  if (!image || !image.measured || image.blowUp < 1.25) return null;
  return { text: `phóng ×${image.blowUp.toFixed(1)}`, className: image.blowUp >= 1.6 ? 'error' : 'warn' };
}

function drawnTitle(image) {
  if (!image.measured) return 'Chưa đo được (không có sprite nào dùng ảnh này trong scene đang mở).';
  const design = image.design ? `${image.design.width}×${image.design.height}` : 'thiết kế';
  return `Đo trong scene đang mở: sprite to nhất (${image.drawn.node}) vẽ ${image.drawn.width}×${image.drawn.height} px trên màn ${design} (máy ~1080 px bề ngang thấy gần đúng như vậy).`
    + `\nẢnh hiện tại ${image.width}×${image.height}: ${image.blowUp > 1.01 ? `bị phóng ×${image.blowUp.toFixed(2)} khi vẽ` : 'không phải phóng'}.`
    + `\nThu nhỏ tới ${pct(sharpScale(image))} ảnh gốc vẫn vừa khít, nhỏ hơn nữa là bắt đầu mờ.`
    + (image.props.length ? '\nẢnh còn được gán qua code: kích thước lúc chạy có thể khác.' : '');
}

/** Dòng kích thước cho ô ảnh trong lưới của tab Ảnh. */
function tileInfo(panel, url, escapeHtml) {
  const image = imageFor(panel, url);
  if (!image) return '';
  const scaled = image.appliedScale < 0.999;
  const blow = blowUpLabel(image);
  const title = `${image.width}×${image.height} px${scaled ? ` (${pct(image.appliedScale)} của ảnh gốc ${image.origWidth}×${image.origHeight})` : ''}\n${drawnTitle(image)}`;
  const drawn = image.measured ? ` · vẽ ${image.drawn.width}×${image.drawn.height}` : '';
  return `<div class="img-res" title="${escapeHtml(title)}">${image.width}×${image.height}${scaled ? ` · <b>${pct(image.appliedScale)}</b>` : ''}${drawn}${blow ? ` <span class="img-badge ${blow.className}">${escapeHtml(blow.text)}</span>` : ''}</div>`;
}

/** Bộ lọc "Nhiều pixel" của tab Ảnh. */
function isBig(panel, url) {
  const image = imageFor(panel, url);
  return !!image && image.origWidth * image.origHeight >= BIG_PIXELS;
}

/** Mục "Thu nhỏ độ phân giải" trong khung Chi tiết của tab Ảnh: một dòng thông số + một hàng nút tỉ lệ (kèm byte) + Áp dụng. */
function detailSection(panel, helpers, url) {
  const { escapeHtml } = helpers;
  const state = panel.state.resize;
  const image = imageFor(panel, url);
  if (!state || !state.scanned) return '<div class="d-section rs-detail"><div class="detail-title">Thu nhỏ độ phân giải</div><div class="muted small">Đang đọc kích thước ảnh...</div></div>';
  if (!image) return '';
  const modeName = (mode) => ({ 0: 'CUSTOM', 1: 'TRIMMED', 2: 'RAW' }[mode] || String(mode));
  const fix = panel.$.rsFix.checked;
  const k = 8 / 7;
  const sharp = Math.round(sharpScale(image) * 100) / 100;
  const current = Math.round(image.appliedScale * 100) / 100;
  if (!state.picked || state.picked.url !== url) state.picked = { url, scale: current };
  const picked = state.picked.scale;

  // Dòng thông số (giải thích nằm ở tooltip).
  const facts = [
    `<span title="Ảnh hiện tại${image.appliedScale < 0.999 ? ` = ${pct(image.appliedScale)} của ảnh gốc ${image.origWidth}×${image.origHeight}` : ' (ảnh gốc)'}">${image.width}×${image.height}${image.appliedScale < 0.999 ? ` <span class="muted">/ ${image.origWidth}×${image.origHeight}</span>` : ''}</span>`,
  ];
  if (image.measured) {
    facts.push(`<span title="${escapeHtml(drawnTitle(image))}">vẽ ${image.drawn.width}×${image.drawn.height}</span>`);
    const blow = blowUpLabel(image);
    if (blow) facts.push(`<span class="img-badge ${blow.className}" title="${escapeHtml(drawnTitle(image))}">${escapeHtml(blow.text)}</span>`);
  }
  if (image.props.length) facts.push('<span class="img-badge warn" title="Ảnh được gán qua code: kích thước lúc chạy có thể khác, xem lại trong preview sau khi thu nhỏ.">gán qua code</span>');

  let controls = '';
  if (image.atlas) {
    controls = '<div class="muted small" title="Toạ độ vùng trong .atlas tính theo px nên không thu nhỏ được.">Trang atlas: không thu nhỏ được.</div>';
  } else {
    const scales = [...new Set([1, 0.9, 0.8, 0.75, 0.7, 0.6, 0.5, ...(sharp ? [sharp] : []), current])].sort((left, right) => right - left);
    state.requestEstimates(scales.map((scale) => ({ image, scale })));
    // Tỉ lệ đang dùng: số của chính file hiện tại (có thể do công cụ khác thu nhỏ, cách co ảnh hơi khác).
    const rawOf = (scale) => {
      const value = state.estimates.get(`${image.rel}|${scale}`);
      if (!value) return undefined;
      const bytes = sameScale(scale, current) ? value.now : value.after;
      return bytes != null ? bytes * k : null;
    };
    const bytesOf = (scale) => { const bytes = rawOf(scale); return bytes === undefined ? '…' : bytes === null ? '?' : formatBytes(bytes); };
    const nowValue = state.estimates.get(`${image.rel}|${current}`);
    const nowBytes = nowValue && nowValue.now != null ? nowValue.now * k : 0;
    const chip = (scale) => {
      const after = rawOf(scale) || 0;
      const bigger = nowBytes && after && after > nowBytes * 1.02;
      const blurry = image.measured && image.drawn.width / (image.origWidth * scale) >= 1.25;
      const tips = [
        `${Math.round(image.origWidth * scale)}×${Math.round(image.origHeight * scale)} px`,
        `Trong HTML ≈ ${bytesOf(scale)} (WebP q${state.quality || '?'} như playable-ads-builder, kể cả Texture Compress, ×8/7 base122)`,
        bigger ? 'Nặng hơn hiện tại: ảnh co lại sinh thêm màu trung gian, WebP khó nén hơn.' : '',
        blurry ? `Bị phóng ×${(image.drawn.width / (image.origWidth * scale)).toFixed(2)} khi vẽ: mờ.` : '',
        sharp && sameScale(scale, sharp) ? 'Vừa khít chỗ vẽ trên màn thiết kế.' : '',
      ].filter(Boolean).join('\n');
      return `<button class="rs-chip ${sameScale(scale, picked) ? 'picked' : ''} ${sameScale(scale, current) ? 'current' : ''} ${blurry ? 'blurry' : ''} ${bigger ? 'bigger' : ''}" data-scale="${scale}" title="${escapeHtml(tips)}">
        <b>${pct(scale)}</b><span>${escapeHtml(bytesOf(scale))}</span></button>`;
    };
    const changed = !sameScale(picked, current);
    controls = `
      <div class="rs-chips">${scales.map(chip).join('')}</div>
      <div class="rs-apply-row">
        <span class="muted small">${changed ? `${pct(current)} → <b>${pct(picked)}</b>` : `đang ở ${pct(current)}`}${nowBytes ? ` · hiện ≈ ${escapeHtml(formatBytes(nowBytes))} trong HTML` : ''}</span>
        <button class="action-btn primary rs-one-apply" data-url="${escapeHtml(url)}" ${changed ? '' : 'disabled'}>Áp dụng</button>
      </div>`;
  }

  const sprites = image.sprites.map((sprite) => {
    const drawn = (image.drawnList || []).find((item) => item.node.split('/').pop() === sprite.node);
    return `<div class="rs-use" title="${escapeHtml(sprite.file.replace(/^assets\//, ''))}"><b>${escapeHtml(sprite.node || '?')}</b> <span class="muted">${escapeHtml(modeName(sprite.sizeMode))}${drawn ? ` · vẽ ${drawn.width}×${drawn.height}` : ''}</span>
      ${sprite.sizeMode !== 0 ? `<label class="check rs-conv-label" title="Khi thu nhỏ, đổi sprite sang CUSTOM giữ kích thước node. Bỏ tick nếu code tự canh sprite theo tỉ lệ ảnh."><input type="checkbox" class="rs-conv" data-key="${escapeHtml(spriteKey(sprite))}" ${fix && willConvert(state, image, sprite) ? 'checked' : ''} ${fix ? '' : 'disabled'}> → CUSTOM</label>` : ''}</div>`;
  }).join('');
  const props = image.props.slice(0, 20).map((prop) => `<div class="rs-use" title="${escapeHtml(prop.file.replace(/^assets\//, ''))}"><b>${escapeHtml(prop.type)}.${escapeHtml(prop.prop)}</b>${prop.node ? ` <span class="muted">${escapeHtml(prop.node)}</span>` : ''}</div>`).join('');
  return `
    <div class="d-section rs-detail">
      <div class="detail-title">Thu nhỏ độ phân giải</div>
      <div class="rs-facts">${facts.join('<span class="muted">·</span>')}</div>
      ${controls}
      ${image.sprites.length || image.props.length ? `<details class="rs-uses"><summary>Chỗ dùng (${image.sprites.length} sprite${image.props.length ? `, ${image.props.length} qua code` : ''})</summary>${sprites}${props}</details>` : ''}
    </div>`;
}

/** Gắn sự kiện cho mục thu nhỏ trong khung Chi tiết (một lần cho phần tử detail). */
function bindDetail(panel) {
  const detail = panel.$.detail;
  if (detail.dataset.rsBound) return;
  detail.dataset.rsBound = '1';
  detail.addEventListener('change', (event) => {
    const box = event.target;
    const state = panel.state.resize;
    if (!state || !box.classList || !box.classList.contains('rs-conv')) return;
    state.convert.set(box.dataset.key, box.checked);
    state.renderBar();
  });
  detail.addEventListener('click', (event) => {
    const state = panel.state.resize;
    if (!state || !event.target.closest) return;
    const chip = event.target.closest('.rs-chip');
    if (chip && state.picked) {
      state.picked.scale = Number(chip.dataset.scale);
      panel.renderDetail();
      return;
    }
    const button = event.target.closest('.rs-one-apply');
    if (!button || !state.picked) return;
    const image = imageFor(panel, button.dataset.url);
    if (image) void state.apply([{ image, scale: state.picked.scale }]);
  });
}

module.exports = {
  SELECTORS,
  setup,
  tileInfo,
  isBig,
  detailSection,
  bindDetail,
};
