// 世界 · 启动器视图：世界列表（点击以主控玩家进入内核游玩）/ 我的发布 / BoxPlay 账号 / 游戏设置
import { api, h, clear, toast, confirmModal, customModal } from './api.js';
import { icon } from './icons.js';
import { runtimeView } from './runtime.js';

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
function fmtDT(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function fmtDate(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
}
function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}
const HEX_MARK = '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M32 4.5 55.5 17v30L32 59.5 8.5 47V17z" fill="rgba(224,169,78,.12)" stroke="#e0a94e" stroke-width="2.6"/><path d="M32 15 45.7 22.4v14.8L32 44.6 18.3 37.2V22.4z" fill="none" stroke="rgba(255,217,138,.48)" stroke-width="1.6"/><path d="M32 22.3 39.6 26.4v8.2L32 38.7l-7.6-4.1v-8.2z" fill="#e0a94e"/></svg>';
// BoxPlay 标志（冷蓝，与工作室琥珀区分）
const BP_MARK = '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M32 4.5 55.5 17v30L32 59.5 8.5 47V17z" fill="rgba(88,148,255,.14)" stroke="#5b93ff" stroke-width="2.6"/><path d="M24 21h11.5a6.5 6.5 0 0 1 3.3 12.1A7.4 7.4 0 0 1 36.4 45H24zm6 5v4h5a2 2 0 0 0 0-4zm0 8.4v4.2h5.9a2.1 2.1 0 0 0 0-4.2z" fill="#8fb6ff"/></svg>';

