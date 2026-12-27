// clientui.js — 运行期客户端 API（官方 ClientAPI.d.ts：ui 节点树 / input / screen / Audio / 向量辅助）
// 全部由真实 DOM 承载：脚本创建的节点会出现在运行画面上，属性写入即改样式。

/* ---------------- 事件发射器 ---------------- */
export class EventEmitter {
  constructor() { this._m = new Map(); }
  _list(type) { let a = this._m.get(type); if (!a) this._m.set(type, a = []); return a; }
  on(type, listener) { if (typeof listener === "function") this._list(type).push({ listener }); return this; }
  add(type, listener) { return this.on(type, listener); }
  once(type, listener) { if (typeof listener !== "function") return this; const rec = { listener, once: true }; this._list(type).push(rec); return this; }
  remove(type, listener) {
    const a = this._m.get(type); if (!a) return this;
    // 官方 remove 只摘掉找到的第一个，removeAll 才清空同名全部
    const i = listener ? a.findIndex((r) => r.listener === listener) : -1;
    if (i >= 0) a.splice(i, 1);
    return this;
  }
  off(type, listener) { return this.remove(type, listener); }
  removeAll(type, listener) {
    if (type == null) { this._m.clear(); return this; }
    const a = this._m.get(type);
    if (!a) return this;
    if (listener) this.remove(type, listener);
    else this._m.delete(type);
    return this;
  }
  emit(type, event) {
    const a = this._m.get(type); if (!a) return;
    for (const rec of a.slice()) {
      if (rec.once) { const i = a.indexOf(rec); if (i >= 0) a.splice(i, 1); }
      try { rec.listener(event); } catch (err) { console.warn("UI 事件回调出错:", type, err && err.message); }
    }
  }
}

/* ---------------- 向量辅助 ---------------- */
export class Vec2 {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  copy(val) { if (val) { this.x = +val.x || 0; this.y = +val.y || 0; } return this; }
  static create(val) { return new Vec2(val && val.x, val && val.y); }
}
export class Vec3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  get r() { return this.x; } set r(v) { this.x = v; }
  get g() { return this.y; } set g(v) { this.y = v; }
  get b() { return this.z; } set b(v) { this.z = v; }
  copy(val) { if (val) { this.x = +val.x || 0; this.y = +val.y || 0; this.z = +val.z || 0; } return this; }
  // 官方 UI 侧用 r/g/b 写法且量程是 0-255（Vec3.create({r:255,g:0,b:0})），这里两种键名都收
  static create(val) {
    const v = val || {};
    const src = (v.r != null || v.g != null || v.b != null) ? { x: v.r, y: v.g, z: v.b } : v;
    return new Vec3(+src.x || 0, +src.y || 0, +src.z || 0);
  }
}
export class Coord2 {
  constructor() { this.offset = new Vec2(); this.scale = new Vec2(); }
  copy(val) { if (val) { this.offset.copy(val.offset); this.scale.copy(val.scale); } return this; }
  static create(val) { const c = new Coord2(); if (val) { c.offset.copy(val.offset || val); c.scale.copy(val.scale || {}); } return c; }
}

// 0-255 的颜色写法（官方 UI 侧口径），同时兼容 0~1 的浮点写法以免误伤已有脚本
function cssOf(v3, alpha) {
  const raw = [(v3 && v3.x) || 0, (v3 && v3.y) || 0, (v3 && v3.z) || 0];
  const f = raw.map((n) => (n > 1 ? Math.round(n) : Math.round(n * 255)));
  return `rgba(${f[0]},${f[1]},${f[2]},${alpha == null ? 1 : Math.max(0, Math.min(1, +alpha))})`;
}

