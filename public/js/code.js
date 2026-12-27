// 代码视图：项目文件树 + CodeMirror 6 编辑器
import { api, h, clear, toast, promptModal, confirmModal, clockNow } from './api.js';
import { icon } from './icons.js';

const CM = window.Box3CM;

let projectId = null;
let tree = [];
let collapsed = new Set();
let searchQuery = '';
let tabs = [];            // { path, name, dirty, state }
let activePath = null;
let view = null;
let mounted = false;

const EXT_COLOR = { ts: '#82b8e8', tsx: '#82b8e8', js: '#e0b877', json: '#8fc79a', css: '#a99cf0', html: '#e08a8a', md: '#7fb8b0', vox: '#e8a25c' };


/* 编辑器主题：石墨底 + periwinkle 光标/选区，低饱和语法配色 */
const studioTheme = CM.EditorView.theme({
  '&': { color: '#d4d4da', backgroundColor: '#070707', fontSize: '12.5px', height: '100%' },
  '.cm-scroller': { fontFamily: '"JetBrains Mono", "SF Mono", ui-monospace, Menlo, monospace', lineHeight: '1.68', overflow: 'auto' },
  '.cm-content': { caretColor: '#f2b23e', padding: '10px 0' },
  '.cm-line': { padding: '0 18px 0 6px' },
  '.cm-gutters': { backgroundColor: '#070707', color: '#3d3d45', border: 'none', paddingLeft: '10px' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 6px', minWidth: '36px' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#b4b4be' },
  '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,.028)' },
  '&.cm-focused': { outline: 'none' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'rgba(242,178,62,.2)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#f2b23e', borderLeftWidth: '1.5px' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'rgba(242,178,62,.14)', outline: '1px solid rgba(242,178,62,.5)' },
  '.cm-nonmatchingBracket, &.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'rgba(255,120,130,.14)', outline: '1px solid rgba(255,120,130,.4)' },
  '.cm-selectionMatch': { backgroundColor: 'rgba(242,178,62,.12)' },
  '.cm-searchMatch': { backgroundColor: 'rgba(224,184,119,.2)', outline: '1px solid rgba(224,184,119,.35)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'rgba(224,184,119,.36)' },
  '.cm-panels': { backgroundColor: '#101013', color: '#d4d4da', borderColor: 'rgba(255,255,255,.09)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid rgba(255,255,255,.09)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid rgba(255,255,255,.09)' },
  '.cm-textfield': { backgroundColor: '#17171b', border: '1px solid rgba(255,255,255,.1)', color: '#e6e6ea', borderRadius: '4px', fontSize: '12px', padding: '2px 6px', outline: 'none' },
  '.cm-button': { backgroundColor: '#1c1c21', backgroundImage: 'none', border: '1px solid rgba(255,255,255,.1)', color: '#d4d4da', borderRadius: '4px', fontSize: '11.5px', cursor: 'pointer' },
  '.cm-tooltip': { backgroundColor: '#16161a', border: '1px solid rgba(255,255,255,.12)', borderRadius: '6px', boxShadow: '0 14px 36px rgba(0,0,0,.55)', color: '#d4d4da' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'inherit', fontSize: '12px', maxHeight: '220px' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '3px 10px' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'rgba(242,178,62,.14)', color: '#f2f2f4' },
  '.cm-completionIcon': { opacity: '.45' },
  '.cm-foldGutter .cm-gutterElement': { color: '#4c4c55', padding: '0 2px', cursor: 'pointer' },
  '.cm-foldPlaceholder': { backgroundColor: '#1c1c21', border: '1px solid rgba(255,255,255,.1)', color: '#a3a3ac', borderRadius: '3px', padding: '0 5px' },
  '.cm-placeholder': { color: '#4c4c55' },
}, { dark: true });