export const worldView = {
  el: null, cb: null, mounted: false,
  tab: 'worlds', worlds: [], publishes: [], bp: null, config: null,
  bpLoaded: false, bpError: '',
  query: '', sort: 'new',
  gridEl: null,

  mount(cb) {
    this.cb = cb || {};
    this.el = $('view-world');
    this.mounted = true;
  },

  async show(tab) {
    if (!this.mounted) this.mount(this.cb);
    if (tab) this.tab = tab;
    if (this.tab === 'account') this.query = '';
    await this.refresh();
    this.render();
    this.loadBp(this.tab === 'account');
  },
  hide() {},

  async refresh() {
    const [w, p, cfg] = await Promise.all([
      api('/api/worlds').catch(() => ({ worlds: [] })),
      api('/api/publishes').catch(() => ({ publishes: [] })),
      api('/api/config').catch(() => null),
    ]);
    this.worlds = w.worlds || [];
    this.publishes = p.publishes || [];
    this.config = cfg;
  },

  async loadBp(force) {
    try {
      const r = await api('/api/boxplay');
      const sig = (x) => x ? JSON.stringify([x.authenticated, x.site, x.version, x.error, x.deviceId]) : '';
      const changed = sig(this.bp) !== sig(r);
      this.bp = r; this.bpLoaded = true; this.bpError = '';
      if (changed || force) {
        // 账号页正在显示 / 登录态变化时才重绘，避免世界列表搜索框失焦
        if (this.tab === 'account' || changed) this.render();
      }
    } catch (e) {
      this.bpLoaded = true; this.bpError = e.message || String(e);
      if (this.tab === 'account') this.render();
    }
  },

  render() {
    if (!this.el) this.el = $('view-world');
    clear(this.el);
    const bp = this.bp || {};
    const authed = !!bp.authenticated;
    const side = h('aside', { class: 'wv-side' },
      h('div', { class: 'wv-brand' },
        h('span', { class: 'wv-brand-mark', html: HEX_MARK }),
        h('div', null, h('b', null, 'BOX3 STUDIO'), h('small', null, '世界 · 启动器')),
      ),
      h('nav', { class: 'wv-nav' },
        this.navItem('worlds', 'gamepad', '世界'),
        this.navItem('publishes', 'send', '我的发布', this.publishes.length ? String(this.publishes.length) : ''),
        this.navItem('account', 'user', 'BoxPlay 账号'),
        this.navItem('settings', 'settings', '游戏设置'),
      ),
      h('div', { class: 'wv-spacer' }),
      h('button', { class: 'wv-user' + (authed ? ' is-on' : ''), title: authed ? 'BoxPlay 账号已登录' : '登录 BoxPlay 账号', onclick: () => this.switchTab('account') },
        h('span', { class: 'wv-user-ava is-bp' + (authed ? ' on' : ''), html: BP_MARK }),
        h('span', { class: 'wv-user-txt' },
          h('b', null, authed ? 'BoxPlay 账号' : 'BoxPlay 未登录'),
          h('small', null, authed ? ((bp.site || 'https://dao3.fun').replace(/^https?:\/\//, '') + ' · 已授权') : '点击登录 / 授权设备')),
        icon('chevron-right', 13),
      ),
      h('button', { class: 'wv-exit', title: '退出启动器，回到项目中心', onclick: () => this.cb.goHome && this.cb.goHome() },
        icon('exit', 14), h('span', null, '退出游戏')),
    );
    const main = h('section', { class: 'wv-main' });
    if (this.tab === 'worlds') main.append(this.renderWorlds());
    else if (this.tab === 'publishes') main.append(this.renderPublishes());
    else if (this.tab === 'account') main.append(this.renderAccount());
    else main.append(this.renderSettings());
    this.el.append(h('div', { class: 'wv' }, side, main));
  },

  navItem(tab, ico, label, badge) {
    return h('button', {
      class: 'wv-nav-item' + (this.tab === tab ? ' active' : ''),
      onclick: () => this.switchTab(tab),
    }, icon(ico, 15), h('span', null, label), badge ? h('em', null, badge) : null);
  },

  async switchTab(tab) {
    this.tab = tab;
    if (tab === 'publishes') { try { await this.refresh(); } catch { /* ignore */ } }
    this.render();
    if (tab === 'account') this.loadBp(true);
  },

  /* ================================ 世界 ================================ */
  renderWorlds() {
    const wrap = h('div', { class: 'wv-tab wv-worlds' });
    const sortSel = h('select', { class: 'wv-sort', title: '排序方式', onchange: (e) => { this.sort = e.target.value; this.renderWorldGrid(); } },
      h('option', { value: 'new', selected: this.sort === 'new' }, '最新添加'),
      h('option', { value: 'old', selected: this.sort === 'old' }, '最早添加'),
      h('option', { value: 'voxels', selected: this.sort === 'voxels' }, '体素最多'),
      h('option', { value: 'name', selected: this.sort === 'name' }, '按名称'),
    );
    const searchIn = h('input', {
      class: 'wv-search-in', placeholder: '搜索世界 / 工程', autocomplete: 'off', value: this.query,
      oninput: (e) => { this.query = e.target.value; this.renderWorldGrid(); },
    });
    wrap.append(
      h('header', { class: 'wv-head' },
        h('h2', null, '世界', h('span', { class: 'wv-count mono' }, String(this.worlds.length))),
        h('div', { class: 'wv-tools' },
          sortSel,
          h('div', { class: 'wv-search' }, icon('search', 13), searchIn),
          h('button', { class: 'wv-add', title: '导入神岛导出包 / 打开已有项目', onclick: () => this.showAddMenu() }, icon('plus', 16)),
        ),
      ),
    );
    this.gridEl = h('div', { class: 'wv-grid' });
    wrap.append(this.gridEl);
    this.renderWorldGrid();
    return wrap;
  },

  renderWorldGrid() {
    const host = this.gridEl;
    if (!host) return;
    clear(host);
    const q = this.query.trim().toLowerCase();
    const list = this.worlds.filter((w) => !q || (w.title || w.name || '').toLowerCase().includes(q));
    const sorted = list.slice().sort((a, b) => {
      if (this.sort === 'old') return (a.addedAt || 0) - (b.addedAt || 0);
      if (this.sort === 'voxels') return (b.map?.voxels || 0) - (a.map?.voxels || 0);
      if (this.sort === 'name') return String(a.title || a.name).localeCompare(String(b.title || b.name), 'zh');
      return (b.addedAt || 0) - (a.addedAt || 0);
    });
    if (!sorted.length) {
      host.append(h('div', { class: 'wv-empty' },
        h('div', { class: 'wv-empty-ico' }, icon('gamepad', 26)),
        h('b', null, q ? '没有匹配的世界' : '还没有世界'),
        h('span', null, q ? '换个关键词，或者点右上角「+」导入新的神岛地图导出包' : '点右上角「+」导入神岛 DAO3 导出包 (.zip)，或打开本机的 Box3 工程；导入后就能在这里启动'),
      ));
      return;
    }
    for (const w of sorted) {
      const isMap = w.kind === 'map';
      const card = h('article', {
        class: 'wv-card' + (isMap ? '' : ' is-bp'),
        title: isMap ? '点击以主控玩家进入世界' : '点击打开 Box3 工程',
        onclick: () => { if (isMap) this.playWorld(w); else this.cb.openProject && this.cb.openProject(w.id); },
      },
        h('div', { class: 'wv-cover' },
          w.cover ? h('img', { src: w.cover, alt: w.title || w.name, loading: 'lazy', onerror: (e) => { e.target.remove(); } }) : null,
          h('div', { class: 'wv-cover-fb' + (isMap ? '' : ' is-bp'), html: isMap ? icon('cube', 24) : BP_MARK }),
          h('span', { class: 'wv-cover-play' + (isMap ? '' : ' is-bp') }, icon('play', 12), isMap ? '进入世界' : '打开工程'),
        ),
        h('div', { class: 'wv-card-main' },
          h('div', { class: 'wv-card-title' }, h('b', null, w.title || w.name), h('span', { class: 'wv-tag' + (isMap ? '' : ' is-bp') }, isMap ? '地图' : 'BoxPlay')),
          h('div', { class: 'wv-card-sub mono' }, (isMap ? '导入于 ' : 'Box3 工程 · ') + fmtDT(w.addedAt || w.map?.importedAt)),
          h('div', { class: 'wv-card-stats mono' },
            isMap ? h('span', null, h('b', null, (w.map?.voxels || 0).toLocaleString()), ' 体素') : null,
            isMap ? h('span', null, h('b', null, String(w.map?.distinct || 0)), ' 方块') : null,
            isMap && w.map?.shape ? h('span', null, w.map.shape.join('×')) : null,
            isMap ? null : h('span', null, h('b', null, w.hasNodeModules ? '依赖已安装' : '依赖未安装'), w.hasNodeModules ? '' : ' · 打开后可执行安装'),
          ),
          h('div', { class: 'wv-card-foot' },
            w.map?.lastPublish ? h('span', { class: 'wv-pub-badge' }, '已发布 v' + (w.map.lastPublish.version || '1.0.0')) : null,
            h('button', { class: 'wv-edit-btn', title: isMap ? '在编辑器中打开这个地图' : '在编辑器中打开这个 Box3 工程', onclick: (e) => { e.stopPropagation(); this.cb.openProject && this.cb.openProject(w.id); } }, icon('wrench', 11), h('span', null, isMap ? '编辑' : '打开')),
          ),
        ),
      );
      host.append(card);
    }
  },

  playWorld(w) {
    runtimeView.playWorld(w.id, w.title || w.name);
  },

  showAddMenu() {
    customModal({
      title: '添加世界',
      subtitle: '世界来自神岛 DAO3 导出包（.zip），或已在本机的工程文件夹',
      width: 460,
      body: [
        h('button', { class: 'wv-addopt', onclick: () => { const c = this.cb; customModalClose(); c.importZip && c.importZip(); } },
          h('span', { class: 'wv-addopt-ico' }, icon('upload', 17)),
          h('span', null, h('b', null, '导入神岛地图导出包'), h('small', null, '选择 .zip，自动解析体素 / 模型 / 界面 / 音乐 / 天气')),
        ),
        h('button', { class: 'wv-addopt', onclick: () => { const c = this.cb; customModalClose(); c.openFolder && c.openFolder(); } },
          h('span', { class: 'wv-addopt-ico' }, icon('folder-open', 17)),
          h('span', null, h('b', null, '打开已有项目文件夹'), h('small', null, '神岛地图文件夹或 Box3 / BoxPlay 工程文件夹')),
        ),
      ],
      actions: (close) => [h('button', { class: 'btn ghost', onclick: () => close(null) }, '取消')],
      onMount: (box, close) => { customModalClose = () => close(null); },
    });
  },

  /* ================================ 我的发布 ================================ */
  renderPublishes() {
    const wrap = h('div', { class: 'wv-tab wv-pubs' });
    wrap.append(
      h('header', { class: 'wv-head' },
        h('h2', null, '我的发布', h('span', { class: 'wv-count mono' }, String(this.publishes.length))),
        h('div', { class: 'wv-head-note mono' }, 'BoxPlay 作品记录 · ~/.box3-studio/publishes'),
      ),
    );
    if (!this.publishes.length) {
      wrap.append(h('div', { class: 'wv-empty' },
        h('div', { class: 'wv-empty-ico' }, icon('send', 26)),
        h('b', null, '还没有发布过作品'),
        h('span', null, '打开一张地图或 BoxPlay 工程，点右上角的「发布」，发布记录就会出现在这里'),
        h('button', { class: 'btn accent sm', onclick: () => this.switchTab('worlds') }, icon('gamepad', 12), h('span', null, '去世界列表')),
      ));
      return wrap;
    }
    const list = h('div', { class: 'wv-pub-list' });
    for (const p of this.publishes) {
      const row = h('div', { class: 'wv-pub' },
        h('div', { class: 'wv-pub-cover' },
          h('span', { class: 'wv-pub-ico' }, icon(p.mode === 'boxplay' ? 'upload' : 'layers', 18)),
          p.kind === 'map' && p.exists ? h('img', { src: `/api/publishes/${p.id}/cover`, alt: '', loading: 'lazy', onerror: (e) => { e.target.remove(); } }) : null,
        ),
        h('div', { class: 'wv-pub-main' },
          h('div', { class: 'wv-pub-title' },
            h('b', null, p.title || '未命名'),
            h('span', { class: 'wv-ver mono' }, 'v' + (p.version || '1.0.0')),
            h('span', { class: 'wv-tag' + ((p.mode === 'boxplay' || p.provider === 'boxplay') ? ' is-bp' : '') },
              p.provider === 'boxplay'
                ? (p.published ? 'BoxPlay · 已发布' : (p.publicationStatus === 'pending' ? 'BoxPlay · 审核中' : 'BoxPlay · 已上传'))
                : (p.mode === 'boxplay' ? 'BoxPlay' : '地图发布包')),
          ),
          h('div', { class: 'wv-pub-meta mono' },
            '发布于 ' + fmtDT(p.finishedAt || p.createdAt) +
            (p.provider === 'boxplay' && p.workId ? ' · 作品 ' + p.workId : '') +
            (p.size ? ' · ' + fmtBytes(p.size) : '') +
            (p.voxels ? ` · ${Number(p.voxels).toLocaleString()} 体素` : '') +
            (p.shape ? ` · ${p.shape.join('×')}` : ''),
          ),
          p.notes ? h('div', { class: 'wv-pub-notes' }, p.notes) : null,
          (p.provider === 'boxplay')
            ? h('div', { class: 'wv-pub-links' },
                p.manageUrl ? h('a', { class: 'wv-pub-link', href: p.manageUrl, target: '_blank', rel: 'noreferrer', title: p.manageUrl }, icon('upload', 11), h('span', null, 'BoxPlay 作品页')) : null,
                p.playUrl ? h('a', { class: 'wv-pub-link accent', href: p.playUrl, target: '_blank', rel: 'noreferrer', title: p.playUrl }, icon('gamepad', 11), h('span', null, '试玩')) : null,
              )
            : (p.dir ? h('div', { class: 'wv-pub-dir mono', title: p.dir }, p.dir) : null),
        ),
        h('div', { class: 'wv-pub-acts' },
          p.exists ? h('button', { class: 'wv-edit-btn', title: '在访达 / 资源管理器中显示', onclick: async () => {
            try { await api(`/api/publishes/${p.id}/reveal`, { method: 'POST', body: {} }); } catch (e) { toast(e.message, 'err'); }
          } }, icon('folder-open', 12), h('span', null, '打开文件夹')) : h('span', { class: 'wv-pub-gone mono' }, '文件已移除'),
          h('button', { class: 'wv-icon-danger', title: '删除发布记录', onclick: async () => {
            const ok = await confirmModal('删除发布记录', `删除「${p.title}」v${p.version} 的发布记录与发布包目录？`, '删除');
            if (!ok) return;
            try { await api(`/api/publishes/${p.id}`, { method: 'DELETE' }); toast('已删除发布记录', 'ok'); await this.refresh(); this.render(); } catch (e) { toast(e.message, 'err'); }
          } }, icon('trash', 13)),
        ),
      );
      list.append(row);
    }
    wrap.append(list);
    return wrap;
  },

  /* ================================ BoxPlay 账号 ================================ */
  renderAccount() {
    const bp = this.bp;
    const c = this.config || {};
    const wrap = h('div', { class: 'wv-tab wv-acc' });
    wrap.append(
      h('header', { class: 'wv-head' },
        h('h2', null, 'BoxPlay 账号'),
        h('div', { class: 'wv-head-note mono' }, 'dao3.fun' + (bp?.version ? ' · 内嵌 BoxPlay CLI v' + bp.version : (c.boxplay?.version ? ' · BoxPlay CLI v' + c.boxplay.version : ''))),
      ),
    );
    if (!bp) {
      wrap.append(h('div', { class: 'wv-acc-loading' },
        h('span', { class: 'spin' }),
        h('span', null, this.bpError ? ('读取 BoxPlay 账号失败：' + this.bpError) : '正在读取 BoxPlay 账号状态…'),
        h('button', { class: 'btn ghost sm', onclick: () => { this.bp = null; this.render(); this.loadBp(true); } }, '重试'),
      ));
      return wrap;
    }
    const authed = !!bp.authenticated;
    const site = (bp.site || 'https://dao3.fun').replace(/^https?:\/\//, '');
    const shortId = bp.deviceId ? String(bp.deviceId).slice(0, 8) + '…' + String(bp.deviceId).slice(-4) : '—';
    const row = (k, v, mono) => h('div', { class: 'wv-set-row' }, h('span', null, k), h('b', { class: mono ? 'mono' : '', title: String(v) }, v));

    const left = h('div', { class: 'wv-acc-stage' + (authed ? ' is-on' : '') },
      h('div', { class: 'wv-acc-glow' }),
      h('div', { class: 'wv-acc-mark', html: BP_MARK }),
      h('div', { class: 'wv-acc-pill' }, h('i', null), authed ? '已登录' : '未登录'),
      h('div', { class: 'wv-acc-site mono' }, site),
    );

    const right = h('div', { class: 'wv-acc-side' });
    if (authed) {
      right.append(
        h('div', { class: 'wv-acc-name' }, h('b', null, 'BoxPlay 账号'), h('span', { class: 'wv-tag is-bp' }, '设备已授权')),
        h('div', { class: 'wv-acc-sub mono' }, '当前设备已通过 BoxPlay 账号授权，构建 / 预览 / 发布都会使用这个账号。'),
        h('div', { class: 'wv-acc-card' },
          row('授权站点', bp.site || 'https://dao3.fun', true),
          row('设备 ID', shortId, true),
          row('授权有效期至', bp.expiresAt ? fmtDate(bp.expiresAt) : '—', true),
          row('凭据存储', bp.keyStorage === 'keychain' ? '系统钥匙串（keychain）' : (bp.keyStorage || '—'), true),
          row('BoxPlay CLI', (bp.embedded ? '内嵌 ' : '系统安装 ') + (bp.version ? 'v' + bp.version : ''), true),
        ),
        h('div', { class: 'wv-acc-actions' },
          h('button', { class: 'wv-btn-round', onclick: () => { this.loadBp(true); toast('已刷新 BoxPlay 账号状态', 'ok'); } }, '刷新状态'),
          h('button', { class: 'wv-btn-round wv-btn-slim', title: '在客户端内打开 dao3.fun', onclick: () => window.open('https://dao3.fun/', '_blank', 'noopener') }, '打开 BoxPlay'),
        ),
        h('button', { class: 'wv-btn-outline', onclick: async () => {
          const ok = await confirmModal('退出 BoxPlay 账号', '将撤销这台设备的 BoxPlay 授权并删除本机凭据，下次发布需要重新登录。', '退出登录');
          if (!ok) return;
          try {
            const r = await api('/api/boxplay/logout', { method: 'POST', body: {} });
            this.bp = r; this.render(); toast('已退出 BoxPlay 账号', 'ok');
          } catch (e) { toast(e.message, 'err'); }
        } }, '退出登录'),
        h('div', { class: 'wv-acc-hint mono' }, 'BOXPLAY ACCOUNT · 账号、授权与作品都属于 dao3.fun 的 BoxPlay 账号'),
      );
    } else {
      const kids = [
        h('div', { class: 'wv-acc-name' }, h('b', null, '登录 BoxPlay'), h('span', { class: 'wv-tag is-bp' }, '未登录')),
        h('div', { class: 'wv-acc-sub' }, '使用 BoxPlay（dao3.fun）账号为新设备授权：发布作品、云端数据与多人房间都走同一个账号，不再是单独的本地资料。'),
      ];
      if (bp.error) kids.push(h('div', { class: 'wv-acc-err' }, icon('alert', 12), h('span', null, String(bp.error).slice(0, 160))));
      kids.push(
        h('div', { class: 'wv-acc-card' },
          row('授权站点', bp.site || 'https://dao3.fun', true),
          row('BoxPlay CLI', (bp.embedded ? '内嵌 ' : '系统安装 ') + (bp.version ? 'v' + bp.version : ''), true),
          row('授权方式', '默认浏览器（Chrome）打开授权页 + 六位设备验证码', false),
        ),
        h('div', { class: 'wv-acc-actions' },
          h('button', { class: 'btn accent', onclick: () => this.startLogin() }, icon('user', 13), h('span', null, '登录 BoxPlay')),
          h('button', { class: 'wv-btn-round wv-btn-slim', title: '刷新状态', onclick: () => { this.bp = null; this.render(); this.loadBp(true); } }, '刷新'),
        ),
        h('div', { class: 'wv-acc-hint mono' }, 'BOXPLAY ACCOUNT · 凭据保存在本机 ~/.boxplay/credentials.json，私钥在系统钥匙串'),
      );
      right.append(...kids);
    }
    wrap.append(h('div', { class: 'wv-acc-grid' }, left, right));
    return wrap;
  },

  startLogin() {
    const codeEl = h('div', { class: 'wv-code' }, '······');
    const urlEl = h('div', { class: 'wv-login-url mono' }, '正在向 BoxPlay 申请设备授权…');
    const msgEl = h('div', { class: 'wv-login-msg' }, '');
    let stopped = false, timer = null, curUrl = '', autoOpened = false;
    const openBtn = h('button', { class: 'btn accent', disabled: true, onclick: () => { if (curUrl) window.open(curUrl, '_blank', 'noopener'); } }, '用默认浏览器打开授权页');
    customModal({
      title: '登录 BoxPlay',
      subtitle: '在 BoxPlay 授权页输入下面的设备验证码，确认授权这台设备',
      width: 480,
      body: [
        h('div', { class: 'wv-login-code-wrap' }, codeEl),
        h('div', { class: 'wv-login-steps' },
          h('span', null, '① 默认浏览器打开授权页'), h('i', null), h('span', null, '② 输入设备验证码'), h('i', null), h('span', null, '③ 在 BoxPlay 确认授权'),
        ),
        urlEl, msgEl,
      ],
      actions: (close) => [
        openBtn,
        h('button', { class: 'btn ghost', onclick: () => close(null) }, '取消'),
      ],
      onMount: (box, close) => {
        const apply = (st) => {
          if (!st) return;
          if (st.code && !codeEl.classList.contains('ready')) {
            codeEl.textContent = st.code.slice(0, 3) + ' ' + st.code.slice(3);
            codeEl.classList.add('ready');
            msgEl.textContent = '等待在 BoxPlay 授权页确认…';
          }
          if (st.url && st.url !== curUrl) {
            curUrl = st.url; openBtn.disabled = false;
            urlEl.textContent = st.url; urlEl.title = st.url;
            // 首次拿到授权链接时自动用系统默认浏览器（Chrome）打开，用户在浏览器里登录 BoxPlay 并确认
            if (!autoOpened) { autoOpened = true; try { window.open(curUrl, '_blank', 'noopener'); } catch { /* 可手动点按钮 */ } }
          }
          if (st.status === 'error') { msgEl.textContent = st.message || '授权失败，请重试'; msgEl.classList.add('err'); }
        };
        (async () => {
          try { apply(await api('/api/boxplay/login', { method: 'POST', body: {} })); }
          catch (e) { msgEl.textContent = e.message; msgEl.classList.add('err'); }
          timer = setInterval(async () => {
            if (stopped) return;
            if (!box.isConnected) {
              // 弹窗被 Esc / 遮罩关闭：停止轮询并取消后台登录进程
              stopped = true; clearInterval(timer);
              try { await api('/api/boxplay/login', { method: 'DELETE' }); } catch { /* ignore */ }
              return;
            }
            let st;
            try { st = await api('/api/boxplay/login'); } catch { return; }
            apply(st);
            if (st.status === 'done') {
              stopped = true; clearInterval(timer);
              toast('BoxPlay 登录成功，当前设备已授权', 'ok');
              close(true);
              this.bp = null; this.render();
              await this.loadBp(true);
            } else if (st.status === 'error' || st.status === 'idle') {
              stopped = true; clearInterval(timer);
            }
          }, 1100);
        })();
      },
    });
  },

  /* ================================ 游戏设置 ================================ */
  renderSettings() {
    const c = this.config || {};
    const platformName = c.platform === 'darwin' ? 'macOS' : c.platform === 'win32' ? 'Windows' : (c.platform || '—');
    const isElectron = document.body.classList.contains('is-electron');
    const row = (k, v, mono) => h('div', { class: 'wv-set-row' }, h('span', null, k), h('b', { class: mono ? 'mono' : '' }, v));
    const bpTxt = c.boxplay?.embedded ? ('内嵌 ' + (c.boxplay.version ? 'v' + c.boxplay.version : '')).trim()
      : (c.boxplay?.exists ? ('系统安装 ' + (c.boxplay.version ? 'v' + c.boxplay.version : '')).trim() : '未找到');
    const wrap = h('div', { class: 'wv-tab wv-settings' },
      h('header', { class: 'wv-head' }, h('h2', null, '游戏设置')),
      h('div', { class: 'wv-set-card' },
        h('div', { class: 'wv-set-title' }, '关于 Box3 Studio'),
        row('版本', 'v' + (c.version || '1.6.0'), true),
        row('平台', platformName),
        row('运行内核', isElectron ? 'Electron · Chromium（Chrome 内核）' : '浏览器内核'),
        row('BoxPlay CLI', bpTxt, true),
        row('运行环境', (c.builtinRuntime ? '内置 Node v' : 'Node v') + (c.node || '—') + (c.npmBundled ? ' · 内嵌 npm · 无需安装任何依赖' : ''), true),
      ),
      h('div', { class: 'wv-set-card' },
        h('div', { class: 'wv-set-title' }, '工作区'),
        row('项目目录', c.workspace || '—', true),
        row('已登记项目', String((c.projects || []).length), true),
        row('配置目录', '~/.box3-studio', true),
      ),
      h('div', { class: 'wv-set-card' },
        h('div', { class: 'wv-set-title' }, '界面'),
        row('主题', '琥珀黑金 · 深色'),
        row('语言', '简体中文'),
      ),
      h('div', { class: 'wv-set-acts' },
        h('button', { class: 'btn accent sm', onclick: async (e) => {
          const b = e.currentTarget; if (b.dataset.busy) return; b.dataset.busy = '1';
          const old = b.querySelector('span'); if (old) old.textContent = '检查中…';
          try {
            const r = await fetch('https://api.github.com/repos/deepseekv5/box3-studio/releases/latest', { headers: { accept: 'application/vnd.github+json' } });
            const j = await r.json();
            const latest = String(j.tag_name || '').replace(/^v/, '');
            const cur = String(c.version || '0');
            const cmp = (a, b2) => { const pa = a.split('.').map(Number), pb = b2.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); } return 0; };
            if (latest && cmp(latest, cur) > 0) {
              toast(`发现新版本 v${latest}，已打开 GitHub Release`, 'ok');
              try { window.open(j.html_url, '_blank'); } catch { /* ignore */ }
            } else toast(`当前已是最新版本 v${cur}`, 'ok');
          } catch { toast('检查更新失败：无法连接 GitHub', 'err'); }
          finally { delete b.dataset.busy; if (old) old.textContent = '检查更新'; }
        } }, icon('refresh', 12), h('span', null, '检查更新')),
        h('button', { class: 'btn ghost sm', onclick: () => this.cb.goHome && this.cb.goHome() }, icon('folder', 12), h('span', null, '回到项目中心')),
      ),
    );
    return wrap;
  },
};

let customModalClose = () => {};