const FONTS = { 0: "", 1: '"Baloo 2","PingFang SC",sans-serif', 2: '"Courier New",monospace', 3: 'Georgia,serif' };
const ALIGN_X = { Left: "left", Center: "center", Right: "right", left: "left", center: "center", right: "right" };
const ALIGN_Y = { Top: "flex-start", Center: "center", Bottom: "flex-end", top: "flex-start", center: "center", bottom: "flex-end" };
const FIT = { Fill: "fill", Contain: "contain", Cover: "cover", None: "none", 0: "fill", 1: "contain", 2: "cover", 3: "none" };
// 官方 richText 只支持 <font size color> 与 <stroke thickness opacity color> 两种标签，且属性必须真的生效；
// 其余标签按纯文本处理，用 DOMParser 白名单重建，避免把脚本内容当 HTML 执行
const RICH_OK = new Map([["FONT", ["size", "color"]], ["STROKE", ["thickness", "opacity", "color"]]]);
function sanitizeRich(html, depth) {
  if (depth > 12) return document.createDocumentFragment();
  const doc = new DOMParser().parseFromString(`<body>${String(html == null ? "" : html)}</body>`, "text/html");
  const frag = document.createDocumentFragment();
  for (const node of Array.from(doc.body.childNodes)) {
    if (node.nodeType === 3) { frag.appendChild(document.createTextNode(node.data)); continue; }
    if (node.nodeType !== 1) continue;
    const allow = RICH_OK.get(node.tagName);
    if (!allow) { frag.appendChild(document.createTextNode(node.textContent)); continue; }
    const el = document.createElement(node.tagName === "FONT" ? "span" : "span");
    for (const a of allow) {
      const v = node.getAttribute(a);
      if (v == null) continue;
      if (a === "size") el.style.fontSize = (/^[0-9.]+$/.test(v) ? v + "px" : v);
      else if (a === "thickness") el.style.webkitTextStrokeThickness = v + "px";
      else if (a === "opacity") el.style.webkitTextStrokeOpacity = String(Math.max(0, Math.min(1, +v || 0)));
      else el.style[a] = v;
    }
    el.appendChild(sanitizeRich(node.innerHTML, depth + 1));
    frag.appendChild(el);
  }
  return frag;
}

/* ---------------- 节点基类 ---------------- */
export class UiNode {
  constructor(host) {
    this.name = "";
    this._children = [];
    this._parent = null;
    this.events = new EventEmitter();
    this.uiScale = undefined;
    this.el = host || document.createElement("div");
    // 只有真的绑了指针事件的节点才吃鼠标（脚本 events.on("pointerdown") 时自动打开），
    // 装饰性的整屏图片 / 文本默认穿透，不然点画面锁视角、点模型交互都会被 UI 挡住
    this._interactive = false;
    const ev = this.events;
    const wrapOn = (fn) => function (type, listener) {
      if (/^(pointer|click|mouse|touch)/i.test(String(type || ""))) this._owner._interactive = true;
      return fn.call(this, type, listener);
    };
    ev._owner = this;
    const on0 = ev.on.bind(ev), once0 = ev.once.bind(ev);
    ev.on = wrapOn(on0);
    ev.once = wrapOn(once0);
  }
  get children() { return this._children.slice(); }
  get parent() { return this._parent; }
  set parent(node) {
    if (node === this._parent) return;
    const old = this._parent;
    if (old) { const i = old._children.indexOf(this); if (i >= 0) old._children.splice(i, 1); }
    this._parent = node || null;
    if (node) { node._children.push(this); if (this.el && this.el.parentNode !== node.el) node.el.appendChild(this.el); }
    else if (this.el && this.el.parentNode) this.el.parentNode.removeChild(this.el);
    if (node && node._layout) node._layout();
    this._layout();
  }
  findChildByName(name) {
    for (const child of this._children) {
      if (child.name === name) return child;
      const found = child.findChildByName(name);
      if (found) return found;
    }
    return undefined;
  }
  _apply() {}
  _layout() { this._apply(); for (const c of this._children) c._layout(); }
  _copyInto(dst) {
    dst.name = this.name;
    if (this.uiScale) dst.uiScale = this.uiScale;
    return dst;
  }
  clone() {
    const c = new this.constructor(this._makeEl ? this._makeEl() : undefined, this._ui);
    this._copyInto(c);
    for (const ch of this._children) { const cc = ch.clone(); cc.parent = c; }
    return c;
  }
  destroy() { this.parent = null; this.events.removeAll(); }
}

