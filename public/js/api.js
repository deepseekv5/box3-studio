// 通用工具：API 调用、DOM 构建、弹窗、Toast
import { icon } from './icons.js';

export async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {} };
  if (opts.body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  const res = await fetch(path, init);
  let data = null;
  try { data = await res.json(); } catch { /* 非 JSON */ }
  if (!res.ok || (data && data.ok === false)) {
    const msg = (data && (data.error || data.message)) || `请求失败 (${res.status})`;
    throw new Error(msg);
  }
  return data;
}

/** 轻量 DOM 构建 */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k in el && k !== 'list') { try { el[k] = v; } catch { el.setAttribute(k, v); } }
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  const append = (c) => {
    if (c === undefined || c === null || c === false) return;
    if (Array.isArray(c)) { c.forEach(append); return; }
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  children.forEach(append);
  return el;
}

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

export function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function clockNow() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/* ---------------------------------- Toast ---------------------------------- */
export function toast(message, type = '') {
  const root = document.getElementById('toast-root');
  const el = h('div', { class: 'toast ' + type },
    h('span', { class: 'toast-dot' }),
    h('span', { class: 'toast-msg' }, message),
  );
  root.append(el);
  setTimeout(() => el.classList.add('out'), 2600);
  setTimeout(() => el.remove(), 3000);
}

/* ---------------------------------- 模态框 ---------------------------------- */
/**
 * 通用模态框
 * body: Node | Node[]；actions(close): Node[]
 * close(value) 结束并 resolve(value)；Esc / 点遮罩 → resolve(null)
 */
export function customModal({ title, subtitle = '', body = [], actions = null, width = 420, onMount = null }) {
  return new Promise((resolve) => {
    const root = document.getElementById('modal-root');
    clear(root);
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(null); } };
    const close = (val) => {
      document.removeEventListener('keydown', onKey, true);
      root.classList.remove('show');
      clear(root);
      root.onclick = null;
      resolve(val);
    };
    const box = h('div', { class: 'modal', style: width ? { width: width + 'px' } : undefined },
      h('div', { class: 'modal-head' },
        h('div', null,
          h('div', { class: 'modal-title' }, title),
          subtitle ? h('div', { class: 'modal-sub' }, subtitle) : null,
        ),
        h('button', { class: 'icon-btn modal-x', title: '关闭 (Esc)', onclick: () => close(null) }, icon('x', 14)),
      ),
      h('div', { class: 'modal-body' }, ...(Array.isArray(body) ? body : [body])),
      actions ? h('div', { class: 'modal-foot' }, ...actions(close)) : null,
    );
    root.append(box);
    root.classList.add('show');
    root.onclick = (e) => { if (e.target === root) close(null); };
    document.addEventListener('keydown', onKey, true);
    onMount?.(box, close);
    setTimeout(() => { box.querySelector('input.input, select.input')?.focus(); }, 30);
  });
}

export function showModal({ title, message = '', input = null, okText = '确定', cancelText = '取消', danger = false, extra = null }) {
  let inputEl = null;
  const body = [];
  if (message) body.push(h('p', { class: 'modal-text' }, message));
  if (input) {
    inputEl = h('input', {
      class: 'input', type: input.type || 'text', value: input.value ?? '', placeholder: input.placeholder || '',
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); e.target.closest('.modal')?.querySelector('.btn.accent, .btn.danger')?.click(); } },
    });
    body.push(h('div', { class: 'field' },
      input.label ? h('label', null, input.label) : null,
      inputEl,
      input.hint ? h('div', { class: 'hint' }, input.hint) : null,
    ));
  }
  if (extra) body.push(extra);
  return customModal({
    title, body,
    onMount: () => { setTimeout(() => inputEl?.select?.(), 40); },
    actions: (close) => [
      h('button', { class: 'btn ghost', onclick: () => close(input ? null : false) }, cancelText),
      h('button', { class: danger ? 'btn danger' : 'btn accent', onclick: () => close(input ? (inputEl.value.trim() || null) : true) }, okText),
    ],
  });
}
export const confirmModal = (title, message, okText = '确定', danger = true) =>
  showModal({ title, message, okText, danger }).then(Boolean);
export const promptModal = (title, opts = {}) =>
  showModal({ title, input: opts, okText: opts.okText || '确定' });