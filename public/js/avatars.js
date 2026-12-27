// 本地玩家头像：5 个程序化体素像素小人（SVG 生成，不依赖外部图片）
// 每个头像 16 列 × 18 行；行字符：H 头发 / T 耳尖 / S 皮肤 / E 眼睛 / M 嘴巴 / C 衣服 / P 鞋

const FRAME = [
  '................',
  '....TH....TH....',
  '...THHH..HHHT...',
  '...HHHHHHHHHH...',
  '..HHHHHHHHHHHH..',
  '..HHSSSSSSSSHH..',
  '..HSSSSSSSSSSH..',
  '..HSEESSSSEESH..',
  '..HSEESSSSEESH..',
  '..HSSSSMMSSSSH..',
  '..HSSSSSSSSSSH..',
  '...SSSSSSSSSS...',
  '...SSSSSSSSSS...',
  '..CCCCCSSCCCCC..',
  '..CCCCCSSCCCCC..',
  '..CCCCCCCCCCCC..',
  '..CCCC....CCCC..',
  '..PPPP....PPPP..',
];

export const AVATARS = [
  {
    id: 'neko', name: '电玩猫',
    colors: { H: '#7b63ff', T: '#4fe0c8', S: '#ffe2c8', E: '#ffb143', M: '#e0607e', C: '#3d2f73', P: '#261f45' },
  },
  {
    id: 'mint', name: '薄荷',
    colors: { H: '#3fc79a', T: '#2a8d6c', S: '#ffe3cc', E: '#245a48', M: '#d96f7a', C: '#1f4a44', P: '#16332f' },
  },
  {
    id: 'snow', name: '雪团',
    colors: { H: '#e8ecf6', T: '#b3bfd8', S: '#ffe6d4', E: '#e0567a', M: '#c9556a', C: '#39405a', P: '#242838' },
  },
  {
    id: 'cocoa', name: '可可',
    colors: { H: '#8a5a3c', T: '#5e3a25', S: '#ffd9b8', E: '#5a3a22', M: '#b85545', C: '#5a4630', P: '#31241a' },
  },
  {
    id: 'amber', name: '琥珀',
    colors: { H: '#e9b54c', T: '#b47a25', S: '#ffe1c6', E: '#3a7bd5', M: '#cc6a5a', C: '#b3572e', P: '#3a2517' },
  },
];

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * f)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * f)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * f)));
  return `rgb(${r},${g},${b})`;
}

/** 渲染一个体素小人 SVG 字符串 */
export function avatarSVG(id) {
  const a = AVATARS.find((x) => x.id === id) || AVATARS[0];
  const back = [];
  const front = [];
  for (let y = 0; y < FRAME.length; y++) {
    const row = FRAME[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.') continue;
      const col = a.colors[ch] || '#888';
      // 背面挤出层（右下偏移，暗色）→ 体素厚度
      back.push(`<rect x="${x + 0.5}" y="${y + 0.55}" width="1" height="1" fill="${shade(col, 0.42)}"/>`);
      front.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${col}"/>`);
    }
  }
  return `<svg class="vox-ava" viewBox="-0.9 -0.9 17.8 19.8" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" aria-hidden="true">${back.join('')}${front.join('')}</svg>`;
}

export function avatarName(id) {
  return (AVATARS.find((x) => x.id === id) || AVATARS[0]).name;
}