/* ---------------- 可渲染基类 ---------------- */
export class UiRenderable extends UiNode {
  constructor(host) {
    super(host);
    this.anchor = new Vec2(0, 0);
    this.position = new Coord2();
    this.size = new Coord2();
    this.backgroundColor = new Vec3(0, 0, 0);
    this.backgroundOpacity = 1;
    this.rotation = 0;
    this.zIndex = 1;
    this.autoResize = "NONE";
    this.visible = true;
    this.pointerEventBehavior = 3;
    this.el.className = "cui-node";
    this.el.style.position = "absolute";
    this._bindPointer();
  }
  get parent() { return this._parent; }
  set parent(node) { super.parent = node; }
  _bindPointer() {
    this.el.addEventListener("pointerdown", (ev) => {
      // 0/2 需要挡住后方（吞掉事件），1 是纯穿透（元素本身 pointer-events:none 根本收不到）
      if (this._swallow) { ev.stopPropagation(); ev.preventDefault(); }
      if (this.pointerEventBehavior === 0) return; // DISABLE_AND_BLOCK_PASS_THROUGH：只挡不响应
      this.events.emit("pointerdown", { target: this });
      if (this._ui) this._ui.input.uiEvents.emit("pointerdown", { target: this });
      if (this._ui) for (const fn of this._ui.input.onPointerDown._subs.slice()) { try { fn({ target: this }); } catch {} }
    });
    this.el.addEventListener("pointerup", (ev) => {
      this.events.emit("pointerup", { target: this });
      if (this._ui) this._ui.input.uiEvents.emit("pointerup", { target: this });
    });
  }
  _cssBase() {
    const p = this._parentBox();
    const key = [this.zIndex, this.visible, this._display, this.pointerEventBehavior, this._interactive ? 1 : 0,
      this.autoResize, this.size.offset.x, this.size.offset.y, this.size.scale.x, this.size.scale.y,
      this.position.offset.x, this.position.offset.y, this.position.scale.x, this.position.scale.y,
      this.anchor.x, this.anchor.y, this.rotation, this.uiScale && this.uiScale.scale,
      this.backgroundColor.x, this.backgroundColor.y, this.backgroundColor.z, this.backgroundOpacity,
      p.w, p.h, !!(this._parent && this._parent._scrollContent)].join("|");
    if (key === this._cssKey) return;
    this._cssKey = key;
    const st = this.el.style;
    st.zIndex = String(this.zIndex | 0);
    st.display = this.visible ? this._display || "block" : "none";
    // 0 禁用且挡住后方，1 禁用但可穿透，2 自身响应且不往后传，3 全开
    const peb = this.pointerEventBehavior;
    const active = this._interactive || peb === 0 || peb === 2;
    st.pointerEvents = peb === 1 || !active ? "none" : "auto";
    this._swallow = peb === 0 || peb === 2;
    const w = (this.size.offset.x || 0) + (this.size.scale.x || 0) * p.w;
    const h = (this.size.offset.y || 0) + (this.size.scale.y || 0) * p.h;
    this._w = w; this._h = h;
    const ar = String(this.autoResize || "NONE").toUpperCase();
    st.width = ar.includes("X") ? "auto" : Math.max(0, w) + "px";
    st.height = ar.includes("Y") ? "auto" : Math.max(0, h) + "px";
    const x = (this.position.offset.x || 0) + (this.position.scale.x || 0) * p.w;
    const y = (this.position.offset.y || 0) + (this.position.scale.y || 0) * p.h;
    // 滚动框内的子节点必须走常规文档流，否则绝对定位撑不出 scrollHeight，滚动就成了摆设
    const inFlow = !!(this._parent && this._parent._scrollContent);
    st.position = inFlow ? "relative" : "absolute";
    if (inFlow) { st.marginLeft = x + "px"; st.marginTop = y + "px"; st.left = st.top = ""; }
    else { st.left = x + "px"; st.top = y + "px"; st.marginLeft = st.marginTop = ""; }
    const sc = this.uiScale && this.uiScale.scale != null ? this.uiScale.scale : 1;
    const rot = Math.max(-179, Math.min(180, +this.rotation || 0));
    st.transformOrigin = "50% 50%";
    st.transform = `translate(${-(this.anchor.x || 0) * 100}%, ${-(this.anchor.y || 0) * 100}%) rotate(${rot}deg) scale(${sc})`;
    if (this._display !== "none-always") st.background = cssOf(this.backgroundColor, this.backgroundOpacity);
  }
  _parentBox() {
    const p = this._parent;
    if (!p) return { w: innerWidth, h: innerHeight };
    const ar = String(p.autoResize || "NONE").toUpperCase();
    if (ar.includes("X") || ar.includes("Y")) {
      const pe = p.el;
      return { w: pe.clientWidth || innerWidth, h: pe.clientHeight || innerHeight };
    }
    return { w: p._w == null ? innerWidth : p._w, h: p._h == null ? innerHeight : p._h };
  }
  _apply() { this._cssBase(); }
  _layout() { this._apply(); for (const c of this._children) c._layout(); }
  _copyInto(dst) {
    super._copyInto(dst);
    dst.anchor.copy(this.anchor); dst.position.copy(this.position); dst.size.copy(this.size);
    dst.backgroundColor.copy(this.backgroundColor); dst.backgroundOpacity = this.backgroundOpacity;
    dst.rotation = this.rotation; dst.zIndex = this.zIndex; dst.autoResize = this.autoResize;
    dst.visible = this.visible; dst.pointerEventBehavior = this.pointerEventBehavior;
    return dst;
  }
}

