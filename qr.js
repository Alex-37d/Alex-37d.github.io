/*
 * 极简 QR 码生成器（纯前端，无依赖）
 * 只做二维码最常用的部分：字节模式、纠错等级 L/M、版本 1–10。
 * 用途：设置页里把「手机访问地址」画成二维码，断网也能显示。
 * 用法： const m = QRLite.matrix('http://192.168.1.8:8787', 'M');  // 返回 0/1 二维数组
 *        // 再用 QRLite.toSvg(m, 4) 或 QRLite.toCanvas(canvas, m, 4) 画出来
 */
(function (global) {
  'use strict';

  /* ---------- GF(256) 与 Reed-Solomon ---------- */
  const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  (function () {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();
  const gmul = (a, b) => (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];

  function rsGenerator(deg) {
    let poly = [1];
    for (let i = 0; i < deg; i++) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gmul(poly[j], EXP[i]);
      }
      poly = next;
    }
    return poly; // 长度 deg+1，首项为 1
  }

  function rsEncode(data, ecLen) {
    const gen = rsGenerator(ecLen);
    const res = new Array(ecLen).fill(0);
    for (const b of data) {
      const factor = b ^ res[0];
      res.shift();
      res.push(0);
      for (let i = 0; i < ecLen; i++) res[i] ^= gmul(gen[i + 1], factor);
    }
    return res;
  }

  /* ---------- 各版本容量表（L / M） ---------- */
  // totalCodewords, ecPerBlock, blocks[groupCount...]
  const CAP = {
    // 版本: { L: [总码字, 每块纠错码字, [块数...]], M: [...] }
    1: { L: [26, 7, [1]], M: [26, 10, [1]] },
    2: { L: [44, 10, [1]], M: [44, 16, [1]] },
    3: { L: [70, 15, [1]], M: [70, 26, [1]] },
    4: { L: [100, 20, [1]], M: [100, 18, [2]] },
    5: { L: [134, 26, [1]], M: [134, 24, [2]] },
    6: { L: [172, 18, [2]], M: [172, 16, [4]] },
    7: { L: [196, 20, [2]], M: [196, 18, [4]] },
    8: { L: [242, 24, [2]], M: [242, 22, [2, 2]] },
    9: { L: [292, 30, [2]], M: [292, 22, [3, 2]] },
    10: { L: [346, 18, [2, 2]], M: [346, 26, [4, 1]] }
  };
  const ALIGN = {
    1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
    6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50]
  };

  function dataCapacityBits(version, level) {
    const [total, ecLen, blocks] = CAP[version][level];
    const blockCount = blocks.reduce((a, b) => a + b, 0);
    const dataCodewords = total - ecLen * blockCount;
    return dataCodewords * 8;
  }
  function blockStructure(version, level) {
    const [total, ecLen, groups] = CAP[version][level];
    const blockCount = groups.reduce((a, b) => a + b, 0);
    const dataCodewords = total - ecLen * blockCount;
    const shortCount = blockCount - (dataCodewords % blockCount);
    const shortLen = Math.floor(dataCodewords / blockCount);
    const out = [];
    for (let i = 0; i < blockCount; i++) {
      out.push(i < shortCount ? shortLen : shortLen + 1);
    }
    return { ecLen, blocks: out };
  }

  /* ---------- UTF-8 ---------- */
  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(str));
    const out = [];
    for (const ch of str) {
      const c = ch.codePointAt(0);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return out;
  }

  /* ---------- 位流 ---------- */
  function BitBuf() { this.bits = []; }
  BitBuf.prototype.put = function (val, len) {
    for (let i = len - 1; i >= 0; i--) this.bits.push((val >> i) & 1);
    return this;
  };
  BitBuf.prototype.bytes = function () {
    const out = [];
    for (let i = 0; i < this.bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | (this.bits[i + j] || 0);
      out.push(b);
    }
    return out;
  };

  /* ---------- 编码 ---------- */
  function encodeData(text, version, level) {
    const bytes = utf8Bytes(text);
    const capBits = dataCapacityBits(version, level);
    // 字节模式：4 位模式 + 8/16 位长度 + 数据
    const lenBits = version <= 9 ? 8 : 16;
    if (4 + lenBits + bytes.length * 8 > capBits) throw new Error('内容太长，放不进二维码');
    const bb = new BitBuf();
    bb.put(4, 4).put(bytes.length, lenBits);
    for (const b of bytes) bb.put(b, 8);
    // 终止符 + 补齐到字节
    const remain = capBits - bb.bits.length;
    bb.put(0, Math.min(4, remain));
    while (bb.bits.length % 8) bb.put(0, 1);
    const data = bb.bytes();
    // 填充字节 0xEC / 0x11 交替
    let pad = 0;
    while (data.length * 8 < capBits) { data.push(pad % 2 === 0 ? 0xec : 0x11); pad++; }
    return data;
  }

  function interleave(dataCodewords, version, level) {
    const { ecLen, blocks } = blockStructure(version, level);
    const dataBlocks = [], ecBlocks = [];
    let pos = 0;
    for (const len of blocks) {
      const blk = dataCodewords.slice(pos, pos + len);
      pos += len;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecLen));
    }
    const out = [];
    const maxLen = Math.max(...blocks);
    for (let i = 0; i < maxLen; i++) {
      for (const blk of dataBlocks) if (i < blk.length) out.push(blk[i]);
    }
    for (let i = 0; i < ecLen; i++) {
      for (const blk of ecBlocks) out.push(blk[i]);
    }
    return out;
  }

  /* ---------- 矩阵 ---------- */
  function newMatrix(size) {
    const m = [];
    for (let y = 0; y < size; y++) m.push(new Array(size).fill(0)); // 0=空 1=深
    return m;
  }

  function placeFinder(m, reserved, ox, oy) {
    const size = m.length;
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const x = ox + dx, y = oy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const inRing = (dx >= 0 && dx <= 6 && (dy === 0 || dy === 6)) ||
                       (dy >= 0 && dy <= 6 && (dx === 0 || dx === 6));
        const inCore = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
        m[y][x] = (inRing || inCore) ? 1 : 0;
        reserved[y][x] = 1;
      }
    }
  }

  function placeAlignment(m, reserved, cx, cy) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        m[cy + dy][cx + dx] = (ring === 2 || ring === 0) ? 1 : 0;
        reserved[cy + dy][cx + dx] = 1;
      }
    }
  }

  function placeTiming(m, reserved) {
    const size = m.length;
    for (let i = 8; i < size - 8; i++) {
      const v = i % 2 === 0 ? 1 : 0;
      if (!reserved[6][i]) { m[6][i] = v; reserved[6][i] = 1; }
      if (!reserved[i][6]) { m[i][6] = v; reserved[i][6] = 1; }
    }
  }

  function reserveFormat(m, reserved) {
    const size = m.length;
    for (let i = 0; i < 9; i++) {
      if (i !== 6) { reserved[8][i] = 1; reserved[i][8] = 1; }
    }
    for (let i = 0; i < 8; i++) {
      reserved[8][size - 1 - i] = 1;
      reserved[size - 1 - i][8] = 1;
    }
    reserved[size - 8][8] = 1; // 固定深色模块
    m[size - 8][8] = 1;
  }

  const FORMAT_BITS = {
    L: [1, 0], M: [0, 0]
  };
  function formatBits(level, mask) {
    const data = (FORMAT_BITS[level][0] << 3) | (FORMAT_BITS[level][1] << 2) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
  }

  function placeFormat(m, level, mask) {
    const size = m.length;
    const bits = formatBits(level, mask);
    const bit = (i) => (bits >> i) & 1;
    // 第一份：左上角 L 形（位 0-5 竖排、6-8 拐角、9-14 横排）
    for (let i = 0; i <= 5; i++) m[i][8] = bit(i);
    m[7][8] = bit(6);
    m[8][8] = bit(7);
    m[8][7] = bit(8);
    for (let i = 9; i <= 14; i++) m[8][14 - i] = bit(i);
    // 第二份：右上 + 左下
    for (let i = 0; i <= 7; i++) m[8][size - 1 - i] = bit(i);
    for (let i = 8; i <= 14; i++) m[size - 15 + i][8] = bit(i);
    m[size - 8][8] = 1;
  }

  function placeVersion(m, reserved, version) {
    if (version < 7) return;
    const size = m.length;
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const b = (bits >> i) & 1;
      const a = Math.floor(i / 3), c = i % 3;
      m[size - 11 + c][a] = b; reserved[size - 11 + c][a] = 1;
      m[a][size - 11 + c] = b; reserved[a][size - 11 + c] = 1;
    }
  }

  function maskFn(mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
      case 5: return ((x * y) % 2 + (x * y) % 3) === 0;
      case 6: return (((x * y) % 2 + (x * y) % 3) % 2) === 0;
      case 7: return (((x + y) % 2 + (x * y) % 3) % 2) === 0;
      default: return false;
    }
  }

  function placeData(m, reserved, codewords) {
    const size = m.length;
    let bitIndex = 0;
    let up = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5; // 跳过竖直定时线
      for (let vert = 0; vert < size; vert++) {
        const y = up ? size - 1 - vert : vert;
        for (let i = 0; i < 2; i++) {
          const x = right - i;
          if (reserved[y][x]) continue;
          let b = 0;
          if (bitIndex < codewords.length * 8) {
            b = (codewords[bitIndex >> 3] >> (7 - (bitIndex & 7))) & 1;
          }
          m[y][x] = b;
          bitIndex++;
        }
      }
      up = !up;
    }
  }

  function buildMatrix(text, level) {
    level = level === 'L' ? 'L' : 'M';
    const bytesLen = utf8Bytes(text).length;
    let version = 1;
    for (; version <= 10; version++) {
      const lenBits = version <= 9 ? 8 : 16;
      if (4 + lenBits + bytesLen * 8 <= dataCapacityBits(version, level)) break;
    }
    if (version > 10) throw new Error('内容太长');
    const data = encodeData(text, version, level);
    const codewords = interleave(data, version, level);
    const size = 17 + version * 4;
    const m = newMatrix(size);
    const reserved = newMatrix(size);
    placeFinder(m, reserved, 0, 0);
    placeFinder(m, reserved, size - 7, 0);
    placeFinder(m, reserved, 0, size - 7);
    const al = ALIGN[version];
    for (let i = 0; i < al.length; i++) {
      for (let j = 0; j < al.length; j++) {
        const cx = al[i], cy = al[j];
        // 跳过与定位图案重叠的位置
        if ((cx <= 8 && cy <= 8) || (cx >= size - 9 && cy <= 8) || (cx <= 8 && cy >= size - 9)) continue;
        placeAlignment(m, reserved, cx, cy);
      }
    }
    placeTiming(m, reserved);
    reserveFormat(m, reserved);
    placeVersion(m, reserved, version);
    placeData(m, reserved, codewords);

    // 试 8 个掩码，挑惩罚分最低的
    let best = null, bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const copy = m.map((row) => row.slice());
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (!reserved[y][x] && maskFn(mask, x, y)) copy[y][x] ^= 1;
        }
      }
      placeFormat(copy, level, mask);
      const score = penalty(copy);
      if (score < bestScore) { bestScore = score; best = copy; }
    }
    return best;
  }

  /* ---------- 掩码惩罚分（按标准四条规则） ---------- */
  function penalty(m) {
    const size = m.length;
    let score = 0;

    // 规则 1：同色连续 5 个以上（行、列）
    const runScore = (get) => {
      let s = 0;
      for (let a = 0; a < size; a++) {
        let run = 1;
        for (let b = 1; b < size; b++) {
          if (get(a, b) === get(a, b - 1)) run++;
          else { if (run >= 5) s += run - 2; run = 1; }
        }
        if (run >= 5) s += run - 2;
      }
      return s;
    };
    score += runScore((a, b) => m[a][b]);
    score += runScore((a, b) => m[b][a]);

    // 规则 2：2x2 同色方块
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const v = m[y][x];
        if (v === m[y][x + 1] && v === m[y + 1][x] && v === m[y + 1][x + 1]) score += 3;
      }
    }

    // 规则 3：类定位图形 1011101 前后带 4 个浅色
    const pat1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const pat2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    const matchAt = (get, a, b, pat) => {
      for (let i = 0; i < 11; i++) if (get(a, b + i) !== pat[i]) return false;
      return true;
    };
    for (let a = 0; a < size; a++) {
      for (let b = 0; b + 10 < size; b++) {
        if (matchAt((i, j) => m[i][j], a, b, pat1) || matchAt((i, j) => m[i][j], a, b, pat2)) score += 40;
        if (matchAt((i, j) => m[j][i], a, b, pat1) || matchAt((i, j) => m[j][i], a, b, pat2)) score += 40;
      }
    }

    // 规则 4：深浅比例偏离 50%
    let dark = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) dark += m[y][x] ? 1 : 0;
    const total = size * size;
    const ratio = Math.abs(dark * 100 / total - 50);
    score += Math.floor(ratio / 5) * 10;

    return score;
  }

  /* ---------- 输出 ---------- */
  function toSvg(matrix, scale, border) {
    const n = matrix.length;
    const b = border == null ? 2 : border;
    const s = scale || 4;
    const dim = (n + b * 2) * s;
    let path = '';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (matrix[y][x]) path += `M${(x + b) * s} ${(y + b) * s}h${s}v${s}h${-s}z`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
  }

  function toDataUrl(matrix, scale, border) {
    const svg = toSvg(matrix, scale || 8, border == null ? 2 : border);
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  global.QRLite = { matrix: buildMatrix, toSvg, toDataUrl };
})(typeof window !== 'undefined' ? window : this);
