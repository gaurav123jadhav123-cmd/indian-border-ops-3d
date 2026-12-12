// Lettering on shipping containers: the owner code and number, the ISO size code, the weight table and the safety-approval
// plate. All of it lives in one small atlas drawn with the 2D canvas (browser only; the layout below is plain data, so the
// geometry side runs in Node tests too). The lettering is part of the steel mesh: quads that float 3 mm above the sheet and carry
// atlas coordinates; the steel shader discards what is transparent and shades the rest like the paint underneath, so the letters
// follow the corrugation, pick up dust and disappear under rust like the real thing. Owner codes are made up.

/** Size of the atlas paper in metres; rectangles are laid out in metres from the top left, with gutters for the mipmaps. */
export const ATLAS = Object.freeze({ w: 3.2, h: 1.8 });

const ID = { w: 1.5, h: 0.4, pitch: 0.45, x: 0 }; // 4 variants of the owner / number / size block
const SMALL = { w: 0.95, h: 0.28, pitch: 0.33, x: 1.58 }; // 4 variants for the doors
export const RECTS = Object.freeze({
  id: [0, 1, 2, 3].map((i) => ({ x: ID.x, y: i * ID.pitch, w: ID.w, h: ID.h })),
  small: [0, 1, 2, 3].map((i) => ({ x: SMALL.x, y: i * SMALL.pitch, w: SMALL.w, h: SMALL.h })),
  table: { x: 1.58, y: 1.32, w: 1.1, h: 0.4 },
  plate: { x: 2.74, y: 1.32, w: 0.42, h: 0.28 }
});

const OWNERS = ['BOPU', 'IBOU', 'SBMU', 'NBLU'];
const LETTER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The check digit of an ISO 6346 container number (4 owner letters + 6 digits). */
export function checkDigit(code10) {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = code10[i];
    let v;
    if (ch >= '0' && ch <= '9') v = Number(ch);
    else {
      // A = 10, then every multiple of 11 (11, 22, 33) is skipped
      const k = 10 + LETTER.indexOf(ch);
      v = k + Math.floor((k - 1) / 10);
    }
    sum += v * 2 ** i;
  }
  return (sum % 11) % 10;
}

/** The text of identification variant i (0..3): { owner, number, check, iso }. Deterministic. */
export function idText(i) {
  const owner = OWNERS[i];
  let n = 0;
  for (let k = 0; k < 6; k++) n = n * 10 + ((i * 7919 + k * 104729 + 31) % 10);
  const number = String(n).padStart(6, '0');
  return { owner, number, check: checkDigit(owner + number), iso: i < 2 ? '22G1' : '42G1' };
}

/** Atlas coordinates of a rectangle: { u0, v0, u1, v1 } (v up, the canvas texture is flipped). */
export function rectUv(r) {
  return { u0: r.x / ATLAS.w, u1: (r.x + r.w) / ATLAS.w, v0: 1 - (r.y + r.h) / ATLAS.h, v1: 1 - r.y / ATLAS.h };
}

/**
 * Which decals go where on a container: [{ face: 'side' | 'door' | 'blind', rect, u0 (metres from the viewer's left edge
 * of the face), v0 (metres above the ground), w, h, ink: 'light' | 'dark', metal?: true }]. `len` = container length,
 * `variant` 0..3 picks the owner code, `lightPaint` true on pale containers (dark lettering).
 */
export function decalPlan({ len, open, variant, lightPaint }) {
  const ink = lightPaint ? 'dark' : 'light';
  const idRect = RECTS.id[variant];
  const smallRect = RECTS.small[variant];
  const plan = [];
  const top = 2.36;
  // both long sides: owner block at the left end, weight table at the right end
  for (const s of [1, -1]) {
    plan.push({ face: 'side', s, rect: idRect, u0: 0.46, v0: top - idRect.h, w: idRect.w, h: idRect.h, ink });
    plan.push({ face: 'side', s, rect: RECTS.table, u0: len - 0.46 - RECTS.table.w, v0: top - RECTS.table.h, w: RECTS.table.w, h: RECTS.table.h, ink });
  }
  // the end faces: small owner block at the top right, safety plate on the left (door end only)
  plan.push({ face: 'blind', rect: smallRect, u0: 1.27, v0: 2.32 - smallRect.h, w: smallRect.w, h: smallRect.h, ink });
  if (!open) {
    plan.push({ face: 'door', rect: smallRect, u0: 1.27, v0: 2.32 - smallRect.h, w: smallRect.w, h: smallRect.h, ink });
    plan.push({ face: 'door', rect: RECTS.plate, u0: 0.36, v0: 1.46, w: RECTS.plate.w, h: RECTS.plate.h, ink: 'plate', metal: true });
  }
  return plan;
}