/* ---------------- 具体控件 ---------------- */
export class UiBox extends UiRenderable {
  constructor(host, ui) { super(host || document.createElement("div")); this._ui = ui; }
  _makeEl() { const d = document.createElement("div"); d.style.position = "absolute"; return d; }
  static create(ctx) { return ctx._instantiate(new UiBox(undefined, ctx)); }
}
export class UiScrollBox extends UiRenderable {
  constructor(host, ui) {
    super(host || document.createElement("div"));
    this._ui = ui;
    this._scrollContent = true; // 标记：我的子节点走常规流（见 UiRenderable._cssBase）
    this.scrollPosition = new Vec2();
    this.el.style.overflow = "auto";
    this.el.addEventListener("scroll", () => { this.scrollPosition.x = this.el.scrollLeft; this.scrollPosition.y = this.el.scrollTop; });
  }
  _makeEl() { const d = document.createElement("div"); d.style.position = "absolute"; d.style.overflow = "auto"; return d; }
  _apply() {
    super._apply();
    this.el.scrollLeft = this.scrollPosition.x;
    this.el.scrollTop = this.scrollPosition.y;
    // 官方：设置后受当前可滚动范围约束 —— 夹完把真实值回写，别让脚本读到越界的假数字
    if (this.el.scrollHeight > 0) {
      this.scrollPosition.x = this.el.scrollLeft;
      this.scrollPosition.y = this.el.scrollTop;
    }
  }
  static create(ctx) { return ctx._instantiate(new UiScrollBox(undefined, ctx)); }
}
export class UiText extends UiRenderable {
  constructor(host, ui) {
    super(host || document.createElement("div"));
    this._ui = ui; this._display = "flex";
    this.textContent = "Text"; this.richText = false;
    this.textFontSize = 14; this.textColor = new Vec3(255, 255, 255);
    this.textXAlignment = "Center"; this.textYAlignment = "Center";
    this.autoWordWrap = false; this.textLineHeight = 1.2;
    this.textStrokeColor = new Vec3(0, 0, 0); this.textStrokeOpacity = 1; this.textStrokeThickness = 0;
    this.textFontFamily = 0; this.textOpacity = 1;
  }
  _makeEl() { const d = document.createElement("div"); d.style.position = "absolute"; return d; }
  _apply() {
    super._apply();
    const key = [this.visible, this.textXAlignment, this.textYAlignment, this.textFontSize,
      this.textFontFamily, this.textLineHeight, this.textColor.x, this.textColor.y, this.textColor.z,
      this.textOpacity, this.autoWordWrap, this.textStrokeColor.x, this.textStrokeColor.y,
      this.textStrokeColor.z, this.textStrokeOpacity, this.textStrokeThickness, this.richText,
      this.textContent].join("|");
    if (key === this._textKey) return;
    this._textKey = key;
    const st = this.el.style;
    st.display = this.visible ? "flex" : "none";
    st.alignItems = ALIGN_Y[this.textYAlignment] || "flex-start";
    st.justifyContent = ALIGN_X[this.textXAlignment] === "center" ? "center" : ALIGN_X[this.textXAlignment] === "right" ? "flex-end" : "flex-start";
    st.font = `${this.textFontSize || 16}px/${this.textLineHeight || 1.4} ${FONTS[this.textFontFamily] || "inherit"}`.trim();
    st.color = cssOf(this.textColor, this.textOpacity);
    st.textAlign = ALIGN_X[this.textXAlignment] || "left";
    st.whiteSpace = this.autoWordWrap ? "normal" : "pre";
    st.wordBreak = this.autoWordWrap ? "break-word" : "normal";
    st.webkitTextStroke = this.textStrokeThickness ? `${this.textStrokeThickness}px ${cssOf(this.textStrokeColor, this.textStrokeOpacity)}` : "";
    if (this.richText) { this.el.textContent = ""; this.el.appendChild(sanitizeRich(this.textContent, 0)); }
    else {
      const text = this.textContent == null ? "" : String(this.textContent);
      if (this.el.textContent !== text) this.el.textContent = text;
    }
  }
  _copyInto(dst) {
    super._copyInto(dst);
    dst.textContent = this.textContent; dst.richText = this.richText; dst.textFontSize = this.textFontSize;
    dst.textColor.copy(this.textColor); dst.textXAlignment = this.textXAlignment; dst.textYAlignment = this.textYAlignment;
    dst.autoWordWrap = this.autoWordWrap; dst.textLineHeight = this.textLineHeight;
    dst.textStrokeColor.copy(this.textStrokeColor); dst.textStrokeOpacity = this.textStrokeOpacity;
    dst.textStrokeThickness = this.textStrokeThickness; dst.textFontFamily = this.textFontFamily;
    dst.textOpacity = this.textOpacity;
    return dst;
  }
  static create(ctx) { return ctx._instantiate(new UiText(undefined, ctx)); }
}
export class UiInput extends UiText {
  constructor(host, ui) {
    super(host || document.createElement("input"), ui);
    this._display = "inline-block";
    this._interactive = true; // 输入框必须能点到才能聚焦
    this.placeholder = "Type something here"; this.placeholderColor = new Vec3(153, 153, 153); this.placeholderOpacity = 1;
    this._input = this.el;
    this._input.style.padding = "0 6px";
    this._input.style.outline = "none";
    this._input.style.border = "none";
    this._input.addEventListener("focus", () => this.events.emit("focus", { target: this }));
    this._input.addEventListener("blur", () => this.events.emit("blur", { target: this }));
    this._input.addEventListener("input", () => { this.textContent = this._input.value; });
  }
  _makeEl() { const d = document.createElement("input"); d.style.position = "absolute"; return d; }
  get isFocus() { return document.activeElement === this.el; }
  focus() { try { this.el.focus(); } catch {} }
  blur() { try { this.el.blur(); } catch {} return this.el.value; }
  _apply() {
    const v = this.textContent;
    super._apply();
    const st = this.el.style;
    st.display = this.visible ? "inline-block" : "none";
    st.fontSize = (this.textFontSize || 16) + "px";
    st.color = cssOf(this.textColor, 1);
    st.background = cssOf(this.backgroundColor, this.backgroundOpacity);
    st.textAlign = ALIGN_X[this.textXAlignment] || "left";
    this.el.placeholder = this.placeholder || "";
    this.el.style.setProperty("--ph", cssOf(this.placeholderColor, this.placeholderOpacity));
    if (this.el.value !== (v == null ? "" : String(v))) this.el.value = v == null ? "" : String(v);
  }
  _copyInto(dst) { super._copyInto(dst); dst.placeholder = this.placeholder; dst.placeholderColor.copy(this.placeholderColor); dst.placeholderOpacity = this.placeholderOpacity; return dst; }
  static create(ctx) { return ctx._instantiate(new UiInput(undefined, ctx)); }
}
export class UiImage extends UiRenderable {
  constructor(host, ui) {
    super(host || document.createElement("img"), ui);
    this._ui = ui; this._display = "block";
    this.image = ""; this.imageOpacity = 1; this.imageDisplayMode = 0;
    this.el.addEventListener("load", () => this.events.emit("load", { target: this }));
  }
  get complete() { return !!this.el.complete; }
  _makeEl() { const d = document.createElement("img"); d.style.position = "absolute"; return d; }
  _apply() {
    super._apply();
    const st = this.el.style;
    st.display = this.visible ? "block" : "none";
    st.opacity = String(Math.max(0, Math.min(1, this.imageOpacity == null ? 1 : this.imageOpacity)));
    st.objectFit = FIT[this.imageDisplayMode] || "fill";
    const src = this.image == null ? "" : String(this.image);
    const url = src && this._ui && this._ui.resolveSrc ? this._ui.resolveSrc(src) : src;
    if (url && this.el.getAttribute("src") !== url) this.el.setAttribute("src", url);
    if (!url) this.el.removeAttribute("src");
  }
  _copyInto(dst) { super._copyInto(dst); dst.image = this.image; dst.imageOpacity = this.imageOpacity; dst.imageDisplayMode = this.imageDisplayMode; return dst; }
  static create(ctx) { return ctx._instantiate(new UiImage(undefined, ctx)); }
}
export class UiScale {
  constructor(node) { this.node = node || null; this._scale = 1; }
  get scale() { return this._scale; }
  set scale(v) {
    const n = +v;
    if (!Number.isFinite(n) || n < 0) { console.warn("UiScale.scale 需要非负数，已忽略：", v); return; }
    this._scale = n;
    if (this.node) this.node._layout();
  }
  static create(node) { const s = new UiScale(node); if (node) { node.uiScale = s; node._layout(); } return s; }
}

