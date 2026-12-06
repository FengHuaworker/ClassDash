/* 生成托盘/窗口图标（无第三方依赖，纯手工 PNG 编码） */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/* ---- 形状工具（返回 0..1 覆盖率） ---- */
function roundRectCover(x, y, rx, ry, rw, rh, r) {
  if (x < rx || y < ry || x > rx + rw || y > ry + rh) return 0;
  const cx = Math.min(Math.max(x, rx + r), rx + rw - r);
  const cy = Math.min(Math.max(y, ry + r), ry + rh - r);
  const d = Math.hypot(x - cx, y - cy);
  return d <= r ? 1 : 0;
}

function render(size) {
  const SS = 4;
  const buf = Buffer.alloc(size * size * 4);
  const pad = size * 0.06;
  const R = size * 0.26;
  const bw = size * 0.115;          // bar width
  const gap = size * 0.055;
  const baseY = size * 0.74;        // bottom of bars
  const heights = [0.20, 0.335, 0.46].map(v => size * v);
  const xs = [0, 1, 2].map(i => size / 2 - bw * 1.5 - gap + i * (bw + gap));

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let accA = 0, accR = 0, accG = 0, accB = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = px + (sx + 0.5) / SS;
          const y = py + (sy + 0.5) / SS;

          // 背景圆角方块
          if (!roundRectCover(x, y, pad, pad, size - pad * 2, size - pad * 2, R)) continue;

          // 纵向渐变 #B98F7E → #8F6A5B
          const t = y / size;
          let r = Math.round(185 + (143 - 185) * t);
          let g = Math.round(143 + (106 - 143) * t);
          let b = Math.round(126 + (91 - 126) * t);

          // 白色柱状图
          for (let i = 0; i < 3; i++) {
            const bx = xs[i], by = baseY - heights[i];
            if (roundRectCover(x, y, bx, by, bw, heights[i], bw * 0.42)) {
              const a = i === 0 ? 0.72 : i === 1 ? 0.86 : 1;
              r = Math.round(r + (252 - r) * a);
              g = Math.round(g + (248 - g) * a);
              b = Math.round(b + (240 - b) * a);
            }
          }
          accA += 1; accR += r; accG += g; accB += b;
        }
      }
      const n = SS * SS;
      const alpha = Math.round(accA / n * 255);
      const idx = (py * size + px) * 4;
      buf[idx] = accA ? Math.round(accR / accA) : 0;
      buf[idx + 1] = accA ? Math.round(accG / accA) : 0;
      buf[idx + 2] = accA ? Math.round(accB / accA) : 0;
      buf[idx + 3] = alpha;
    }
  }
  return png(size, size, buf);
}

const out = path.join(__dirname, '..', 'app', 'assets');
fs.mkdirSync(out, { recursive: true });
const targets = [['tray.png', 32], ['tray@2x.png', 64], ['icon.png', 256]];
for (const [name, size] of targets) {
  fs.writeFileSync(path.join(out, name), render(size));
  console.log('wrote', name, size + 'x' + size);
}
