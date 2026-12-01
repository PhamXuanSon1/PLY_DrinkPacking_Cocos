'use strict';
/*
 * Ảnh / video đính kèm yêu cầu tạo creative (người dùng gọi chúng là #1, #2… trong yêu cầu).
 * Khác "đầu vào tham khảo": đây là một phần của yêu cầu (bố cục mong muốn, màu, vật thể, đoạn gameplay muốn giống).
 * Tool chép ảnh và tách frame video vào <job>/attachments/ để AI xem bằng Read; file gốc chỉ đọc.
 */
const fs = require('fs');
const path = require('path');
const { extractVideo } = require('./media');

const IMAGE_RE = /\.(png|jpe?g|webp|gif)$/i;
const VIDEO_RE = /\.(mp4|mov|webm|mkv|avi|m4v)$/i;
const MAX = 20;

function clean(p) {
    let s = String(p || '').trim().replace(/^["']+|["']+$/g, '').trim();
    if (/^file:\/\//i.test(s)) { try { s = require('url').fileURLToPath(s); } catch (e) { /* giữ nguyên */ } }
    return s;
}

/** Chuẩn hoá: chấp nhận chuỗi đường dẫn hoặc { path, note }. Bỏ trùng, bỏ rỗng. */
function normalize(list) {
    const out = [], seen = new Set();
    for (const it of Array.isArray(list) ? list : []) {
        const p = clean(typeof it === 'string' ? it : it && it.path);
        if (!p) continue;
        const key = path.resolve(p).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ path: p, note: String((it && it.note) || '').trim().slice(0, 500) });
    }
    return out;
}

function kindOf(p) { return IMAGE_RE.test(p) ? 'image' : VIDEO_RE.test(p) ? 'video' : ''; }

function validate(list) {
    const err = [];
    const a = normalize(list);
    if (a.length > MAX) err.push('Tối đa ' + MAX + ' ảnh / video đính kèm (đang có ' + a.length + ').');
    a.forEach((x, i) => {
        if (!fs.existsSync(x.path)) err.push('Đính kèm #' + (i + 1) + ': không thấy file ' + x.path);
        else if (!kindOf(x.path)) err.push('Đính kèm #' + (i + 1) + ': chỉ nhận ảnh (.png .jpg .webp .gif) hoặc video (.mp4 .mov .webm .mkv .avi .m4v): ' + x.path);
    });
    return err;
}

/**
 * Chép ảnh / tách video vào outDir. Trả về danh sách mục đã chuẩn bị (lưu vào index.json để chạy tiếp không làm lại).
 * @param {{ffmpeg?: string, report?: Function, onSpawn?: Function, checkStop?: Function, log?: Function}} ctx
 */
async function prepare(list, outDir, ctx = {}) {
    const a = normalize(list);
    fs.mkdirSync(outDir, { recursive: true });
    const items = [];
    for (let i = 0; i < a.length; i++) {
        const x = a[i], n = String(i + 1).padStart(2, '0'), kind = kindOf(x.path);
        const it = { n: i + 1, kind, src: x.path, note: x.note };
        if (ctx.report) ctx.report('Đính kèm #' + (i + 1), (i / a.length) * 100);
        if (kind === 'image') {
            it.file = path.join(outDir, n + path.extname(x.path).toLowerCase().replace('.jpeg', '.jpg'));
            fs.copyFileSync(x.path, it.file);
        } else if (kind === 'video') {
            if (!ctx.ffmpeg) { it.error = 'không có ffmpeg: chưa tách được frame'; if (ctx.log) ctx.log('Đính kèm #' + (i + 1) + ': không có ffmpeg, AI không xem được video này. Cài: winget install Gyan.FFmpeg'); }
            else {
                it.dir = path.join(outDir, n + '_video');
                try {
                    const info = await extractVideo(ctx.ffmpeg, x.path, it.dir, () => { }, ctx.onSpawn);
                    Object.assign(it, { duration: info.duration, frames: info.frames, sheets: info.sheets });
                } catch (e) { it.error = e.message; if (ctx.log) ctx.log('Đính kèm #' + (i + 1) + ': ' + e.message); }
            }
        }
        if (ctx.checkStop) ctx.checkStop();
        items.push(it);
    }
    fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(items, null, 1));
    return items;
}

/** Mỗi đính kèm một dòng markdown. rel(p) đổi đường dẫn tuyệt đối thành tương đối với project; label(n) đặt tên mục (mặc định #n). */
function listLines(items, rel, label) {
    const L = label || ((n) => '#' + n);
    return (items || []).map((it) => {
        const note = it.note ? ' · ghi chú của người dùng: "' + it.note.replace(/"/g, '\'') + '"' : '';
        if (it.kind === 'image') return `- **${L(it.n)}** ảnh: \`${rel(it.file)}\`${note}`;
        if (it.error || !it.dir) return `- **${L(it.n)}** video \`${it.src}\` (${it.error || 'chưa tách'}: tự tách bằng ffmpeg nếu có, không thì dựa vào ghi chú)${note}`;
        return `- **${L(it.n)}** video ${it.duration ? it.duration.toFixed(1) + ' s' : ''}: \`${rel(path.join(it.dir, 'index.md'))}\` (contact sheet \`${rel(path.join(it.dir, 'sheets'))}/\`, frame \`${rel(path.join(it.dir, 'frames'))}/\`)${note}`;
    });
}

/** Mục "Ảnh / video đính kèm" cho prompt tạo / duyệt creative. */
function toMarkdown(items, rel) {
    if (!items || !items.length) return '';
    const lines = listLines(items, rel);
    return [
        '## Ảnh / video đính kèm yêu cầu',
        '',
        'Người dùng đính kèm các file dưới đây **như một phần của yêu cầu** (trong yêu cầu gọi là #1, #2…; mục nào có ghi chú thì ghi chú nói nó dùng để làm gì). Xem **hết** bằng Read trước khi lên kế hoạch: ảnh xem trực tiếp; video xem contact sheet trước, frame chi tiết khi cần.',
        '',
        ...lines,
        '',
        'Lấy từ đính kèm đúng thứ người dùng muốn (bố cục, màu, vật thể, độ khó, nhịp…) và diễn đạt bằng dữ liệu của hợp đồng. Đính kèm trái với luật cốt lõi hoặc phạm vi: làm phần làm được, ghi phần thiếu vào báo cáo. `notes` của creative ghi đã theo đính kèm nào (#N).',
        '',
    ].join('\n');
}

module.exports = { normalize, validate, prepare, listLines, toMarkdown, kindOf, MAX, IMAGE_RE, VIDEO_RE };