/* ---------------- 屏幕与根节点 ---------------- */
export class UiScreen extends UiNode {
  constructor(ui, name, host) {
    super(host || document.createElement("div"));
    this._ui = ui || null;
    this.name = name || ("screen" + (UiScreen._n = (UiScreen._n || 0) + 1));
    this.visible = true;
    this.zIndex = 0;
    this.el.className = "cui-screen";
    const st = this.el.style;
    st.position = "absolute"; st.inset = "0"; st.pointerEvents = "none";
  }
  // clone() 的通用实现按 (host, ui) 取参，与本类 (ui, name) 签名不同，故单独实现；克隆出的屏幕同样登记
  clone() {
    const c = new this.constructor(this._ui, this.name);
    c.visible = this.visible; c.zIndex = this.zIndex;
    if (UiScreen._all) UiScreen._all.push(c);
    for (const ch of this._children) { const cc = ch.clone(); cc.parent = c; }
    return c;
  }
  set parent(node) {
    super.parent = node;
    if (!node && UiScreen._all) { const i = UiScreen._all.indexOf(this); if (i >= 0) UiScreen._all.splice(i, 1); }
  }
  _layout() {
    this._w = DESIGN_W; this._h = DESIGN_H;
    this.el.style.zIndex = String(this.zIndex | 0);
    this.el.style.display = this.visible ? "block" : "none";
    if (!this.visible) return;
    for (const c of this._children) c._layout();
  }
  static create(ctx) { return ctx._instantiateScreen(new UiScreen(ctx)); }
  static getAllScreen() { return UiScreen._all ? UiScreen._all.slice() : []; }
}

