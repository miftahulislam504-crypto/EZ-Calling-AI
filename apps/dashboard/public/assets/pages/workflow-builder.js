import { h, icon, badge, banner, button, busy, openModal, confirmDialog, toast, mount, skeleton, errorState, tabs } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { navigate } from '../lib/router.js';
import { titleCase, formatDateTime } from '../lib/format.js';
import { envBadge } from '../lib/integration-ui.js';
import { GROUP_TONE, iconFor, keysEditor, minutesLabel, nodeSummary, outcomeBadge, pairsEditor, rolesEditor, ruleEditor, smallSelect, variableTextarea, wfBadge } from '../lib/workflow-ui.js';

const NODE_W = 232;
const ID_PATTERN = /^[a-z][a-z0-9_]{0,30}$/;
const clone = (x) => structuredClone(x);

/** The visual workflow builder: palette, canvas, inspector and the bottom panels for problems, simulation, checks and versions. */
export async function workflowBuilderPage(ctx, el, workflowId) {
  const active = ctx.active();
  const base = `/businesses/${active.businessId}`;
  const canManage = ctx.can('workflows.manage'); const canPublish = ctx.can('workflows.publish');
  mount(el, h('div', { class: 'card card-pad' }, skeleton(5)));

  const S = { catalog: null, connectors: [], languages: [], workflow: null, definition: null, revision: 1, validation: null, readiness: null, versions: [], selected: null, dirty: false, saving: false, conflict: false, undo: [], redo: [], panel: 'problems', sim: null, checks: null, visited: new Set(), zoom: 1, lastSaved: null };
  let saveTimer = null; let drawQueued = false;

  try {
    const [catalog, wf, conn, langs] = await Promise.all([api.get(`${base}/workflow-catalog`), api.get(`${base}/workflows/${workflowId}`), api.get(`${base}/connector-options`).catch(() => ({ items: [] })), api.get(`${base}/languages`).catch(() => ({ items: [] }))]);
    S.catalog = catalog; S.connectors = conn.items ?? []; S.languages = (langs.items ?? []).filter((x) => x.enabled && x.code !== 'bn'); absorb(wf);
  } catch (e) { mount(el, errorState(e, () => workflowBuilderPage(ctx, el, workflowId))); return; }

  function absorb(r) {
    if (r.workflow) S.workflow = r.workflow; if (r.definition) S.definition = r.definition; if (r.validation) S.validation = r.validation; if (r.readiness) S.readiness = r.readiness; if (r.versions) S.versions = r.versions;
    S.revision = S.workflow.draftRevision;
  }
  const spec = (type) => S.catalog.nodes.find((n) => n.type === type);
  const nodeById = (id) => S.definition.nodes.find((n) => n.id === id);
  const readOnly = !canManage || S.workflow.status === 'archived';
  const nodeLabel = (n) => n.label || spec(n.type).label;

  /** Exits of a box. A keypad box has one exit per key. */
  function handlesOf(node) {
    const s = spec(node.type);
    if (node.type === 'dtmf_input') return [...(node.config.keys ?? []).map((k) => ({ id: `key_${k.digit}`, label: `Key ${k.digit}${k.label ? ` ${k.label}` : ''}`, required: true, leadsTo: 'call' })), { id: 'no_valid_input', label: 'No valid key', required: false, leadsTo: 'call' }];
    return s.handles.map((x) => (x.leadsTo === 'same' ? { ...x, leadsTo: S.validation?.scopes?.[node.id] === 'call' ? 'call' : 'outer' } : x));
  }
  const edgeOf = (from, handle) => S.definition.edges.find((e) => e.from === from && e.handle === handle);
  const issuesOf = (id) => (S.validation?.issues ?? []).filter((i) => i.nodeId === id);

  /** Whether a connection is allowed, with the reason when it is not. */
  function canConnect(from, handleId, to) {
    if (from.id === to.id) return 'A box cannot connect to itself';
    if (to.type === 'trigger') return 'Nothing can lead back to the trigger';
    const handle = handlesOf(from).find((x) => x.id === handleId);
    if (!handle) return 'That exit does not exist';
    const target = spec(to.type);
    const wanted = handle.leadsTo === 'call' ? 'call' : 'outer';
    const scope = S.validation?.scopes?.[from.id];
    const need = handle.leadsTo === 'same' ? (scope === 'call' ? 'call' : 'outer') : wanted;
    if (target.scope !== 'both' && target.scope !== need) return need === 'call' ? `${target.label} cannot run inside a call` : `${target.label} can only run inside a call, after the customer answers`;
    return null;
  }

  // ---- editing with undo
  function change(mutator, { silent = false } = {}) {
    if (readOnly) return;
    S.undo.push(clone(S.definition)); if (S.undo.length > 60) S.undo.shift(); S.redo = [];
    mutator(S.definition);
    markDirty(); if (!silent) redraw();
  }
  function markDirty() { S.dirty = true; S.visited = new Set(); S.sim = S.sim ? { ...S.sim, stale: true } : null; setStatus(); clearTimeout(saveTimer); saveTimer = setTimeout(() => save(), 900); }
  function undo() { if (!S.undo.length) return; S.redo.push(clone(S.definition)); S.definition = S.undo.pop(); markDirty(); redraw(); }
  function redo() { if (!S.redo.length) return; S.undo.push(clone(S.definition)); S.definition = S.redo.pop(); markDirty(); redraw(); }

  async function save({ now = false } = {}) {
    clearTimeout(saveTimer);
    if (!S.dirty || S.saving || S.conflict || readOnly) return true;
    S.saving = true; setStatus();
    try {
      const r = await api.put(`${base}/workflows/${workflowId}/draft`, { revision: S.revision, definition: S.definition });
      S.workflow = r.workflow; S.validation = r.validation; S.revision = r.workflow.draftRevision; S.dirty = false; S.lastSaved = new Date();
      try { S.readiness = (await api.post(`${base}/workflows/${workflowId}/validate`)).readiness; } catch { /* readiness refreshes later */ }
      S.saving = false; setStatus(); drawProblems(); drawHeader(); drawCanvasMarks(); refreshIssues(); drawChecksGate();
      return true;
    } catch (e) {
      S.saving = false;
      if (e.status === 409) { S.conflict = true; setStatus(); toast({ title: 'Someone else saved this workflow', body: 'Reload to see their version. Your unsaved changes are kept on screen until you reload.', kind: 'bad', timeout: 9000 }); }
      else toast({ title: 'Could not save', body: e.message, kind: 'bad' });
      setStatus(); void now; return false;
    }
  }

  // ---- layout
  const statusEl = h('span', { class: 'save-state', role: 'status' });
  function setStatus() {
    statusEl.className = `save-state ${S.conflict ? 'bad' : S.saving ? 'busy' : S.dirty ? 'dirty' : 'ok'}`;
    statusEl.textContent = S.conflict ? 'Not saved: out of date' : S.saving ? 'Saving...' : S.dirty ? 'Unsaved changes' : S.lastSaved ? `Saved ${S.lastSaved.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Saved';
  }
  const header = h('div', { class: 'wfb-top' });
  const palette = h('aside', { class: 'wfb-palette', 'aria-label': 'Boxes' });
  const stage = h('div', { class: 'wfb-stage', tabindex: '0', 'aria-label': 'Workflow canvas. To connect boxes with the keyboard, focus an exit dot, press Enter and choose the next box in the panel on the right.' });
  const edgeLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); edgeLayer.setAttribute('class', 'wfb-edges'); edgeLayer.setAttribute('aria-hidden', 'true');
  const svgEl = (name, attrs = {}) => { const n = document.createElementNS('http://www.w3.org/2000/svg', name); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const defs = svgEl('defs');
  for (const [id, cls] of [['wfb-arrow', 'wfb-arrowhead'], ['wfb-arrow-sel', 'wfb-arrowhead sel']]) {
    const marker = svgEl('marker', { id, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' });
    marker.append(svgEl('path', { d: 'M0 0 L10 5 L0 10 z', class: cls })); defs.append(marker);
  }
  edgeLayer.append(defs);
  const nodeLayer = h('div', { class: 'wfb-nodes' });
  const surface = h('div', { class: 'wfb-surface' }, edgeLayer, nodeLayer);
  stage.append(surface);
  const canvasWrap = h('div', { class: 'wfb-canvas' }, stage, h('div', { class: 'wfb-zoom' },
    button({ iconName: 'undo', kind: 'ghost', size: 'sm', onClick: undo }), button({ iconName: 'redo', kind: 'ghost', size: 'sm', onClick: redo }),
    button({ iconName: 'tidy', label: 'Tidy up', kind: 'ghost', size: 'sm', onClick: tidy }), h('span', { class: 'divider-v' }),
    button({ label: '-', kind: 'ghost', size: 'sm', onClick: () => zoom(-0.1) }), h('span', { class: 'zoom-read' }), button({ label: '+', kind: 'ghost', size: 'sm', onClick: () => zoom(0.1) })));
  const inspector = h('aside', { class: 'wfb-inspector', 'aria-label': 'Settings' });
  const panelHost = h('section', { class: 'wfb-panel' });
  const body = h('div', { class: 'wfb-body' }, palette, canvasWrap, inspector);
  mount(el, h('div', { class: 'wfb' }, header, body, panelHost));
  el.querySelector('.zoom-read').textContent = '100%';

  function zoom(delta) { S.zoom = Math.min(1.4, Math.max(0.5, Math.round((S.zoom + delta) * 10) / 10)); surface.style.transform = `scale(${S.zoom})`; el.querySelector('.zoom-read').textContent = `${Math.round(S.zoom * 100)}%`; drawEdges(); }

  function tidy() {
    change((d) => {
      const depth = new Map([[d.nodes.find((n) => n.type === 'trigger')?.id, 0]]); const queue = [...depth.keys()];
      while (queue.length) { const id = queue.shift(); for (const e of d.edges.filter((x) => x.from === id)) { const dp = depth.get(id) + 1; if (!depth.has(e.to) || depth.get(e.to) < dp) { depth.set(e.to, dp); if (dp < 60) queue.push(e.to); } } }
      const cols = new Map(); for (const n of d.nodes) { const k = depth.get(n.id) ?? 0; (cols.get(k) ?? cols.set(k, []).get(k)).push(n); }
      for (const [k, list] of cols) list.forEach((n, i) => { n.position = { x: 40 + k * (NODE_W + 60), y: 40 + i * 150 }; });
    });
  }

  // ---- header
  function drawHeader() {
    const w = S.workflow;
    const errors = (S.validation?.issues ?? []).filter((i) => i.level === 'error').length;
    const warnings = (S.validation?.issues ?? []).length - errors;
    const gate = checksState();
    mount(header,
      h('div', { class: 'wfb-title' },
        h('a', { class: 'btn btn-ghost btn-sm', href: '#/workflows' }, icon('chevron', { size: 14, class: 'flip' }), 'Workflows'),
        h('input', { class: 'wfb-name', value: w.name, 'aria-label': 'Workflow name', readonly: readOnly || undefined, maxlength: 80, onChange: async (e) => { try { const r = await api.put(`${base}/workflows/${workflowId}/draft`, { revision: S.revision, name: e.target.value }); S.workflow = r.workflow; S.revision = r.workflow.draftRevision; toast({ title: 'Renamed' }); } catch (err) { toast({ title: 'Could not rename', body: err.message, kind: 'bad' }); e.target.value = S.workflow.name; } } }),
        envBadge(w.environment), wfBadge(w.status), w.publishedVersion ? badge(`Version ${w.publishedVersion}`, 'accent') : badge('Not published', 'plain'), w.hasUnpublishedChanges && w.publishedVersion ? badge('Unpublished changes', 'warn') : null, statusEl),
      h('div', { class: 'row-wrap' },
        h('button', { class: `btn btn-sm ${errors ? 'btn-danger' : ''}`, type: 'button', onClick: () => openPanel('problems') }, icon(errors ? 'alert' : 'check', { size: 14 }), errors ? `${errors} problem${errors === 1 ? '' : 's'}` : warnings ? `${warnings} note${warnings === 1 ? '' : 's'}` : 'No problems'),
        button({ label: 'Simulate', iconName: 'play', size: 'sm', onClick: () => openPanel('simulate') }),
        button({ label: 'Run checks', size: 'sm', onClick: () => openPanel('checks', true) }),
        canPublish && !readOnly && button({ label: gate.ready ? 'Publish' : 'Publish...', kind: 'primary', size: 'sm', onClick: publish }),
        w.status === 'active' && canPublish && button({ label: 'Pause', size: 'sm', onClick: () => setWorkflowStatus('pause') }),
        w.status !== 'active' && w.status !== 'archived' && w.activeVersionId && canPublish && button({ label: 'Activate', size: 'sm', onClick: () => setWorkflowStatus('activate') }),
        h('button', { class: 'btn btn-sm btn-icon', type: 'button', 'aria-label': 'More actions', id: 'wfb-more' }, icon('menu', { size: 16 }))));
    dropdownMore();
  }
  function dropdownMore() {
    const anchor = header.querySelector('#wfb-more'); if (!anchor) return;
    const items = [
      { text: 'Duplicate', onSelect: async () => { const r = await api.post(`${base}/workflows/${workflowId}/duplicate`, {}).catch((e) => { toast({ title: 'Could not duplicate', body: e.message, kind: 'bad' }); }); if (r) navigate(`/workflows/edit/${r.workflow.id}`); } },
      S.workflow.environment === 'test' && S.workflow.activeVersionId && canPublish && { text: 'Promote to live', onSelect: promote },
      canPublish && S.workflow.status !== 'archived' && { text: 'Archive', onSelect: () => setWorkflowStatus('archive') },
      canPublish && S.workflow.status === 'archived' && { text: 'Restore', onSelect: () => setWorkflowStatus('restore') },
    ].filter(Boolean);
    anchor.addEventListener('click', () => { const menu = h('div', { class: 'dropdown', role: 'menu' }, ...items.map((i) => h('button', { class: 'dd-item', role: 'menuitem', type: 'button', onClick: () => { menu.remove(); i.onSelect(); } }, i.text))); const r = anchor.getBoundingClientRect(); Object.assign(menu.style, { position: 'fixed', top: `${r.bottom + 6}px`, right: `${window.innerWidth - r.right}px`, zIndex: 60 }); document.body.append(menu); const off = (e) => { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('pointerdown', off, true); } }; setTimeout(() => document.addEventListener('pointerdown', off, true), 0); });
  }
  async function reload() { const r = await api.get(`${base}/workflows/${workflowId}`); absorb(r); S.dirty = false; S.conflict = false; S.undo = []; S.redo = []; redraw(); }
  async function setWorkflowStatus(action) {
    if (action === 'archive' && !(await confirmDialog({ title: 'Archive this workflow?', message: 'Runs that are still going are stopped. You can restore the workflow later.', confirmLabel: 'Archive', danger: true }))) return;
    if (action === 'activate' && S.workflow.environment === 'live' && !(await confirmDialog({ title: 'Switch on a live workflow?', message: 'Real customers will be contacted when its trigger fires. Consent, quiet hours and contact limits still apply.', confirmLabel: 'Activate' }))) return;
    await save();
    try { await api.post(`${base}/workflows/${workflowId}/${action}`); toast({ title: { activate: 'Workflow is active', pause: 'Workflow paused', archive: 'Workflow archived', restore: 'Workflow restored' }[action] }); await reload(); } catch (e) { toast({ title: 'Could not change the workflow', body: e.message, kind: 'bad' }); }
  }
  async function promote() {
    try { const r = await api.post(`${base}/workflows/${workflowId}/promote`, {}); toast({ title: 'Copied to live as a draft', body: 'Check and publish it there before it can run.' }); navigate(`/workflows/edit/${r.workflow.id}`); }
    catch (e) {
      if (e.status === 409 && /live workflow with this name/.test(e.message) && await confirmDialog({ title: 'Replace the live draft?', message: 'A live workflow with this name exists. Its draft will be replaced by this test version. Its published versions are not changed.', confirmLabel: 'Replace draft' })) { const r = await api.post(`${base}/workflows/${workflowId}/promote`, { replaceDraft: true }); navigate(`/workflows/edit/${r.workflow.id}`); }
      else if (e.status !== 409 || !/live workflow with this name/.test(e.message)) toast({ title: 'Could not promote', body: e.message, kind: 'bad' });
    }
  }

  // ---- palette
  function drawPalette() {
    const groups = ['Logic', 'Voice', 'Actions', 'Start'];
    mount(palette, h('div', { class: 'wfb-pal-head' }, h('h3', null, 'Boxes'), h('p', { class: 'faint' }, 'Click a box to add it, or drag it onto the canvas.')),
      ...groups.map((g) => h('div', { class: 'pal-group' }, h('div', { class: 'pal-title' }, g),
        ...S.catalog.nodes.filter((n) => n.group === g && n.type !== 'trigger').map((n) => h('button', {
          class: `pal-item tone-${GROUP_TONE[g]}${n.available ? '' : ' off'}`, type: 'button', draggable: n.available && !readOnly ? 'true' : 'false', disabled: !n.available || readOnly || undefined, title: `${n.description}${n.available ? '' : ` ${n.note ?? ''}`}`,
          onClick: () => addNode(n.type), onDragstart: (e) => { e.dataTransfer.setData('text/plain', n.type); e.dataTransfer.effectAllowed = 'copy'; },
        }, h('span', { class: 'pal-ic' }, iconFor(n.type, 15)), h('span', { class: 'pal-label' }, n.label), !n.available && badge('Phase 6', 'plain'))))));
  }
  stage.addEventListener('dragover', (e) => { if (!readOnly) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  stage.addEventListener('drop', (e) => { e.preventDefault(); const type = e.dataTransfer.getData('text/plain'); if (!type || readOnly) return; const r = surface.getBoundingClientRect(); addNode(type, { x: (e.clientX - r.left) / S.zoom - NODE_W / 2, y: (e.clientY - r.top) / S.zoom - 20 }); });

  function freeId(type) { let i = 1; const ids = new Set(S.definition.nodes.map((n) => n.id)); while (ids.has(`${type}_${i}`) || !ID_PATTERN.test(`${type}_${i}`)) i += 1; return `${type}_${i}`; }
  function addNode(type, at) {
    if (readOnly) return;
    const s = spec(type); const sel = S.selected?.kind === 'node' ? nodeById(S.selected.id) : null;
    let pos = at ?? (sel ? { x: sel.position.x + NODE_W + 50, y: sel.position.y } : { x: 40, y: Math.max(0, ...S.definition.nodes.map((n) => n.position.y)) + 150 });
    while (S.definition.nodes.some((n) => Math.abs(n.position.x - pos.x) < 40 && Math.abs(n.position.y - pos.y) < 40)) pos = { x: pos.x, y: pos.y + 130 };
    const id = freeId(type);
    const config = clone(s.defaults);
    if (type === 'retry') config.target = S.definition.nodes.find((n) => n.type === 'place_call')?.id ?? '';
    change((d) => { d.nodes.push({ id, type, label: s.label, config, position: { x: Math.max(0, Math.round(pos.x)), y: Math.max(0, Math.round(pos.y)) } }); });
    select({ kind: 'node', id });
  }

  // ---- canvas
  function select(sel) { S.selected = sel; drawCanvasMarks(); drawInspector(); }
  let measure = new Map();
  function drawNodes() {
    const alive = new Set(S.definition.nodes.map((n) => n.id));
    for (const child of [...nodeLayer.children]) if (!alive.has(child.dataset.id)) child.remove();
    for (const node of S.definition.nodes) {
      let box = nodeLayer.querySelector(`[data-id="${node.id}"]`);
      const fresh = nodeEl(node);
      if (box) box.replaceWith(fresh); else nodeLayer.append(fresh);
    }
    const maxX = Math.max(...S.definition.nodes.map((n) => n.position.x)) + NODE_W + 260; const maxY = Math.max(...S.definition.nodes.map((n) => n.position.y)) + 520;
    surface.style.width = `${Math.max(maxX, 1200)}px`; surface.style.height = `${Math.max(maxY, 700)}px`;
  }
  function nodeEl(node) {
    const s = spec(node.type); const tone = GROUP_TONE[s.group]; const handles = handlesOf(node); const issues = issuesOf(node.id);
    const summary = nodeSummary(node, S.catalog).filter(Boolean);
    const box = h('div', { class: `wfb-node tone-${tone}`, 'data-id': node.id, 'data-type': node.type, tabindex: '0', role: 'group', 'aria-label': `${nodeLabel(node)}, ${s.label}`,
      onKeydown: (e) => { if ((e.key === 'Delete' || e.key === 'Backspace') && node.type !== 'trigger' && e.target === box) { e.preventDefault(); removeNode(node.id); } if (e.key === 'Enter' && e.target === box) select({ kind: 'node', id: node.id }); } },
      node.type !== 'trigger' && h('span', { class: 'wfb-in', 'data-in': node.id, title: 'Drop a connection here' }),
      h('div', { class: 'wfb-node-head', onPointerdown: (e) => startDrag(e, node) }, h('span', { class: 'ni' }, iconFor(node.type, 15)), h('span', { class: 'nt' }, nodeLabel(node)), s.scope === 'call' && h('span', { class: 'scope-tag', title: 'Runs inside a live call' }, 'In call'), issues.some((i) => i.level === 'error') && h('span', { class: 'issue-dot', title: issues[0].message }, '!')),
      h('div', { class: 'wfb-node-body', onClick: () => select({ kind: 'node', id: node.id }) }, ...summary.slice(0, 3).map((t, i) => h('div', { class: i === 0 ? 'ns1' : 'ns2' }, t))),
      handles.length > 0 && h('div', { class: 'wfb-ports' }, ...handles.map((hd) => { const connected = Boolean(edgeOf(node.id, hd.id)); return h('div', { class: `wfb-port-row${connected ? ' connected' : ''}${hd.required && !connected ? ' missing' : ''}` }, h('span', { class: 'pl' }, hd.label), h('span', { class: 'wfb-out', 'data-out': `${node.id}|${hd.id}`, role: 'button', tabindex: '0', 'aria-label': `Connect exit ${hd.label}. Press Enter to choose where it leads.`, onPointerdown: (e) => startConnect(e, node, hd), onKeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select({ kind: 'node', id: node.id }); focusExit(hd.id); } } })); })));
    box.addEventListener('pointerdown', (e) => { if (!e.target.closest('.wfb-out')) select({ kind: 'node', id: node.id }); }, { capture: false });
    box.style.left = `${node.position.x}px`; box.style.top = `${node.position.y}px`; box.style.width = `${NODE_W}px`; // the style object is allowed by the strict content security policy, a style attribute is not
    return box;
  }
  function drawEdges() {
    for (const p of [...edgeLayer.querySelectorAll('.wfb-edge, .wfb-edge-hit, .wfb-temp')]) p.remove();
    const sr = surface.getBoundingClientRect();
    const at = (el, side) => { const r = el.getBoundingClientRect(); return { x: ((side === 'right' ? r.right : r.left) - sr.left) / S.zoom, y: (r.top + r.height / 2 - sr.top) / S.zoom }; };
    for (const e of S.definition.edges) {
      const out = nodeLayer.querySelector(`[data-out="${e.from}|${e.handle}"]`); const inn = nodeLayer.querySelector(`[data-in="${e.to}"]`);
      if (!out || !inn) continue;
      const a = at(out, 'right'); const b = at(inn, 'left'); const dx = Math.max(50, Math.abs(b.x - a.x) / 2);
      const d = `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
      const sel = S.selected?.kind === 'edge' && S.selected.from === e.from && S.selected.handle === e.handle;
      const dim = S.visited.size && !(S.visited.has(e.from) && S.visited.has(e.to));
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', d); path.setAttribute('class', `wfb-edge${sel ? ' sel' : ''}${S.visited.size && !dim ? ' walked' : ''}${dim ? ' dim' : ''}`); path.setAttribute('marker-end', `url(#wfb-arrow${sel ? '-sel' : ''})`);
      const hit = document.createElementNS('http://www.w3.org/2000/svg', 'path'); hit.setAttribute('d', d); hit.setAttribute('class', 'wfb-edge-hit'); hit.addEventListener('click', (ev) => { ev.stopPropagation(); select({ kind: 'edge', from: e.from, handle: e.handle }); });
      edgeLayer.append(path, hit);
    }
  }
  function drawCanvasMarks() {
    for (const box of nodeLayer.children) {
      const id = box.dataset.id;
      box.classList.toggle('is-selected', S.selected?.kind === 'node' && S.selected.id === id);
      box.classList.toggle('is-visited', S.visited.has(id));
      box.classList.toggle('is-dim', S.visited.size > 0 && !S.visited.has(id));
      const bad = issuesOf(id).some((i) => i.level === 'error'); box.classList.toggle('has-issue', bad);
    }
    drawEdges();
  }
  stage.addEventListener('pointerdown', (e) => { if (e.target === stage || e.target === surface || e.target === nodeLayer || e.target === edgeLayer) select(null); });
  function redraw() { drawHeader(); drawNodes(); drawCanvasMarks(); drawInspector(); drawProblems(); drawChecksGate(); setStatus(); }
  const queueEdges = () => { if (drawQueued) return; drawQueued = true; requestAnimationFrame(() => { drawQueued = false; drawEdges(); }); };

  function startDrag(e, node) {
    if (readOnly || e.button !== 0) return;
    const box = nodeLayer.querySelector(`[data-id="${node.id}"]`); const sx = e.clientX; const sy = e.clientY; const ox = node.position.x; const oy = node.position.y; let moved = false;
    box.setPointerCapture?.(e.pointerId);
    const move = (ev) => { const dx = (ev.clientX - sx) / S.zoom; const dy = (ev.clientY - sy) / S.zoom; if (!moved && Math.hypot(dx, dy) < 4) return; if (!moved) { moved = true; S.undo.push(clone(S.definition)); S.redo = []; } node.position = { x: Math.max(0, Math.round(ox + dx)), y: Math.max(0, Math.round(oy + dy)) }; box.style.left = `${node.position.x}px`; box.style.top = `${node.position.y}px`; queueEdges(); };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); if (moved) { markDirty(); drawNodes(); drawCanvasMarks(); } };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }
  function startConnect(e, node, handle) {
    if (readOnly || e.button !== 0) return; e.preventDefault(); e.stopPropagation();
    const sr = surface.getBoundingClientRect(); const out = e.currentTarget.getBoundingClientRect();
    const a = { x: (out.right - sr.left) / S.zoom, y: (out.top + out.height / 2 - sr.top) / S.zoom };
    const temp = document.createElementNS('http://www.w3.org/2000/svg', 'path'); temp.setAttribute('class', 'wfb-temp'); edgeLayer.append(temp); stage.classList.add('connecting');
    const move = (ev) => { const bx = (ev.clientX - sr.left) / S.zoom; const by = (ev.clientY - sr.top) / S.zoom; const dx = Math.max(40, Math.abs(bx - a.x) / 2); temp.setAttribute('d', `M${a.x},${a.y} C${a.x + dx},${a.y} ${bx - dx},${by} ${bx},${by}`); for (const n of nodeLayer.children) { const t = nodeById(n.dataset.id); n.classList.toggle('drop-ok', n.contains(document.elementFromPoint(ev.clientX, ev.clientY)) && !canConnect(node, handle.id, t)); } };
    const up = (ev) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); temp.remove(); stage.classList.remove('connecting'); for (const n of nodeLayer.children) n.classList.remove('drop-ok');
      const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('.wfb-node'); if (!target) return;
      connect(node.id, handle.id, target.dataset.id);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }
  function connect(fromId, handleId, toId) {
    const from = nodeById(fromId); const to = nodeById(toId);
    if (!toId) { change((d) => { d.edges = d.edges.filter((x) => !(x.from === fromId && x.handle === handleId)); }); return; }
    const problem = canConnect(from, handleId, to);
    if (problem) { toast({ title: 'That connection is not possible', body: problem, kind: 'bad' }); return; }
    change((d) => { d.edges = d.edges.filter((x) => !(x.from === fromId && x.handle === handleId)); d.edges.push({ from: fromId, handle: handleId, to: toId }); });
  }
  function removeNode(id) {
    const n = nodeById(id); if (!n || n.type === 'trigger') return;
    change((d) => { d.nodes = d.nodes.filter((x) => x.id !== id); d.edges = d.edges.filter((x) => x.from !== id && x.to !== id); for (const x of d.nodes) if (x.type === 'retry' && x.config.target === id) x.config.target = ''; });
    S.selected = null; drawInspector();
  }
  function duplicateNode(id) {
    const n = nodeById(id); if (!n || n.type === 'trigger') return; const nid = freeId(n.type);
    change((d) => { d.nodes.push({ ...clone(n), id: nid, label: `${nodeLabel(n)} copy`, position: { x: n.position.x + 30, y: n.position.y + 30 } }); });
    select({ kind: 'node', id: nid });
  }
  document.addEventListener('keydown', onKey);
  function onKey(e) {
    if (!el.isConnected) { document.removeEventListener('keydown', onKey); return; }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');
    if ((e.ctrlKey || e.metaKey) && !typing && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if ((e.ctrlKey || e.metaKey) && !typing && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && !typing && S.selected?.kind === 'edge') { e.preventDefault(); connect(S.selected.from, S.selected.handle, null); S.selected = null; drawInspector(); }
  }
  window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });

  // ---- inspector
  const issueBlock = (id) => { const list = issuesOf(id); const box = h('div', { class: 'stack-sm insp-issues', 'data-for': id }, ...list.map((i) => banner(i.level === 'error' ? 'bad' : 'warn', i.message))); box.hidden = list.length === 0; return box; };
  /** After a save the server has checked the draft again: bring the red marks on the boxes and the notes in the panel up to date without redrawing the canvas or moving focus. */
  function refreshIssues() {
    for (const box of nodeLayer.children) {
      const list = issuesOf(box.dataset.id); const head = box.querySelector('.wfb-node-head'); const dot = head?.querySelector('.issue-dot');
      if (!list.some((i) => i.level === 'error')) { dot?.remove(); continue; }
      if (dot) dot.title = list[0].message; else head.append(h('span', { class: 'issue-dot', title: list[0].message }, '!'));
    }
    const shown = inspector.querySelector('.insp-issues');
    if (shown) { const fresh = issueBlock(shown.dataset.for); shown.replaceChildren(...fresh.childNodes); shown.hidden = fresh.hidden; }
  }
  /** Keyboard path for connecting boxes: Enter on an exit dot opens the box and puts focus on that exit's target list. */
  function focusExit(handleId) { inspector.querySelector(`select[data-exit="${handleId}"]`)?.focus(); }
  function labeled(label, control, hint) { return h('div', { class: 'field' }, h('label', null, label), control, hint && h('div', { class: 'hint' }, hint)); }
  const setConfig = (node, key, value, { redrawAll = false } = {}) => { change((d) => { const n = d.nodes.find((x) => x.id === node.id); n.config[key] = value; if (value === '' || value === undefined) delete n.config[key]; }, { silent: !redrawAll }); if (!redrawAll) { drawNodes(); drawCanvasMarks(); } };

  /** Wording of a speaking box in the other languages of the workspace. A language left empty is spoken in Bangla. */
  const SPEAKING = { voice_prompt: 'text', dtmf_input: 'prompt', end_call: 'goodbye', agent_transfer: 'announce' };
  function setTranslation(node, code, value) {
    change((d) => { const n = d.nodes.find((x) => x.id === node.id); const t = { ...(n.config.translations ?? {}) }; if (value.trim()) t[code] = value; else delete t[code]; if (Object.keys(t).length) n.config.translations = t; else delete n.config.translations; }, { silent: true });
    drawNodes(); drawCanvasMarks();
  }
  function translationsSection(node) {
    if (!SPEAKING[node.type] || S.languages.length === 0) return null;
    return h('div', { class: 'insp-sec' }, h('h4', null, 'Other languages'), h('p', { class: 'faint' }, 'Wording for customers who speak another language. Where a language has no wording, the Bangla wording above is spoken. The opening wording must name the business too.'),
      ...S.languages.map((l) => labeled(`${l.label} wording`, variableTextarea({ value: node.config.translations?.[l.code] ?? '', variables: S.catalog.variables, rows: 3, maxlength: 600, bangla: l.script === 'bengali', onChange: (v) => { if (!readOnly) setTranslation(node, l.code, v); } }))));
  }

  function fieldControl(node, f) {
    const c = node.config; const set = (v, o) => setConfig(node, f.key, v, o);
    const text = (type = 'text') => h('input', { class: 'input', type, value: c[f.key] ?? '', maxlength: f.max, placeholder: f.placeholder, readonly: readOnly || undefined, onChange: (e) => set(type === 'number' ? Number(e.target.value) : e.target.value) });
    switch (f.kind) {
      case 'text': return text();
      case 'number': return h('input', { class: 'input', type: 'number', value: c[f.key] ?? '', min: f.min, max: f.max, onChange: (e) => set(e.target.value === '' ? undefined : Number(e.target.value)) });
      case 'textarea': return variableTextarea({ value: c[f.key] ?? '', variables: S.catalog.variables, rows: f.key === 'description' || f.key === 'body' ? 3 : 4, maxlength: f.max, bangla: /Bangla/.test(f.label), onChange: (v) => set(v) });
      case 'select': return smallSelect((f.options ?? []).map((o) => (typeof o === 'string' ? [o, titleCase(o)] : [o.value, o.label])), c[f.key] ?? '', (v) => set(v, { redrawAll: node.type === 'wait' || node.type === 'send_message' }), f.label);
      case 'bool': { const box = h('input', { type: 'checkbox', checked: c[f.key] || undefined, onChange: () => set(box.checked) }); return h('label', { class: 'check-row' }, box, h('span', null, f.label)); }
      case 'keys': return keysEditor({ keys: c.keys, onChange: (keys) => { setConfig(node, 'keys', keys, { redrawAll: true }); } });
      case 'condition': return ruleEditor({ rule: c.rule, catalog: S.catalog, onChange: (r) => setConfig(node, 'rule', r) });
      case 'pairs': return pairsEditor({ pairs: c.fields, onChange: (v) => setConfig(node, 'fields', v) });
      case 'roles': return rolesEditor({ roles: c.roles, all: S.catalog.roles, onChange: (v) => setConfig(node, 'roles', v) });
      case 'node': return smallSelect([['', 'Choose a call box'], ...S.definition.nodes.filter((n) => n.type === 'place_call').map((n) => [n.id, nodeLabel(n)])], c[f.key] ?? '', (v) => set(v), f.label);
      case 'template': return smallSelect([['', 'Choose an approved template'], ...S.catalog.messageTemplates.filter((t) => t.channel === c.channel).map((t) => [t.id, t.name])], c[f.key] ?? '', (v) => set(v), f.label);
      case 'provider': return smallSelect([['', 'Environment default'], ...S.catalog.providerAccounts.filter((p) => p.environment === S.workflow.environment).map((p) => [p.id, p.name])], c[f.key] ?? '', (v) => set(v), f.label);
      default: return text();
    }
  }
  const visible = (node, f) => {
    if (node.type !== 'wait') return true; const m = node.config.mode;
    return f.key === 'mode' || (f.key === 'minutes' && m === 'delay') || (f.key === 'time' && m === 'until_time') || ((f.key === 'field' || f.key === 'offsetMinutes') && m === 'until_field');
  };

  function triggerForm(node) {
    const c = node.config; const kind = c.trigger; const set = (patch, redrawAll = true) => change((d) => { Object.assign(d.nodes.find((x) => x.id === node.id).config, patch); }, { silent: !redrawAll });
    const statuses = S.catalog.conditionFields.find((f) => f.id === 'order.status').options;
    const base = [labeled('How does it start?', smallSelect(S.catalog.triggers.map((t) => [t.id, `${t.label}${t.available ? '' : ' (not available yet)'}`]), kind, (v) => { const defaults = { inbound_webhook: { trigger: 'inbound_webhook', eventName: '' }, api_event: { trigger: 'api_event', eventType: 'order.created' }, order_status: { trigger: 'order_status', to: 'CONFIRMED' }, schedule: { trigger: 'schedule', mode: 'daily', time: '10:00', audience: { kind: 'orders', statuses: ['PENDING'] } }, payment_due: { trigger: 'payment_due', offsetMinutes: -1440 }, manual: { trigger: 'manual' }, inbound_webhook: { trigger: 'inbound_webhook' } }; change((d) => { d.nodes.find((x) => x.id === node.id).config = defaults[v]; }); }, 'Trigger'), S.catalog.triggers.find((t) => t.id === kind)?.description)];
    if (kind === 'api_event') base.push(labeled('Event', smallSelect(S.catalog.eventTypes.map((e) => [e, e]), c.eventType, (v) => set({ eventType: v }, false), 'Event'), 'Your website or system sends this through the events API.'));
    if (kind === 'inbound_webhook') {
      const picked = S.connectors.find((x) => x.id === c.connectorId);
      const names = [...new Set((picked ? picked.eventNames : S.connectors.flatMap((x) => x.eventNames)))];
      base.push(
        labeled('Connector (optional)', smallSelect([['', S.connectors.length ? 'Any connector' : 'No connectors yet'], ...S.connectors.map((x) => [x.id, `${x.name} (${x.environment})`])], c.connectorId ?? '', (v) => set(v ? { connectorId: v } : { connectorId: undefined }), 'Connector'), 'Create connectors under Integrations, Connectors.'),
        labeled('Event name', h('input', { class: 'input', type: 'text', value: c.eventName ?? '', placeholder: 'for example orders/create', list: 'wf-connector-events', onChange: (e) => set({ eventName: e.target.value.trim() }, false) }), 'The name the connector rule gives the request (its "event name"). Pick one from the list or type it.'),
        h('datalist', { id: 'wf-connector-events' }, ...names.map((n) => h('option', { value: n }))),
      );
    }
    if (kind === 'payment_due') base.push(labeled('When, relative to the due date (minutes)', h('input', { class: 'input', type: 'number', value: c.offsetMinutes ?? -1440, onChange: (e) => set({ offsetMinutes: Number(e.target.value) }, false) }), `Negative is before the due date. Now: ${minutesLabel(Math.abs(c.offsetMinutes ?? 0))} ${(c.offsetMinutes ?? 0) <= 0 ? 'before' : 'after'}. The payment.due event needs a due_at date and an amount.`));
    if (kind === 'order_status') base.push(labeled('Order moves from (optional)', smallSelect([['', 'Any state'], ...statuses.map((s) => [s, titleCase(s)])], c.from ?? '', (v) => set(v ? { from: v } : { from: undefined }, false), 'From')), labeled('Order moves to', smallSelect(statuses.map((s) => [s, titleCase(s)]), c.to ?? statuses[0], (v) => set({ to: v }, false), 'To')));
    if (kind === 'schedule') {
      base.push(labeled('Repeat', smallSelect([['once', 'Once'], ['daily', 'Every day'], ['weekly', 'Every week']], c.mode ?? 'daily', (v) => set({ mode: v }), 'Repeat')));
      if (c.mode === 'once') base.push(labeled('Date and time (business time zone)', h('input', { class: 'input', type: 'datetime-local', value: c.at ?? '', onChange: (e) => set({ at: e.target.value }, false) })));
      else base.push(labeled('Time of day (business time zone)', h('input', { class: 'input', type: 'time', value: c.time ?? '10:00', onChange: (e) => set({ time: e.target.value }, false) })));
      if (c.mode === 'weekly') base.push(labeled('Days', h('div', { class: 'row-wrap' }, ...['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => { const box = h('input', { type: 'checkbox', checked: (c.days ?? []).includes(i) || undefined, onChange: () => set({ days: box.checked ? [...(c.days ?? []), i].sort() : (c.days ?? []).filter((x) => x !== i) }, false) }); return h('label', { class: 'check-chip' }, box, h('span', null, d)); }))));
      const a = c.audience ?? { kind: 'orders', statuses: ['PENDING'] };
      base.push(labeled('Who it runs for', smallSelect([['orders', 'Orders in chosen states'], ['segment', 'Customers in a segment']], a.kind, (v) => set({ audience: v === 'segment' ? { kind: 'segment', segmentId: S.catalog.segments[0]?.id ?? '' } : { kind: 'orders', statuses: ['PENDING'] } }), 'Audience')));
      if (a.kind === 'segment') base.push(labeled('Segment', smallSelect([['', S.catalog.segments.length ? 'Choose a segment' : 'No segments yet'], ...S.catalog.segments.map((s) => [s.id, s.name])], a.segmentId ?? '', (v) => set({ audience: { kind: 'segment', segmentId: v } }, false), 'Segment'), 'Create segments under Workflows, Segments.'));
      else base.push(labeled('Order states', h('div', { class: 'row-wrap' }, ...statuses.map((s) => { const box = h('input', { type: 'checkbox', checked: (a.statuses ?? []).includes(s) || undefined, onChange: () => set({ audience: { ...a, statuses: box.checked ? [...(a.statuses ?? []), s] : (a.statuses ?? []).filter((x) => x !== s) } }, false) }); return h('label', { class: 'check-chip' }, box, h('span', null, titleCase(s))); }))));
    }
    if (kind === 'manual') base.push(h('p', { class: 'muted' }, 'Start runs from the Runs tab with "Run for an order or contact".'));
    return base;
  }

  function drawInspector() {
    const sel = S.selected;
    if (sel?.kind === 'edge') {
      const e = S.definition.edges.find((x) => x.from === sel.from && x.handle === sel.handle);
      if (!e) { S.selected = null; return drawInspector(); }
      mount(inspector, h('div', { class: 'insp-head' }, h('h3', null, 'Connection'), h('p', { class: 'faint' }, `${nodeLabel(nodeById(e.from))} exit "${handlesOf(nodeById(e.from)).find((x) => x.id === e.handle)?.label ?? e.handle}" leads to ${nodeLabel(nodeById(e.to))}.`)), !readOnly && button({ label: 'Delete connection', iconName: 'trash', kind: 'danger', onClick: () => { connect(e.from, e.handle, null); S.selected = null; drawInspector(); } }));
      return;
    }
    if (sel?.kind === 'node') {
      const node = nodeById(sel.id); if (!node) { S.selected = null; return drawInspector(); }
      const s = spec(node.type); const issues = issuesOf(node.id);
      const fieldsEls = node.type === 'trigger' ? triggerForm(node) : s.fields.filter((f) => visible(node, f)).map((f) => (f.kind === 'bool' ? fieldControl(node, f) : labeled(f.label, fieldControl(node, f), f.hint)));
      const exits = handlesOf(node).map((hd) => {
        const current = edgeOf(node.id, hd.id)?.to ?? '';
        const options = [['', hd.required ? 'Connect to...' : `Not connected (ends: ${titleCase(hd.implicit ?? 'completed')})`], ...S.definition.nodes.filter((n) => n.id !== node.id && !canConnect(node, hd.id, n)).map((n) => [n.id, nodeLabel(n)])];
        const exitSelect = smallSelect(options, current, (v) => { connect(node.id, hd.id, v || null); focusExit(hd.id); }, hd.label); exitSelect.dataset.exit = hd.id; // the panel is redrawn after a change, so focus goes back to the same list
        return labeled(`${hd.label}${hd.required ? '' : ' (optional)'}`, exitSelect);
      });
      mount(inspector,
        h('div', { class: 'insp-head' }, h('span', { class: `insp-ic tone-${GROUP_TONE[s.group]}` }, iconFor(node.type, 18)), h('div', null, h('h3', null, s.label), h('p', { class: 'faint' }, s.description))),
        issueBlock(node.id),
        node.type !== 'trigger' && labeled('Name on the canvas', h('input', { class: 'input', value: node.label ?? '', maxlength: 60, onChange: (e) => change((d) => { d.nodes.find((x) => x.id === node.id).label = e.target.value || s.label; }) })),
        ...fieldsEls,
        translationsSection(node),
        exits.length > 0 && h('div', { class: 'insp-sec' }, h('h4', null, 'Exits'), h('p', { class: 'faint' }, 'Where the workflow goes next. You can also drag from the dot beside an exit.'), ...exits),
        node.type !== 'trigger' && !readOnly && h('div', { class: 'row-wrap insp-actions' }, button({ label: 'Duplicate', iconName: 'copy', onClick: () => duplicateNode(node.id) }), button({ label: 'Delete', iconName: 'trash', kind: 'danger', onClick: () => removeNode(node.id) })));
      return;
    }
    const w = S.workflow;
    mount(inspector, h('div', { class: 'insp-head' }, h('h3', null, 'Workflow settings'), h('p', { class: 'faint' }, 'Select a box to edit it. Nothing here changes runs that are already going.')),
      labeled('Description', h('textarea', { class: 'textarea', rows: 3, maxlength: 400, readonly: readOnly || undefined, onChange: async (e) => { try { const r = await api.put(`${base}/workflows/${workflowId}/draft`, { revision: S.revision, description: e.target.value }); S.workflow = r.workflow; S.revision = r.workflow.draftRevision; } catch (err) { toast({ title: 'Could not save', body: err.message, kind: 'bad' }); } } }, w.description ?? '')),
      labeled('Kind of contact', smallSelect([['transactional', 'Service (transactional)'], ['promotional', 'Promotional']], w.purpose, async (v) => { if (readOnly) return; try { const r = await api.put(`${base}/workflows/${workflowId}/draft`, { revision: S.revision, purpose: v }); S.workflow = r.workflow; S.revision = r.workflow.draftRevision; S.validation = r.validation; drawHeader(); toast({ title: 'Updated' }); } catch (err) { toast({ title: 'Could not save', body: err.message, kind: 'bad' }); } }, 'Kind'), w.purpose === 'promotional' ? 'Promotional contact needs the customer to have agreed to promotional calls, and an opt-out blocks it.' : 'Service calls about an order, a payment or an appointment. An ordinary opt-out does not stop essential service calls.'),
      labeled('Step limit', h('input', { class: 'input', type: 'number', min: 5, max: S.catalog.limits.maxSteps, value: S.definition.settings?.maxSteps ?? S.catalog.limits.maxSteps, readonly: readOnly || undefined, onChange: (e) => change((d) => { d.settings = { ...(d.settings ?? {}), maxSteps: Number(e.target.value) }; }) }), `A run that takes more than this many steps is stopped. At most ${S.catalog.limits.maxSteps}.`),
      labeled('Call priority', Object.assign(smallSelect([['normal', 'Normal'], ['high', 'High'], ['low', 'Low']], S.definition.settings?.callPriority ?? 'normal', (v) => change((d) => { d.settings = { ...(d.settings ?? {}), callPriority: v }; }), 'Call priority'), { disabled: readOnly }), 'When several calls are due at the same moment and there is room for only some, higher priority calls go first.'),
      h('div', { class: 'faint' }, `${S.definition.nodes.length} of ${S.catalog.limits.maxNodes} boxes used. Last changed ${formatDateTime(w.updatedAt, active.timezone)}.`));
  }

  // ---- bottom panels
  const panelTabs = [{ id: 'problems', label: 'Problems' }, { id: 'simulate', label: 'Simulate' }, { id: 'checks', label: 'Checks' }, { id: 'versions', label: 'Versions' }];
  const panelBody = h('div', { class: 'wfb-panel-body' });
  let panelTabsEl = null;
  function openPanel(id, run = false) { S.panel = id; panelHost.classList.add('open'); drawPanelTabs(); drawPanel(); if (run && id === 'checks') runChecks(); }
  function drawPanelTabs() { panelTabsEl = tabs(panelTabs, S.panel, (id) => { S.panel = id; drawPanel(); }); mount(panelHost, h('div', { class: 'wfb-panel-bar' }, panelTabsEl, h('div', { class: 'spacer' }), button({ iconName: 'chevron', kind: 'ghost', size: 'sm', onClick: () => { panelHost.classList.toggle('open'); } })), panelBody); }
  function drawPanel() { ({ problems: drawProblems, simulate: drawSimulate, checks: drawChecks, versions: drawVersions })[S.panel](); }

  function drawProblems() {
    if (S.panel !== 'problems') return;
    const issues = S.validation?.issues ?? [];
    const checks = S.readiness?.checks ?? [];
    mount(panelBody, h('div', { class: 'grid grid-2' },
      h('div', { class: 'stack-sm' }, h('h4', null, 'Problems in the workflow'), issues.length === 0 ? h('div', { class: 'row' }, icon('check', { size: 16 }), 'Nothing to fix. The structure is valid.') : h('ul', { class: 'issue-list' }, ...issues.map((i) => h('li', { class: `issue ${i.level}` }, h('button', { class: 'issue-btn', type: 'button', onClick: () => { if (i.nodeId && nodeById(i.nodeId)) { select({ kind: 'node', id: i.nodeId }); scrollTo(i.nodeId); } } }, icon(i.level === 'error' ? 'alert' : 'info', { size: 15 }), h('span', null, i.message)))))),
      h('div', { class: 'stack-sm' }, h('h4', null, 'Before it can run'), checks.length === 0 ? h('p', { class: 'faint' }, 'No extra requirements.') : h('ul', { class: 'check-list' }, ...checks.map((k) => h('li', { class: `check-item ${k.ok ? 'done' : ''}` }, h('span', { class: 'tick' }, icon(k.ok && !k.advice ? 'check' : 'info', { size: 14 })), h('div', null, h('div', { class: 'd' }, k.text))))))));
  }
  function scrollTo(id) { const box = nodeLayer.querySelector(`[data-id="${id}"]`); box?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' }); }

  // simulate
  const scenario = { 'order.status': 'PENDING', 'order.total': 1200, 'customer.language': 'bn', 'customer.consent_transactional': true, 'contact.in_window': true, 'agents.available_count': 2, calls: [{ result: 'answered', keys: '1', transfer: 'connected' }] };
  function drawSimulate() {
    if (S.panel !== 'simulate') return;
    const statuses = S.catalog.conditionFields.find((f) => f.id === 'order.status').options;
    const row = (label, control) => h('div', { class: 'field field-inline' }, h('label', null, label), control);
    const callRows = scenario.calls.map((c, i) => h('div', { class: 'sim-call' }, h('b', null, `Call ${i + 1}`), smallSelect(['answered', 'no_answer', 'busy', 'failed', 'blocked'].map((r) => [r, titleCase(r)]), c.result, (v) => { c.result = v; }, 'Result'), h('input', { class: 'input input-sm', value: c.keys, placeholder: 'Keys pressed, e.g. 1', 'aria-label': 'Keys pressed', onChange: (e) => { c.keys = e.target.value; } }), smallSelect([['connected', 'Agent picks up'], ['failed', 'Nobody picks up']], c.transfer, (v) => { c.transfer = v; }, 'Transfer'), scenario.calls.length > 1 && button({ iconName: 'trash', kind: 'ghost', size: 'sm', onClick: () => { scenario.calls.splice(i, 1); drawSimulate(); } })));
    const result = S.sim ? simResult() : h('p', { class: 'faint' }, 'Choose what the customer and the order look like, then run the simulation. Nothing is dialled, saved or sent, and a wait of days takes no time.');
    mount(panelBody, h('div', { class: 'sim' },
      h('div', { class: 'stack-sm sim-form' }, h('h4', null, 'Scenario'),
        row('Order status', smallSelect(statuses.map((s) => [s, titleCase(s)]), scenario['order.status'], (v) => { scenario['order.status'] = v; }, 'Order status')),
        row('Order value', h('input', { class: 'input input-sm', type: 'number', value: scenario['order.total'], onChange: (e) => { scenario['order.total'] = Number(e.target.value); } })),
        row('Customer language', smallSelect([['bn', 'Bangla'], ['en', 'English']], scenario['customer.language'], (v) => { scenario['customer.language'] = v; }, 'Language')),
        row('Agreed to calls', smallSelect([['true', 'Yes'], ['false', 'No']], String(scenario['customer.consent_transactional']), (v) => { scenario['customer.consent_transactional'] = v === 'true'; }, 'Consent')),
        row('Agents available', h('input', { class: 'input input-sm', type: 'number', value: scenario['agents.available_count'], onChange: (e) => { scenario['agents.available_count'] = Number(e.target.value); } })),
        h('h4', null, 'The customer'), ...callRows, scenario.calls.length < 4 && button({ label: 'Add another call', iconName: 'plus', kind: 'ghost', size: 'sm', onClick: () => { scenario.calls.push({ result: 'answered', keys: '1', transfer: 'connected' }); drawSimulate(); } }),
        button({ label: 'Run simulation', iconName: 'play', kind: 'primary', onClick: (e) => busy(e.currentTarget, runSimulation) })),
      h('div', { class: 'sim-out' }, result)));
  }
  async function runSimulation() {
    if (!(await save())) return;
    try {
      const values = Object.fromEntries(Object.entries(scenario).filter(([k]) => k !== 'calls'));
      const calls = scenario.calls.map((c) => ({ result: c.result, keys: String(c.keys).split(/[ ,]+/).filter(Boolean), transfer: c.transfer }));
      const r = await api.post(`${base}/workflows/${workflowId}/simulate`, { scenario: { values, calls } });
      S.validation = r.validation; S.sim = r; S.visited = new Set(r.run?.visited ?? []); drawCanvasMarks(); drawProblems(); drawSimulate();
    } catch (e) { toast({ title: 'Could not simulate', body: e.message, kind: 'bad' }); }
  }
  function simResult() {
    const r = S.sim;
    if (!r.run) return banner('bad', 'The workflow has problems, so it cannot be played yet. Open the Problems tab.');
    const kindIcon = { hear: 'mic', press: 'sliders', call: 'phone', wait: 'clock', action: 'check', message: 'inbox' };
    return h('div', { class: 'stack-sm' },
      h('div', { class: 'row-wrap' }, h('b', null, r.run.ok ? 'Finished with outcome' : 'Did not finish'), r.run.ok ? outcomeBadge(r.run.outcome) : badge(r.run.error ?? 'failed', 'bad'), badge(`${r.run.steps} steps`, 'plain'), badge(`${minutesLabel(Math.round(r.run.durationMs / 60000))} of workflow time`, 'plain'), r.stale && badge('The workflow changed since this run', 'warn')),
      h('ol', { class: 'timeline' }, ...r.run.transcript.map((t) => h('li', { class: `tl-item tl-${t.kind}` }, h('span', { class: 'tl-ic' }, icon(kindIcon[t.kind] ?? 'info', { size: 13 })), h('span', { class: 'tl-time' }, t.afterMs ? `+${minutesLabel(Math.round(t.afterMs / 60000))}` : 'start'), h('span', { class: t.kind === 'hear' ? 'tl-text bangla' : 'tl-text' }, t.text)))));
  }

  // checks and publishing
  function checksState() {
    const sim = S.workflow.lastSimulation;
    const noProblems = (S.validation?.issues ?? []).every((i) => i.level !== 'error');
    const current = Boolean(sim?.current) && !S.dirty;
    return { sim, ready: noProblems && current && sim?.ok };
  }
  function drawChecksGate() { if (S.panel === 'checks') drawChecks(); }
  async function runChecks() {
    if (!(await save())) return;
    try {
      const r = await api.post(`${base}/workflows/${workflowId}/checks`); S.validation = r.validation;
      if (r.workflow) S.workflow = r.workflow;
      S.checks = r; S.visited = new Set(); drawHeader(); drawProblems(); drawCanvasMarks(); drawChecks();
    } catch (e) { toast({ title: 'Could not run the checks', body: e.message, kind: 'bad' }); }
  }
  function drawChecks() {
    if (S.panel !== 'checks') return;
    const sim = S.workflow.lastSimulation; const gate = checksState();
    const ratio = (x) => `${Math.round(x * 100)}%`;
    mount(panelBody, h('div', { class: 'stack' },
      h('div', { class: 'row-wrap' }, h('p', { class: 'grow muted' }, 'The checks try every path the workflow can take: each condition both ways, each call result, each key. Publishing needs a clean result on exactly this draft.'), button({ label: 'Run checks now', iconName: 'play', kind: 'primary', onClick: (e) => busy(e.currentTarget, runChecks) })),
      !sim ? h('p', { class: 'faint' }, 'The checks have not been run on this workflow yet.') : h('div', { class: 'stack-sm' },
        banner(sim.ok && sim.current && !S.dirty ? 'ok' : sim.ok ? 'warn' : 'bad', sim.ok ? (sim.current && !S.dirty ? h('span', null, h('strong', null, 'Ready to publish. '), `${sim.paths} paths tried, every box reached, no path stuck.`) : h('span', null, h('strong', null, 'These results are for an earlier draft. '), 'Run the checks again.')) : h('span', null, h('strong', null, 'Problems found. '), `${sim.failureCount} path${sim.failureCount === 1 ? '' : 's'} did not finish${sim.unvisited?.length ? ` and ${sim.unvisited.length} box${sim.unvisited.length === 1 ? ' was' : 'es were'} never reached` : ''}.`)),
        h('div', { class: 'tiles' }, [['Paths tried', sim.paths + (sim.truncated ? '+' : '')], ['Boxes reached', ratio(sim.coverage.ratio)], ['Longest path', minutesLabel(Math.round((sim.longestMs ?? 0) / 60000))], ['Checked', formatDateTime(sim.at, active.timezone)]].map(([l, v]) => h('div', { class: 'tile' }, h('div', { class: 'label' }, l), h('div', { class: 'value num sm' }, v)))),
        Object.keys(sim.outcomes ?? {}).length > 0 && h('div', null, h('h4', null, 'How runs can end'), h('div', { class: 'row-wrap' }, ...Object.entries(sim.outcomes).map(([o, n]) => h('span', { class: 'row' }, outcomeBadge(o), h('span', { class: 'faint' }, `${n} path${n === 1 ? '' : 's'}`))))),
        sim.failures?.length > 0 && h('div', null, h('h4', null, 'Paths that did not finish'), h('ul', { class: 'issue-list' }, ...sim.failures.map((f) => h('li', { class: 'issue error' }, h('span', null, `${f.error ?? 'stopped'}: ${f.choices.join('; ') || 'on the first step'}`))))),
        sim.unvisited?.length > 0 && h('div', { class: 'row-wrap' }, h('b', null, 'Never reached:'), ...sim.unvisited.map((id) => h('button', { class: 'chip', type: 'button', onClick: () => { if (nodeById(id)) { select({ kind: 'node', id }); scrollTo(id); } } }, nodeLabel(nodeById(id) ?? { id, type: 'end' })))),
        sim.truncated && banner('info', 'The workflow has more than 400 possible paths, so only the first 400 were tried.')),
      !gate.ready && S.dirty && h('p', { class: 'faint' }, 'There are unsaved changes. They are saved automatically before the checks run.')));
  }
  async function publish() {
    if (!(await save())) return;
    if (!checksState().ready) { openPanel('checks', true); toast({ title: 'Running the checks first', body: 'Publishing needs a clean result on this draft.', kind: 'info' }); return; }
    const note = h('input', { class: 'input', placeholder: 'What changed? (optional)', maxlength: 300, 'aria-label': 'Note for this version' });
    const activate = h('input', { type: 'checkbox', checked: S.workflow.status === 'active' || undefined, disabled: S.readiness && !S.readiness.ready || undefined });
    const dlg = openModal({
      title: `Publish version ${S.workflow.publishedVersion + 1}`, description: 'A published version never changes. Runs that are already going keep the version they started on; new runs use this one.',
      content: h('div', { class: 'stack' }, h('div', { class: 'field' }, h('label', null, 'Note'), note), h('label', { class: 'check-row' }, activate, h('span', null, h('span', { class: 'check-label' }, S.workflow.status === 'active' ? 'Keep the workflow active' : 'Switch the workflow on right away'), h('span', { class: 'hint' }, S.workflow.environment === 'live' ? 'Real customers will be contacted when the trigger fires.' : 'A test workflow only ever uses the sandbox.'))), S.readiness && !S.readiness.ready && banner('warn', S.readiness.checks.filter((c) => !c.ok).map((c) => c.text).join(' '))),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Publish', kind: 'primary', onClick: async (e) => { await busy(e.currentTarget, async () => { try { await api.post(`${base}/workflows/${workflowId}/publish`, { note: note.value || undefined, activate: activate.checked }); dlg.close(); toast({ title: 'Published', body: activate.checked ? 'The workflow is active.' : 'Switch it on when you are ready.' }); await reload(); openPanel('versions'); } catch (err) { toast({ title: 'Could not publish', body: err.message, kind: 'bad' }); } }); } })],
    });
  }

  // versions
  function drawVersions() {
    if (S.panel !== 'versions') return;
    const rows = S.versions;
    mount(panelBody, rows.length === 0 ? h('p', { class: 'faint' }, 'Nothing is published yet. Run the checks, then publish.') : h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Version', 'Published', 'Note', 'Boxes', 'Trigger', ''].map((t) => h('th', null, t)))),
      h('tbody', null, ...rows.map((v) => h('tr', null, h('td', null, h('b', null, `v${v.version}`), ' ', v.id === S.workflow.activeVersionId && badge('Current', 'ok')), h('td', null, formatDateTime(v.publishedAt, active.timezone)), h('td', null, v.note ?? ''), h('td', { class: 'num' }, v.nodeCount), h('td', null, v.trigger),
        h('td', { class: 'right' }, h('div', { class: 'row-wrap' }, canManage && button({ label: 'Edit a copy', size: 'sm', onClick: () => versionToDraft(v) }), canPublish && v.id !== S.workflow.activeVersionId && button({ label: 'Make current', size: 'sm', onClick: () => rollback(v) }))))))));
  }
  async function versionToDraft(v) {
    if (S.dirty && !(await confirmDialog({ title: 'Replace the draft?', message: 'Your draft has changes that were not published. They will be replaced by this version.', confirmLabel: 'Replace draft', danger: true }))) return;
    S.dirty = false;
    try { const r = await api.post(`${base}/workflows/${workflowId}/versions/${v.id}/use-as-draft`); absorb(r); S.undo = []; S.redo = []; redraw(); toast({ title: `Version ${v.version} loaded into the draft` }); } catch (e) { toast({ title: 'Could not load the version', body: e.message, kind: 'bad' }); }
  }
  async function rollback(v) {
    if (!(await confirmDialog({ title: `Make version ${v.version} current?`, message: 'New runs will use this version. Runs that are already going are not changed.', confirmLabel: 'Make current' }))) return;
    try { await api.post(`${base}/workflows/${workflowId}/versions/${v.id}/rollback`); toast({ title: `Version ${v.version} is now current` }); await reload(); } catch (e) { toast({ title: 'Could not change the version', body: e.message, kind: 'bad' }); }
  }

  // ---- go
  drawPalette(); drawPanelTabs(); redraw(); drawPanel(); setStatus();
  requestAnimationFrame(() => drawEdges());
  window.addEventListener('resize', queueEdges);
}
