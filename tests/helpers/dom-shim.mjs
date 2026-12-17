// A very small DOM, enough to run the dashboard page modules in Node without a browser and read what they drew.
// It is not a browser: layout, focus and CSS do not exist. It catches the mistakes that need no browser to see (a missing field, a wrong helper, a thrown error).
export class Node { constructor() { this.parentNode = null; this.childNodes = []; } get firstChild() { return this.childNodes[0] ?? null; } get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === document.documentElement || n === document.body || n.__root === true; } }
export class Text extends Node { constructor(text) { super(); this.data = String(text); } get textContent() { return this.data; } set textContent(v) { this.data = String(v); } }
const SELF = new Set(['input', 'br', 'img']);
export class Element extends Node {
  constructor(tag) { super(); this.tagName = tag.toUpperCase(); this.localName = tag.toLowerCase(); this.attrs = {}; this.listeners = {}; this.dataset = {}; this.style = {}; this.value = ''; this.disabled = false; this.checked = false; }
  get children() { return this.childNodes.filter((c) => c instanceof Element); }
  get classList() { const el = this; return { contains: (c) => (el.attrs.class ?? '').split(/\s+/).includes(c), add: (c) => { el.attrs.class = [...new Set([...(el.attrs.class ?? '').split(/\s+/).filter(Boolean), c])].join(' '); }, remove: (c) => { el.attrs.class = (el.attrs.class ?? '').split(/\s+/).filter((x) => x && x !== c).join(' '); } }; }
  get className() { return this.attrs.class ?? ''; }
  get id() { return this.attrs.id ?? ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'checked') this.checked = true; if (k === 'value') this.value = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  hasAttribute(k) { return k in this.attrs; }
  append(...nodes) { for (const n of nodes) this.appendChild(typeof n === 'string' ? new Text(n) : n); }
  appendChild(n) { if (n.parentNode) n.parentNode.removeChild(n); n.parentNode = this; this.childNodes.push(n); return n; }
  removeChild(n) { const i = this.childNodes.indexOf(n); if (i >= 0) { this.childNodes.splice(i, 1); n.parentNode = null; } return n; }
  remove() { this.parentNode?.removeChild(this); }
  replaceChildren(...nodes) { this.childNodes = []; this.append(...nodes); }
  contains(n) { let x = n; while (x) { if (x === this) return true; x = x.parentNode; } return false; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener() {}
  dispatch(type, extra = {}) { for (const fn of this.listeners[type] ?? []) fn({ type, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...extra }); }
  click() { this.dispatch('click'); }
  focus() {}
  requestSubmit() { this.dispatch('submit'); }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) { this.childNodes = []; if (v !== '') this.appendChild(new Text(v)); }
  get offsetParent() { return this.parentNode; }
  walk(fn) { for (const c of this.childNodes) { if (c instanceof Element) { fn(c); c.walk(fn); } } }
  matches(sel) {
    return sel.split(',').map((x) => x.trim()).some((part) => {
      const m = part.match(/^([a-z0-9]*)((?:\.[\w-]+)*)(?:\[([\w-]+)(?:="([^"]*)")?\])?$/i); if (!m) return false;
      const [, tag, classes, attr, val] = m;
      if (tag && tag.toLowerCase() !== this.localName) return false;
      for (const c of classes.split('.').filter(Boolean)) if (!this.classList.contains(c)) return false;
      if (attr && (!(attr in this.attrs) || (val !== undefined && this.attrs[attr] !== val))) return false;
      return true;
    });
  }
  querySelectorAll(sel) { const out = []; this.walk((e) => { if (e.matches(sel)) out.push(e); }); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}
export function installDom() {
  const html = new Element('html'); const body = new Element('body'); html.appendChild(body);
  const toasts = new Element('div'); toasts.attrs.id = 'toasts'; body.appendChild(toasts);
  const doc = {
    documentElement: html, body, activeElement: null,
    createElement: (t) => new Element(t), createElementNS: (_ns, t) => new Element(t), createTextNode: (t) => new Text(t),
    getElementById: (id) => { let hit = null; html.walk((e) => { if (!hit && e.attrs.id === id) hit = e; }); return hit; },
    addEventListener() {}, removeEventListener() {},
  };
  globalThis.document = doc; globalThis.Node = Node; globalThis.window = globalThis; globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  return { document: doc, text: (el) => el.textContent.replace(/\s+/g, ' ').trim(), toasts, reset() { body.childNodes = [toasts]; toasts.childNodes = []; } };
}