// 神岛 uiTree 的坐标是 1920×1080 设计稿像素 + 比例：整个界面放进固定 1920×1080 的舞台里，
// 再按窗口等比缩放居中，和官方客户端的适配方式一致（以前直接按窗口像素算，位置 / 字号全错位）。
const DESIGN_W = 1920, DESIGN_H = 1080;

export function createClientApi({ getCanvas, lockPointer, unlockPointer, render3dChanged, resolveSrc }) {
  const rootEl = document.createElement("div");
  rootEl.id = "clientUiRoot";
  rootEl.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:59;overflow:hidden;font-family:inherit";
  const stageEl = document.createElement("div");
  stageEl.className = "cui-stage";
  stageEl.style.cssText = `position:absolute;left:0;top:0;width:${DESIGN_W}px;height:${DESIGN_H}px;transform-origin:0 0;pointer-events:none;`;
  rootEl.appendChild(stageEl);
  const fitStage = () => {
    const W = rootEl.clientWidth || innerWidth, H = rootEl.clientHeight || innerHeight;
    if (!W || !H) return;
    const s = Math.min(W / DESIGN_W, H / DESIGN_H);
    const ox = (W - DESIGN_W * s) / 2, oy = (H - DESIGN_H * s) / 2;
    stageEl.style.transform = `translate(${ox.toFixed(2)}px, ${oy.toFixed(2)}px) scale(${s.toFixed(5)})`;
  };
  const placeholderStyle = document.createElement("style");
  placeholderStyle.textContent = "#clientUiRoot input::placeholder{color:var(--ph);opacity:1}";
  rootEl.appendChild(placeholderStyle);
  const api = {
    input: {
      uiEvents: new EventEmitter(),
      pointerLockEvents: new EventEmitter(),
      onPointerDown: { _subs: [], sub(fn) { if (typeof fn === "function" && !this._subs.includes(fn)) this._subs.push(fn); } },
      lockPointer: () => lockPointer && lockPointer(),
      unlockPointer: () => unlockPointer && unlockPointer(),
    },
    screen: { get width() { return DESIGN_W; }, get height() { return DESIGN_H; }, events: new EventEmitter() },
    world: { rendering3d: true },
    // 项目内相对资产路径 → 可加载 URL（由运行时注入；没有注入时原样用）
    resolveSrc: (s) => (resolveSrc ? resolveSrc(s) : String(s == null ? "" : s)),
  };
  Object.defineProperty(api.world, "rendering3d", {
    // 官方语义是「暂停渲染、画面停在最后一帧」，所以关掉时不再提交新帧而非隐藏画布
    get() { return this._r3 !== false; },
    set(v) {
      this._r3 = !!v;
      if (render3dChanged) render3dChanged(this._r3);
    },
  });
  const ui = new UiNode(stageEl);
  ui.name = "ui";
  api.ui = ui;
  api._instantiate = (node) => { node._ui = api; return node; };
  api._instantiateScreen = (s) => { s._ui = api; s.parent = ui; return s; };
  UiScreen._all = [];
  const origCreate = UiScreen.create;
  api.UiScreen = class extends UiScreen {
    static create() { const s = api._instantiateScreen(new UiScreen(api)); UiScreen._all.push(s); return s; }
  };
  api.UiBox = class extends UiBox { static create() { return api._instantiate(new UiBox(undefined, api)); } };
  api.UiText = class extends UiText { static create() { return api._instantiate(new UiText(undefined, api)); } };
  api.UiInput = class extends UiInput { static create() { return api._instantiate(new UiInput(undefined, api)); } };
  api.UiImage = class extends UiImage { static create() { return api._instantiate(new UiImage(undefined, api)); } };
  api.UiScrollBox = class extends UiScrollBox { static create() { return api._instantiate(new UiScrollBox(undefined, api)); } };
  api.UiScale = UiScale;
  void origCreate;

  const onResize = () => { fitStage(); api.screen.events.emit("resize", { screenWidth: innerWidth, screenHeight: innerHeight }); };
  addEventListener("resize", onResize);
  const onLockChange = () => {
    const c = getCanvas && getCanvas();
    api.input.pointerLockEvents.emit("pointerlockchange", { isLocked: document.pointerLockElement === c });
  };
  const onLockError = () => api.input.pointerLockEvents.emit("pointerlockerror", undefined);
  document.addEventListener("pointerlockchange", onLockChange);
  document.addEventListener("pointerlockerror", onLockError);

  // 官方是引擎每帧刷布局：属性写入是普通赋值（position.offset.x=…）没法挂钩，这里同样按帧重排
  let raf = 0;
  const step = () => { fitStage(); ui._layout(); raf = requestAnimationFrame(step); };
  api.attach = () => { if (!rootEl.parentNode) document.body.appendChild(rootEl); fitStage(); if (!raf) step(); };
  api.detach = () => { if (raf) cancelAnimationFrame(raf); raf = 0; if (rootEl.parentNode) rootEl.parentNode.removeChild(rootEl); };
  api.teardown = () => {
    removeEventListener("resize", onResize);
    document.removeEventListener("pointerlockchange", onLockChange);
    document.removeEventListener("pointerlockerror", onLockError);
    api.detach();
    for (const s of ui._children.slice()) s.parent = null;
    UiScreen._all = [];
  };
  api.refresh = () => ui._layout();
  api.rootEl = rootEl;
  api.Vec2 = Vec2; api.Vec3 = Vec3; api.Coord2 = Coord2; api.EventEmitter = EventEmitter;
  api.MediaError = MediaError; api.MediaErrorCode = MediaErrorCode;
  // 官方 uiTree 原样恢复：脚本启动时就能 findChildByName，而不是先拿到一棵空树。
  // 解析 uiTree：兼容 { id: node } 对象、数组、{ nodes } 包一层的导出；每缺字段都给官方默认值
  api.loadTree = (tree) => {
    if (!tree || typeof tree !== "object") return;
    let entries;
    if (Array.isArray(tree)) entries = tree.filter(Boolean).map((n, i) => [String(n.id ?? n.name ?? i), n]);
    else if (Array.isArray(tree.nodes)) entries = tree.nodes.filter(Boolean).map((n, i) => [String(n.id ?? n.name ?? i), n]);
    else if (tree.nodes && typeof tree.nodes === "object") entries = Object.entries(tree.nodes);
    else entries = Object.entries(tree);
    for (const c of ui._children.slice()) c.parent = null;
    UiScreen._all = [];
    const nodes = new Map();
    const color = (v) => new Vec3(...(Array.isArray(v) ? [+v[0] || 0, +v[1] || 0, +v[2] || 0] : (v && typeof v === "object" ? [+v.x || 0, +v.y || 0, +v.z || 0] : [0, 0, 0])));
    const num = (v, fb = 0) => (Number.isFinite(+v) ? +v : fb);
    const pair = (v, fb = [0, 0]) => (Array.isArray(v) ? [num(v[0], fb[0]), num(v[1], fb[1])] : fb);
    const alignX = (v) => (typeof v === "number" ? ["Left", "Center", "Right"][v] : ({ left: "Left", center: "Center", right: "Right", Left: "Left", Center: "Center", Right: "Right" }[v])) || "Left";
    const alignY = (v) => (typeof v === "number" ? ["Top", "Center", "Bottom"][v] : ({ top: "Top", center: "Center", bottom: "Bottom", Top: "Top", Center: "Center", Bottom: "Bottom" }[v])) || "Top";
    const AUTO = { 0: "NONE", 1: "X", 2: "Y", 3: "XY", true: "XY", false: "NONE" };
    const FITM = { 0: 0, 1: 1, 2: 2, 3: 3, fill: 0, contain: 1, cover: 2, none: 3, Fill: 0, Contain: 1, Cover: 2, None: 3 };
    for (const [id0, raw] of entries) {
      if (!raw || raw.type === 0) continue;
      const id = String(raw.id ?? id0);
      const val = raw.value || {};
      const inner = val.data || {};
      const isScreen = val.type === "screen" || raw.type === 1;
      const kind = isScreen ? "screen" : (inner.type || val.type || "");
      const d = isScreen ? inner : (inner.data || inner || {});
      let node;
      if (kind === "screen") node = api.UiScreen.create();
      else if (kind === "text") node = api.UiText.create();
      else if (kind === "image") node = api.UiImage.create();
      else if (kind === "input") node = api.UiInput.create();
      else if (kind === "scrollBox") node = api.UiScrollBox.create();
      else node = api.UiBox.create();
      node.name = raw.name || d.name || String(id);
      if (kind === "screen" && d.enable != null) node.visible = !!d.enable;
      if (node.anchor) node.anchor.copy({ x: pair(d.anchor)[0], y: pair(d.anchor)[1] });
      if (node.position) {
        node.position.offset.copy({ x: pair(d.position && d.position.offset)[0], y: pair(d.position && d.position.offset)[1] });
        node.position.scale.copy({ x: pair(d.position && d.position.ratio)[0], y: pair(d.position && d.position.ratio)[1] });
      }
      if (node.size) {
        node.size.offset.copy({ x: pair(d.size && d.size.offset)[0], y: pair(d.size && d.size.offset)[1] });
        node.size.scale.copy({ x: pair(d.size && d.size.ratio)[0], y: pair(d.size && d.size.ratio)[1] });
      }
      if (node.backgroundColor) node.backgroundColor = color(d.backgroundColor);
      if (d.backgroundOpacity != null) node.backgroundOpacity = num(d.backgroundOpacity, 1);
      if (d.rotation != null) node.rotation = num(d.rotation, 0);
      if (d.zIndex != null) node.zIndex = num(d.zIndex, 1);
      if (d.autoResize != null) node.autoResize = AUTO[typeof d.autoResize === "string" ? d.autoResize.toUpperCase() : +d.autoResize] || String(d.autoResize).toUpperCase();
      if (d.visible != null) node.visible = !!d.visible;
      if (d.pointerEventBehavior != null) node.pointerEventBehavior = num(d.pointerEventBehavior, 3);
      if (d.clipsDescendants) node.el.style.overflow = "hidden";
      if ("textContent" in node) node.textContent = d.textContent == null ? "" : String(d.textContent);
      if ("richText" in node) node.richText = !!d.richText;
      if ("textFontSize" in node) node.textFontSize = num(d.textFontSize, 14) || 14;
      if ("textColor" in node) node.textColor = color(d.textColor);
      if ("textXAlignment" in node) node.textXAlignment = alignX(d.textXAlignment);
      if ("textYAlignment" in node) node.textYAlignment = alignY(d.textYAlignment);
      if ("textLineHeight" in node) node.textLineHeight = num(d.textLineHeight, 1.2) || 1.2;
      if ("textOpacity" in node) node.textOpacity = d.textOpacity == null ? 1 : num(d.textOpacity, 1);
      if ("autoWordWrap" in node) node.autoWordWrap = !!d.autoWordWrap;
      if ("placeholder" in node) node.placeholder = String(d.placeholder || "");
      if ("placeholderColor" in node) node.placeholderColor = color(d.placeholderColor);
      if ("placeholderOpacity" in node) node.placeholderOpacity = d.placeholderOpacity == null ? 1 : num(d.placeholderOpacity, 1);
      if ("image" in node) node.image = d.image || "";
      if ("imageOpacity" in node) node.imageOpacity = d.imageOpacity == null ? 1 : num(d.imageOpacity, 1);
      if ("imageDisplayMode" in node) node.imageDisplayMode = FITM[d.imageDisplayMode] ?? 0;
      if (node.scrollPosition) node.scrollPosition.copy({ x: pair(d.scrollPosition)[0], y: pair(d.scrollPosition)[1] });
      nodes.set(id, node);
    }
    for (const [id0, raw] of entries) {
      const id = String(raw.id ?? id0);
      const node = nodes.get(id);
      if (!node) continue;
      const parent = raw.parentId != null ? nodes.get(String(raw.parentId)) : null;
      node.parent = parent || ui;
    }
    fitStage();
    api.refresh();
  };
  return api;
}

