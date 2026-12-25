// Lightweight QR Code SVG generator (Versions 1-6, Byte mode, EC Level L)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecCount) {
    let poly = [1];
    for (let i = 0; i < ecCount; i++) {
        const next = new Array(poly.length + 1).fill(0);
        for (let j = 0; j < poly.length; j++) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
        }
        poly = next;
    }
    return poly;
}

function rsEncode(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const res = new Uint8Array(data.length + ecCount);
    res.set(data);
    for (let i = 0; i < data.length; i++) {
        const factor = res[i];
        if (factor !== 0) {
            for (let j = 0; j < gen.length; j++) {
                res[i + j] ^= gfMul(gen[j], factor);
            }
        }
    }
    return res.slice(data.length);
}

// Version specs for EC Level L: [version, size, dataCodewords, ecCodewords, alignmentCenters]
const VERSIONS = [
    [1, 21, 19, 7, []],
    [2, 25, 34, 10, [6, 18]],
    [3, 29, 55, 15, [6, 22]],
    [4, 33, 80, 20, [6, 26]],
    [5, 37, 108, 26, [6, 30]],
    [6, 41, 136, 36, [6, 34]]
];

// Format info for EC Level L (01) and mask 0..7 (precomputed BCH(15,5) ^ 0x5412)
const FORMAT_BITS = [
    0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976
];

function createMatrix(size) {
    return Array.from({ length: size }, () => new Int8Array(size).fill(-1));
}

function placeFinder(m, row, col) {
    for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
            const rr = row + r;
            const cc = col + c;
            if (rr < 0 || cc < 0 || rr >= m.length || cc >= m.length) continue;
            const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
            const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
            const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
            m[rr][cc] = inBox && (onBorder || inCenter) ? 1 : 0;
        }
    }
}

function placeAlignment(m, r, c) {
    for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
            const val = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0) ? 1 : 0;
            m[r + dr][c + dc] = val;
        }
    }
}

export function renderQrSvg(text, pixelSize = 240) {
    const bytes = new TextEncoder().encode(text);
    const spec = VERSIONS.find((v) => bytes.length + 3 <= v[2]) || VERSIONS[VERSIONS.length - 1];
    const [version, size, dataCap, ecCount, align] = spec;

    // Build bit buffer (Byte mode: 0100)
    const bits = [];
    const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };
    pushBits(0b0100, 4);
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);
    for (let i = 0; i < 4 && bits.length < dataCap * 8; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
        let byte = 0;
        for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i + b];
        data.push(byte);
    }
    const pads = [0xec, 0x11];
    for (let i = 0; data.length < dataCap; i++) data.push(pads[i % 2]);

    let codewords;
    if (version <= 5) {
        const ec = rsEncode(data, ecCount);
        codewords = [...data, ...ec];
    } else {
        // Version 6-L uses 2 blocks of 68 data + 18 EC
        const b1 = data.slice(0, 68);
        const b2 = data.slice(68, 136);
        const ec1 = rsEncode(b1, 18);
        const ec2 = rsEncode(b2, 18);
        codewords = [];
        for (let i = 0; i < 68; i++) codewords.push(b1[i], b2[i]);
        for (let i = 0; i < 18; i++) codewords.push(ec1[i], ec2[i]);
    }

    const allBits = [];
    for (const cw of codewords) {
        for (let i = 7; i >= 0; i--) allBits.push((cw >> i) & 1);
    }

    const m = createMatrix(size);
    placeFinder(m, 0, 0);
    placeFinder(m, 0, size - 7);
    placeFinder(m, size - 7, 0);

    if (align.length >= 2) {
        for (const r of align) {
            for (const c of align) {
                if (m[r][c] === -1) placeAlignment(m, r, c);
            }
        }
    }

    for (let i = 8; i < size - 8; i++) {
        if (m[6][i] === -1) m[6][i] = i % 2 === 0 ? 1 : 0;
        if (m[i][6] === -1) m[i][6] = i % 2 === 0 ? 1 : 0;
    }
    m[size - 8][8] = 1; // Dark module

    // Reserve format areas
    for (let i = 0; i < 9; i++) {
        if (m[8][i] === -1) m[8][i] = 0;
        if (m[i][8] === -1) m[i][8] = 0;
    }
    for (let i = 0; i < 8; i++) {
        if (m[8][size - 1 - i] === -1) m[8][size - 1 - i] = 0;
        if (m[size - 1 - i][8] === -1) m[size - 1 - i][8] = 0;
    }

    // Place data bits with mask 0 ((r + c) % 2 === 0)
    const maskId = 0;
    let bitIdx = 0;
    let up = true;
    for (let col = size - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        for (let step = 0; step < size; step++) {
            const r = up ? size - 1 - step : step;
            for (let dc = 0; dc < 2; dc++) {
                const c = col - dc;
                if (m[r][c] !== -1) continue;
                const bit = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
                const masked = (r + c) % 2 === 0 ? bit ^ 1 : bit;
                m[r][c] = masked;
            }
        }
        up = !up;
    }

    // Write format info
    const fmt = FORMAT_BITS[maskId];
    for (let i = 0; i < 15; i++) {
        const bit = (fmt >> i) & 1;
        if (i < 6) m[i][8] = bit;
        else if (i < 8) m[i + 1][8] = bit;
        else m[size - 15 + i][8] = bit;

        if (i < 8) m[8][size - 1 - i] = bit;
        else if (i < 9) m[8][15 - i] = bit;
        else m[8][14 - i] = bit;
    }

    let rects = "";
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (m[r][c] === 1) {
                rects += `<rect x="${c}" y="${r}" width="1" height="1" />`;
            }
        }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${pixelSize}" height="${pixelSize}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#ffffff"/><g fill="#0b0d12">${rects}</g></svg>`;
}
