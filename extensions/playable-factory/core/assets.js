'use strict';
/*
 * Thư mục asset cấp sẵn (đầu vào tuỳ chọn): người dùng đưa ảnh / âm thanh / font / model / spine… đã chuẩn bị cho
 * playable. Tool chỉ đọc, lập mục lục (loại, kích thước file, kích thước ảnh, tên file không hợp lệ) thành index.md
 * để AI biết có gì mà không phải tự duyệt cả thư mục. File này giống nhau ở playable-factory và playable-creative-factory.
 */
const fs = require('fs');
const path = require('path');

const KINDS = [
    ['image', 'Ảnh', /\.(png|jpe?g|webp|gif|bmp|tga|psd|svg)$/i],
    ['audio', 'Âm thanh', /\.(mp3|ogg|wav|m4a|aac|flac)$/i],
    ['font', 'Font', /\.(ttf|otf|woff2?|fnt)$/i],
    ['model', 'Model 3D', /\.(fbx|gltf|glb|obj|dae|blend)$/i],
    ['spine', 'Spine / atlas', /\.(skel|atlas|plist)$/i],
    ['anim', 'Animation', /\.(anim|controller)$/i],
    ['video', 'Video', /\.(mp4|mov|webm)$/i],
    ['prefab', 'Prefab / scene / material', /\.(prefab|scene|unity|mtl|mat|material|effect|shader|shadergraph)$/i],
    ['data', 'Dữ liệu', /\.(json|csv|txt|xml|ya?ml)$/i],
];
const SKIP = new Set(['.git', 'node_modules', 'Library', 'Temp', 'library', 'temp', '__MACOSX']);
const MAX_FILES = 20000;
const MAX_LIST = 400; // số dòng tối đa trong index.md (còn lại chỉ đếm)

function kindOf(f) {
    for (const [k, , re] of KINDS) if (re.test(f)) return k;
    return 'other';
}

function mb(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }

/** Kích thước ảnh từ header (PNG, JPEG, GIF, WebP, BMP); không đọc cả file. */
function imageSize(file) {
    let fd;
    try {
        fd = fs.openSync(file, 'r');
        const b = Buffer.alloc(65536);
        const n = fs.readSync(fd, b, 0, b.length, 0);
        if (n > 24 && b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
        if (n > 10 && b.toString('ascii', 0, 3) === 'GIF') return [b.readUInt16LE(6), b.readUInt16LE(8)];
        if (n > 26 && b.toString('ascii', 0, 2) === 'BM') return [b.readInt32LE(18), Math.abs(b.readInt32LE(22))];
        if (n > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
            const t = b.toString('ascii', 12, 16);
            if (t === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
            if (t === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
            if (t === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; }
        }
        if (n > 4 && b[0] === 0xff && b[1] === 0xd8) {
            let i = 2;
            while (i + 9 < n) {
                if (b[i] !== 0xff) { i++; continue; }
                const m = b[i + 1];
                if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
                i += 2 + b.readUInt16BE(i + 2);
            }
        }
    } catch (e) { /* bỏ qua */ } finally { if (fd != null) try { fs.closeSync(fd); } catch (e) { /* bỏ qua */ } }
    return null;
}

/** Duyệt thư mục asset → { root, files: [{rel, kind, size, w, h, badName}], byKind, total, truncated } */
function scan(root) {
    const files = [];
    let truncated = false;
    const stack = [root];
    while (stack.length) {
        const d = stack.pop();
        let ents = [];
        try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { continue; }
        for (const e of ents) {
            if (e.name.startsWith('.') || SKIP.has(e.name)) continue;
            const p = path.join(d, e.name);
            if (e.isDirectory()) { stack.push(p); continue; }
            if (!e.isFile() || /\.meta$/i.test(e.name) || /^(thumbs\.db|desktop\.ini)$/i.test(e.name)) continue;
            if (files.length >= MAX_FILES) { truncated = true; break; }
            let size = 0;
            try { size = fs.statSync(p).size; } catch (err) { /* bỏ qua */ }
            const kind = kindOf(e.name);
            const f = { rel: path.relative(root, p).split(path.sep).join('/'), kind, size, badName: !/^[A-Za-z0-9_.-]+$/.test(e.name) };
            if (kind === 'image') { const s = imageSize(p); if (s) { f.w = s[0]; f.h = s[1]; } }
            files.push(f);
        }
    }
    files.sort((a, b) => a.rel.localeCompare(b.rel));
    const byKind = {};
    for (const f of files) { const k = byKind[f.kind] || (byKind[f.kind] = { n: 0, size: 0 }); k.n++; k.size += f.size; }
    return { root, files, byKind, total: files.reduce((s, f) => s + f.size, 0), truncated };
}

function label(k) { const r = KINDS.find((x) => x[0] === k); return r ? r[1] : 'Khác'; }

/** Một dòng tóm tắt cho log / panel. */
function summary(a) {
    if (!a.files.length) return 'thư mục trống';
    return a.files.length + ' file · ' + mb(a.total) + ' · ' + Object.entries(a.byKind).map(([k, v]) => label(k).toLowerCase() + ' ' + v.n).join(', ');
}

function toMarkdown(a) {
    const out = [
        '# Asset cấp sẵn (tool tự lập mục lục)',
        '',
        `Thư mục: \`${a.root}\` (**chỉ đọc**: copy sang project rồi mới sửa / nén / đổi tên)`,
        '',
        `Tổng: ${a.files.length} file · ${mb(a.total)}${a.truncated ? ' (quá nhiều file, mới đếm ' + MAX_FILES + ')' : ''}`,
        '',
        '| Loại | Số file | Dung lượng |',
        '|---|---|---|',
        ...Object.entries(a.byKind).sort((x, y) => y[1].n - x[1].n).map(([k, v]) => `| ${label(k)} | ${v.n} | ${mb(v.size)} |`),
        '',
    ];
    const bad = a.files.filter((f) => f.badName);
    if (bad.length) out.push(`⚠ ${bad.length} file có tên ngoài \`A-Z a-z 0-9 _ - .\`: đổi tên khi copy vào \`assets/\`.`, '');
    const big = a.files.filter((f) => f.kind === 'image' && f.w && Math.max(f.w, f.h) > 2048);
    if (big.length) out.push(`⚠ ${big.length} ảnh cạnh > 2048 px: thu nhỏ khi đưa vào playable (dung lượng).`, '');
    out.push('## Danh sách', '', '| File | Loại | Dung lượng | Kích thước |', '|---|---|---|---|');
    for (const f of a.files.slice(0, MAX_LIST)) out.push(`| \`${f.rel}\`${f.badName ? ' ⚠' : ''} | ${label(f.kind)} | ${mb(f.size)} | ${f.w ? f.w + '×' + f.h : ''} |`);
    if (a.files.length > MAX_LIST) out.push('', `… còn ${a.files.length - MAX_LIST} file nữa: liệt kê bằng \`find\` / \`ls\` khi cần.`);
    return out.join('\n') + '\n';
}

/** Lập mục lục và ghi <outDir>/index.md + index.json. Trả về kết quả scan. */
function index(root, outDir) {
    const a = scan(root);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'index.md'), toMarkdown(a));
    fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify({ root: a.root, total: a.total, byKind: a.byKind, files: a.files }, null, 1));
    return a;
}

module.exports = { scan, index, summary, toMarkdown };