// ---------------------------------------------------------------------------------------------------------------
// drawing (browser only)

function rnd(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Draw the atlas with a 2D context; `scale` = pixels per metre. White letters on a transparent background. */
export function drawAtlas(ctx, scale) {
  const px = (m) => m * scale;
  const random = rnd(77);
  ctx.clearRect(0, 0, px(ATLAS.w), px(ATLAS.h));
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';
  ctx.textBaseline = 'alphabetic';
  const font = (heightM, weight = 'bold') => `${weight} ${Math.round(px(heightM))}px "Arial Narrow", "Helvetica Neue", Arial, "Liberation Sans", sans-serif`;
  const spaced = (text, x, y, gapPx) => {
    let cx = x;
    for (const ch of text) {
      ctx.fillText(ch, cx, y);
      cx += ctx.measureText(ch).width + gapPx;
    }
    return cx;
  };
  const widthOf = (text, gapPx) => [...text].reduce((w, ch) => w + ctx.measureText(ch).width + gapPx, 0);

  const block = (rect, t, big, small) => {
    const x = px(rect.x);
    const y = px(rect.y);
    // line 1: owner code, six digits, check digit in a box
    ctx.font = font(big);
    const gap = px(big) * 0.08;
    const line1 = `${t.owner}  ${t.number}`;
    const base = y + px(big) * 0.92;
    let cx = spaced(line1, x, base, gap) + px(big) * 0.25;
    const cw = ctx.measureText('0').width;
    ctx.lineWidth = Math.max(1, px(big) * 0.06);
    ctx.strokeRect(cx - px(big) * 0.1, y + px(big) * 0.08, cw + px(big) * 0.2, px(big) * 0.9);
    ctx.fillText(String(t.check), cx, base);
    // line 2: ISO size / type code
    ctx.font = font(small);
    spaced(t.iso, x, y + px(big) + px(small) * 1.05, px(small) * 0.1);
  };
  for (let i = 0; i < 4; i++) {
    const t = idText(i);
    block(RECTS.id[i], t, 0.17, 0.12);
    block(RECTS.small[i], t, 0.11, 0.08);
  }
  // weight table
  {
    const r = RECTS.table;
    ctx.font = font(0.06, 'bold');
    const lines = ['MAX GROSS  30480 KG   67200 LB', 'TARE  2200 KG   4850 LB', 'NET  28280 KG   62350 LB', 'CUBE  33.2 M3   1172 CU FT'];
    lines.forEach((text, i) => ctx.fillText(text, px(r.x), px(r.y) + px(0.075) + i * px(0.095)));
  }
  // safety approval plate: outlined rectangle with small print
  {
    const r = RECTS.plate;
    ctx.lineWidth = Math.max(1, px(0.008));
    ctx.strokeRect(px(r.x) + 1, px(r.y) + 1, px(r.w) - 2, px(r.h) - 2);
    ctx.font = font(0.032, 'bold');
    ['CSC SAFETY APPROVAL', 'DATE MFD  06/2011', 'MAX GROSS 30480 KG', 'ALLOW STACK 192000 KG', 'RACKING 150 KN'].forEach((text, i) => {
      ctx.fillText(text, px(r.x) + px(0.02), px(r.y) + px(0.05) + i * px(0.047));
    });
  }
  // the paint of the lettering is old too: chips and scuffs eat into it
  ctx.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 220; k++) {
    const x = random() * px(ATLAS.w);
    const y = random() * px(ATLAS.h);
    const r = (0.004 + random() * 0.012) * scale;
    ctx.globalAlpha = 0.45 + random() * 0.5;
    ctx.beginPath();
    ctx.ellipse(x, y, r * (0.6 + random()), r, random() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}