const T = CM.tags;
const _hlRules = [
  { tag: [T.keyword, T.modifier, T.operatorKeyword, T.controlKeyword, T.moduleKeyword], color: '#e9b665' },
  { tag: [T.function(T.variableName), T.labelName], color: '#86b9e6' },
  { tag: [T.className, T.typeName, T.namespace, T.standard(T.typeName)], color: '#dfba82' },
  { tag: [T.string, T.special(T.string), T.docString], color: '#a7b98a' },
  { tag: [T.number, T.bool, T.atom, T.null], color: '#dd9982' },
  { tag: [T.propertyName, T.attributeName, T.definition(T.propertyName)], color: '#cfcfd9' },
  { tag: [T.definition(T.variableName), T.variableName, T.self], color: '#e4e4e9' },
  { tag: [T.comment, T.lineComment, T.blockComment, T.docComment], color: '#5c5c67', fontStyle: 'italic' },
  { tag: [T.meta, T.processingInstruction], color: '#7c7c88' },
  { tag: [T.tagName], color: '#e08f8f' },
  { tag: [T.heading], color: '#f2f2f4', fontWeight: '600' },
  { tag: [T.strong], fontWeight: '600', color: '#f2f2f4' },
  { tag: [T.emphasis], fontStyle: 'italic' },
  { tag: [T.strikethrough], textDecoration: 'line-through' },
  { tag: [T.link, T.url], color: '#86b9e6', textDecoration: 'underline' },
  { tag: [T.operator, T.punctuation, T.separator, T.bracket, T.angleBracket, T.squareBracket, T.paren, T.brace], color: '#85858f' },
  { tag: [T.regexp, T.escape, T.special(T.variableName), T.constant(T.variableName)], color: '#d8a878' },
  { tag: [T.monospace, T.quote], color: '#93c69c' },
  { tag: [T.invalid], color: '#ff8d95' },
].map((r) => ({ ...r, tag: [].concat(r.tag).filter(Boolean) })).filter((r) => r.tag.length);
const studioHighlight = CM.HighlightStyle.define(_hlRules);

export const codeView = {
  async mount(projectData) {
    projectId = projectData.project.id;
    tree = projectData.tree || [];
    ensureEditor();
    renderTree();
    renderTabs();
    if (activePath && tabs.find((t) => t.path === activePath)) showActive();
  },
  show() { if (view) view.requestMeasure(); },
  async refreshTree() {
    try {
      const res = await api(`/api/projects/${projectId}/tree`);
      tree = res.tree || [];
      renderTree();
    } catch (e) { toast('刷新文件列表失败：' + e.message, 'err'); }
  },
  openFile(path) { return openFile(path); },
  selectTab(path) { return openFile(path); },
};

function ensureEditor() {
  if (mounted) return;
  mounted = true;
  view = new CM.EditorView({
    state: CM.EditorState.create({ doc: '' }),
    parent: document.getElementById('editor-host'),
  });
  document.getElementById('btn-new-file').onclick = () => newFile();
  document.getElementById('btn-new-folder').onclick = () => newFolder();
  document.getElementById('btn-refresh-tree').onclick = () => codeView.refreshTree();
  document.getElementById('tree-search').addEventListener('input', (e) => { searchQuery = e.target.value.trim().toLowerCase(); renderTree(); });
  renderEmpty();
}

function renderEmpty() {
  const host = document.getElementById('editor-host');
  if (tabs.length) return;
  clear(host);
  host.append(h('div', { id: 'editor-empty' },
    h('div', { class: 'ee-icon' }, icon('code', 16)),
    h('div', null, '从左侧文件树选择文件开始编辑'),
    h('div', { class: 'ee-keys' },
      h('span', null, h('kbd', null, '⌘S'), '保存'),
      h('span', null, h('kbd', null, '⌘F'), '查找'),
      h('span', null, h('kbd', null, '⌘P'), '快速打开'),
    ),
  ));
}

/* ---------------------------------- 文件树 ---------------------------------- */

function filterTree(nodes, q) {
  if (!q) return nodes;
  const out = [];
  for (const n of nodes) {
    if (n.dir) {
      const kids = filterTree(n.children || [], q);
      if (kids.length || n.name.toLowerCase().includes(q)) out.push({ ...n, children: kids });
    } else if (n.name.toLowerCase().includes(q)) out.push(n);
  }
  return out;
}

