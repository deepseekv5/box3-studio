// 内联图标（引用 index.html 中的 #i-* symbol）
const NS = 'http://www.w3.org/2000/svg';

export function icon(name, size = 14, cls = '') {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', ('ico ' + cls).trim());
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

/** 返回 HTML 字符串形式的图标（用于 innerHTML 模板） */
export function iconHTML(name, size = 14, cls = '') {
  return `<svg class="ico ${cls}" width="${size}" height="${size}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}