// 官方客户端的媒体错误对象与错误码
export const MediaErrorCode = {
  MEDIA_ERR_ABORTED: 1, MEDIA_ERR_DECODE: 3, MEDIA_ERR_NETWORK: 2, MEDIA_ERR_NOT_ALLOWED: 4, MEDIA_ERR_SRC_NOT_SUPPORTED: 5,
};
export class MediaError {
  constructor(code, message) { this.code = code | 0; this.message = message || ""; }
}

/* ---------------- 录音回放 Audio ---------------- */
export function createAudioClass() {
  return class Audio extends EventEmitter {
    constructor(url) {
      super();
      this._el = new window.Audio();
      this._el.preload = "auto";
      this.error = null;
      this.src = url || "";
      this.volume = 1;
      this._el.addEventListener("loadeddata", () => this.emit("loadeddata", { target: this }));
      this._el.addEventListener("ended", () => this.emit("ended", { target: this }));
      this._el.addEventListener("error", () => { this.error = new MediaError(MediaErrorCode.MEDIA_ERR_SRC_NOT_SUPPORTED, "load failed"); this.emit("error", { target: this }); });
    }
    get src() { return this._el.src; }
    set src(v) { if (v) this._el.src = String(v); }
    get volume() { return this._el.volume; }
    set volume(v) { this._el.volume = Math.max(0, Math.min(1, +v || 0)); }
    load() { try { this._el.load(); } catch {} }
    async play() {
      try { await this._el.play(); }
      catch (err) { this.error = new MediaError(MediaErrorCode.MEDIA_ERR_NOT_ALLOWED, String(err && err.message || err)); }
    }
    pause() { try { this._el.pause(); } catch {} }
  };
}