function renderTree() {
  const host = document.getElementById('file-tree');
  clear(host);
  const nodes = filterTree(tree, searchQuery);
  if (!nodes.length) { host.append(h('div', { class: 'empty-tip' }, '没有匹配的文件')); return; }
  const walk = (list, depth) => {
    for (const n of list) {
      if (n.dir) {
        const isCol = collapsed.has(n.path);
        host.append(h('div', { class: 'tree-row dir', style: { paddingLeft: (4 + depth * 12) + 'px' }, onclick: () => { if (isCol) collapsed.delete(n.path); else collapsed.add(n.path); renderTree(); } },
          h('span', { class: 'arrow' }, icon(isCol ? 'chevron-right' : 'chevron-down', 11)), h('span', { class: 'fi' }, icon('folder', 13)), h('span', { class: 'name' }, n.name)));
        if (!isCol) walk(n.children || [], depth + 1);
      } else {
        const ext = (n.ext || '').replace('.', '');
        host.append(h('div', {
          class: 'tree-row' + (n.path === activePath ? ' active' : ''), style: { paddingLeft: (20 + depth * 12) + 'px' },
          onclick: () => openFile(n.path), title: n.path,
          oncontextmenu: (e) => { e.preventDefault(); deleteFileConfirm(n.path); },
        },
          h('span', { class: 'arrow' }), h('span', { class: 'fi', style: { color: EXT_COLOR[ext] || '' } }, icon('file', 12)), h('span', { class: 'name' }, n.name),
          h('span', { class: 'ext' }, ext || ''),
        ));
      }
    }
  };
  walk(nodes, 0);
}

/* ---------------------------------- 标签页 ---------------------------------- */

function renderTabs() {
  const host = document.getElementById('editor-tabs');
  clear(host);
  for (const t of tabs) {
    host.append(h('div', { class: 'etab' + (t.path === activePath ? ' active' : ''), onclick: () => activate(t.path), title: t.path },
      t.dirty ? h('span', { class: 'dot' }) : null,
      h('span', null, t.name),
      h('span', { class: 'x', onclick: (e) => { e.stopPropagation(); closeTab(t.path); }, title: '关闭' }, icon('x', 10)),
    ));
  }
}

function baseName(p) { return p.split('/').pop(); }

function langFor(path) {
  const ext = (path.split('.').pop() || '').toLowerCase();
  try {
    if (ext === 'ts' || ext === 'tsx') return CM.javascript({ typescript: true, jsx: ext === 'tsx' });
    if (ext === 'js' || ext === 'jsx' || ext === 'mjs' || ext === 'cjs') return CM.javascript({ jsx: true });
    if (ext === 'json') return CM.json();
    if (ext === 'html') return CM.html();
    if (ext === 'css') return CM.css();
    if (ext === 'md') return CM.markdown();
  } catch { /* 忽略语言加载失败 */ }
  return [];
}

function makeState(path, content) {
  return CM.EditorState.create({
    doc: content,
    extensions: [
      CM.lineNumbers(),
      CM.highlightActiveLineGutter(),
      CM.highlightSpecialChars(),
      CM.history(),
      CM.foldGutter(),
      CM.drawSelection(),
      CM.dropCursor(),
      CM.indentOnInput(),
      CM.syntaxHighlighting(studioHighlight),
      CM.bracketMatching(),
      CM.closeBrackets(),
      CM.autocompletion(),
      CM.highlightActiveLine(),
      CM.highlightSelectionMatches(),
      CM.keymap.of([
        { key: 'Mod-s', preventDefault: true, run: () => { saveActive(); return true; } },
        ...CM.closeBracketsKeymap, ...CM.defaultKeymap, ...CM.searchKeymap, ...CM.historyKeymap,
        ...CM.foldKeymap, ...CM.completionKeymap, CM.indentWithTab,
      ]),
      langFor(path),
      studioTheme,
      CM.EditorView.updateListener.of((u) => {
        if (!u.docChanged) return;
        const t = tabs.find((x) => x.path === activePath);
        if (t) { t.dirty = true; t.state = u.state; }
        const tabEl = document.querySelector('.etab.active');
        if (tabEl && !tabEl.querySelector('.dot')) tabEl.prepend(h('span', { class: 'dot' }));
      }),
    ],
  });
}

async function openFile(path) {
  const existing = tabs.find((t) => t.path === path);
  if (existing) { activate(path); return; }
  try {
    const res = await api(`/api/projects/${projectId}/file?path=${encodeURIComponent(path)}`);
    const tab = { path, name: baseName(path), dirty: false, state: makeState(path, res.content) };
    tabs.push(tab);
    activePath = path;
    renderTabs(); renderTree();
    showActive();
    view.focus();
  } catch (e) { toast('打开文件失败：' + e.message, 'err'); }
}

function activate(path) {
  if (activePath && activePath !== path) {
    const cur = tabs.find((t) => t.path === activePath);
    if (cur && view) cur.state = view.state;
  }
  activePath = path;
  renderTabs(); renderTree();
  showActive();
  view.focus();
}

function showActive() {
  const host = document.getElementById('editor-host');
  const t = tabs.find((x) => x.path === activePath);
  if (!t) { renderEmpty(); return; }
  const empty = document.getElementById('editor-empty');
  if (empty) empty.remove();
  if (!host.querySelector('.cm-editor')) view = new CM.EditorView({ state: t.state, parent: host });
  else view.setState(t.state);
}

async function closeTab(path) {
  const t = tabs.find((x) => x.path === path);
  if (!t) return;
  if (t.dirty) {
    const ok = await confirmModal('关闭未保存的文件', `「${t.name}」有未保存的修改，关闭后将丢失。`, '仍然关闭');
    if (!ok) return;
  }
  tabs = tabs.filter((x) => x.path !== path);
  if (activePath === path) {
    activePath = tabs.length ? tabs[tabs.length - 1].path : null;
    renderTabs();
    if (activePath) { const nt = tabs.find((x) => x.path === activePath); view.setState(nt.state); }
    else { clear(hostReset()); renderEmpty(); }
  } else renderTabs();
  renderTree();
  function hostReset() { const host = document.getElementById('editor-host'); host.innerHTML = ''; return host; }
}

async function saveActive() {
  const t = tabs.find((x) => x.path === activePath);
  if (!t) return;
  try {
    t.state = view.state;
    const content = view.state.doc.toString();
    await api(`/api/projects/${projectId}/file`, { method: 'PUT', body: { path: t.path, content } });
    t.dirty = false;
    renderTabs();
    toast(`已保存 ${t.name} · ${clockNow()}`, 'ok');
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
}

async function newFile() {
  const rel = await promptModal('新建文件', { label: '文件路径（相对项目目录）', placeholder: '例如 src/game/rules.ts', okText: '创建' });
  if (!rel) return;
  try {
    await api(`/api/projects/${projectId}/file`, { method: 'POST', body: { path: rel, content: '' } });
    await codeView.refreshTree();
    await openFile(rel);
    toast('已创建 ' + rel, 'ok');
  } catch (e) { toast('新建失败：' + e.message, 'err'); }
}

async function newFolder() {
  const rel = await promptModal('新建文件夹', { label: '文件夹路径（相对项目目录）', placeholder: '例如 src/game', okText: '创建' });
  if (!rel) return;
  try {
    await api(`/api/projects/${projectId}/mkdir`, { method: 'POST', body: { path: rel } });
    await codeView.refreshTree();
    toast('已创建 ' + rel, 'ok');
  } catch (e) { toast('新建失败：' + e.message, 'err'); }
}

async function deleteFileConfirm(path) {
  const ok = await confirmModal('删除文件', `确定删除「${path}」吗？此操作不可撤销。`, '删除');
  if (!ok) return;
  try {
    await api(`/api/projects/${projectId}/file?path=${encodeURIComponent(path)}`, { method: 'DELETE' });
    tabs = tabs.filter((t) => t.path !== path);
    if (activePath === path) {
      activePath = tabs.length ? tabs[tabs.length - 1].path : null;
      if (activePath) showActive(); else { document.getElementById('editor-host').innerHTML = ''; renderEmpty(); }
    }
    renderTabs();
    await codeView.refreshTree();
    toast('已删除 ' + path, 'ok');
  } catch (e) { toast('删除失败：' + e.message, 'err'); }
}