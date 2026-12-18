'use strict';

/* ════════════════════════════════════════════════════════════════════
   MiKallbook: the running order from a MiKhoral program (2026-12-16,
   MiKhoral Phase 3b; MiKhoral_Phase3_Plan.md §8).
   - From a MiKhoral Program… (the empty screen, or the running order's
     header in Edit mode): pick a .mikhoral library and a program. Each
     program item becomes a running-order item: a title → Song (with its
     credits line), Welcome / Speech → Speech, Intermission → Intermission,
     Transition → Transition, Riser move → Riser move, Awards / Other →
     Other; with its length and performers (choirs + featured performers +
     accompanist).
     A show with a script asks before the script is replaced; an existing
     running order keeps its items, and those with the same title as a
     program item are matched to it.
   - The show remembers the program: show.mikhoral = { path, rel,
     libraryId, programId, programName, syncedAt }; each item from it has
     kh (the program item's id), khs (the values last read: title, type,
     length, performers) and credits.
   - Re-sync… shows what changed and applies it. A value changed here
     since the last sync is kept (and said so); the credits always follow
     MiKhoral. New items go after the item before them in the program. An
     item taken out of the program is flagged while it has GO points or
     cue lines, else removed. Every GO point stays. The order follows the
     program (items typed here keep their places).
   - Opening the show checks the program and says when it changed.
   - The .mikhoral file is only read (mikhoral-read-main.js).
   ════════════════════════════════════════════════════════════════════ */

const khOverlay = document.getElementById('khOverlay');
const khBody = document.getElementById('khBody');
let khDlg = null;                // { kind:'pick'|'sync', ... }
function khDialogIsOpen() { return khOverlay.classList.contains('open'); }
function khCloseDialog() { khOverlay.classList.remove('open'); khBody.innerHTML = ''; khDlg = null; }
function khDialogKey(e) { if (e.key === 'Escape') { e.preventDefault(); khCancelUndo(); khCloseDialog(); } }
function khCancelUndo() {
  const u = khDlg && khDlg.undo;
  if (!u) return;
  show.document.items = u.items.map(normalizeRoItem);
  show.mikhoral = u.mikhoral;
  if (!u.dirty) { dirty = false; renderHeader(); }
  roSig = '';
  renderRunningOrder();
}
const khFold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// ── The file (app.js / runorder.js normalize call these) ──────────────
function normalizeKhoralRef(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.programId !== 'string' || !raw.programId) return null;
  const s = v => (v == null ? '' : String(v));
  return { path: s(raw.path), rel: s(raw.rel), libraryId: s(raw.libraryId), programId: raw.programId, programName: s(raw.programName), syncedAt: s(raw.syncedAt) };
}
function khNormItem(r) {
  const out = {};
  if (typeof r.kh === 'string' && r.kh) {
    out.kh = r.kh;
    const k = r.khs && typeof r.khs === 'object' ? r.khs : {};
    out.khs = { title: String(k.title || ''), type: String(k.type || ''), length: String(k.length || ''), performers: String(k.performers || '') };
    if (r.gone) out.gone = true;
  }
  if (r.credits) out.credits = String(r.credits);
  return out;
}

// ── A program item as running-order values ────────────────────────────
const KH_TYPE = { title: 'song', speech: 'speech', intermission: 'intermission', transition: 'transition', risers: 'risers', awards: 'other', other: 'other' };
function khValues(pi) {
  // Featured performers (MiKhoral 3c): one a line; "Name, part" names a part, a name alone is a soloist
  const feat = String(pi.soloists || '').split(/[\n;]+/).map(x => x.trim()).filter(Boolean);
  const featText = !feat.length ? '' : (feat.some(x => x.includes(',')) ? 'Featured: ' + feat.join('; ') : (feat.length > 1 ? 'Soloists: ' : 'Soloist: ') + feat.join(', '));
  const perf = [pi.choirs.join(' + '), featText, pi.accomp ? 'Accomp.: ' + pi.accomp : ''].filter(Boolean).join(' · ');
  return { type: KH_TYPE[pi.kind] || 'other', title: pi.title, length: pi.length, performers: perf, credits: pi.credits || '' };
}
const KH_FIELDS = ['title', 'type', 'length', 'performers'];
const KH_FIELD_LABEL = { title: 'title', type: 'kind', length: 'length', performers: 'performers' };

async function khRead(ref) {
  let r;
  try { r = await bridge.mikhoral.read(showPath || '', ref); } catch (err) { r = { ok: false, message: cleanErr(err) }; }
  return r || { ok: false, message: 'No answer.' };
}
function khDateText(p) {
  if (!p.dates.length) return 'no date';
  const [y, m, d] = p.dates.map(x => x.d).sort()[0].split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

// ── From a MiKhoral Program… ──────────────────────────────────────────
async function khFromProgramCmd() {
  if (mode !== 'edit') setMode('edit');
  let pick;
  try { pick = await bridge.mikhoral.pick(showPath || ''); } catch (err) { toast(cleanErr(err), 'err'); return; }
  if (!pick || pick.canceled) return;
  const r = await khRead(pick);
  if (!r.ok) { toast(r.message || 'The library can’t be read.', 'err'); return; }
  if (!r.programs.length) { toast(`${r.library.name} has no programs yet. Make one in MiKhoral’s Programs view.`, 'note'); return; }
  const cur = show.mikhoral && r.programs.find(p => p.id === show.mikhoral.programId);
  khDlg = { kind: 'pick', r, progId: (cur || r.programs.find(p => p.status === 'planning') || r.programs[0]).id };
  khOverlay.classList.add('open');
  khRender();
}
function khPickHtml() {
  const r = khDlg.r;
  const prog = r.programs.find(p => p.id === khDlg.progId) || r.programs[0];
  const hasScript = show.document.type === 'script' || show.document.type === 'text';
  const nRo = isRO() ? roItems().length : 0;
  return `
    <div class="modal-title">Running Order from MiKhoral</div>
    <div class="modal-sub">${esc(r.library.name)}${r.library.org ? ' · ' + esc(r.library.org) : ''}</div>
    <div class="kh-field"><span class="mi-label">Program</span><select class="mi-select" id="khProg">${r.programs.map(p => `<option value="${esc(p.id)}"${p.id === prog.id ? ' selected' : ''}>${esc(p.name)} · ${esc(khDateText(p))}${p.status === 'performed' ? ' · performed' : ''}</option>`).join('')}</select></div>
    <div class="kh-list mi-scroll">${prog.items.map((it, i) => { const v = khValues(it); return `<div class="kh-row"><span class="kh-n">${i + 1}</span><span class="kh-t">${esc(v.title)}</span><span class="kh-k">${esc(roTypeLabel(v.type))}</span><span class="kh-m">${esc(v.length)}</span></div>`; }).join('') || '<div class="in-hint">This program has no items yet.</div>'}</div>
    ${hasScript ? `<div class="kh-warn">This show has a script. The running order replaces it; the ${show.goPoints.length} GO point${show.goPoints.length === 1 ? '' : 's'} keep their cues and notes, but each needs to be put on an item again.</div>` : ''}
    ${nRo ? `<div class="in-hint">The ${nRo} item${nRo === 1 ? '' : 's'} already here stay. Items with the same title as a program item are matched to it; the next window shows every change before it is made.</div>` : ''}
    <div class="modal-btns"><button class="mi-btn" data-kh="cancel">Cancel</button><button class="mi-btn mi-btn-go" data-kh="use"${prog.items.length ? '' : ' disabled'}>${hasScript ? 'Replace the Script' : nRo ? 'Next' : 'Make Running Order'}</button></div>`;
}
async function khUseProgram() {
  const r = khDlg.r, prog = r.programs.find(p => p.id === khDlg.progId);
  if (!prog) return;
  // Fresh: no running order yet, or only blank items (Concert on the start screen makes one)
  const fresh = !isRO() || roItems().every(it => !it.title.trim() && !roLines(it).length && !roGoPointsOf(it.id).length);
  // Cancel in the next window puts the running order back as it was
  const undo = fresh ? null : { items: JSON.parse(JSON.stringify(show.document.items)), mikhoral: show.mikhoral ? Object.assign({}, show.mikhoral) : null, dirty };
  if (!isRO()) {
    for (const gp of show.goPoints) { gp.at = null; gp.standby = null; gp.warn = null; gp.needsPlacing = true; }
    show.document = { type: 'runningOrder', items: [] };
    show.callOrder = null;
    resetHistory();
    roSig = '';
  } else if (fresh) show.document.items = [];
  // An item typed here with the same title as a program item becomes that item (MiKhoral's values win)
  const taken = new Set(roItems().filter(it => it.kh).map(it => it.kh));
  if (!show.mikhoral || show.mikhoral.programId !== prog.id) {
    roItems().forEach(it => { if (it.kh && it.kh !== '' && !prog.items.some(p => p.id === it.kh)) { delete it.kh; delete it.khs; delete it.gone; } });
    roItems().forEach(it => {
      if (it.kh) return;
      const pi = prog.items.find(p => !taken.has(p.id) && khFold(khValues(p).title) === khFold(it.title));
      if (!pi) return;
      taken.add(pi.id);
      it.kh = pi.id;
      it.khs = { title: it.title, type: it.type, length: it.length, performers: it.performers };
    });
  }
  show.mikhoral = { path: r.path, rel: r.rel || '', libraryId: r.library.id, programId: prog.id, programName: prog.name, syncedAt: '' };
  const d = khDiff(prog);
  if (fresh) { khApply(prog, d, r); khCloseDialog(); await loadDocument(); toast(`Running order made from “${prog.name}”: ${roItems().length} item${roItems().length === 1 ? '' : 's'}.`, 'ok'); return; }
  khDlg = { kind: 'sync', r, prog, d, undo };
  khRender();
}

// ── Re-sync ───────────────────────────────────────────────────────────
// { added:[pi], set:[{ it, f, to }], kept:[{ it, f, to }], credits:[{ it, to }], gone:[it], drop:[it], back:[it], order, total }
function khDiff(prog) {
  const items = roItems();
  const byKh = new Map(items.filter(it => it.kh).map(it => [it.kh, it]));
  const ids = new Set(prog.items.map(p => p.id));
  const d = { added: [], set: [], kept: [], credits: [], gone: [], drop: [], back: [], order: false, total: 0 };
  prog.items.forEach(pi => {
    const it = byKh.get(pi.id);
    if (!it) { d.added.push(pi); return; }
    if (it.gone) d.back.push(it);
    const v = khValues(pi);
    KH_FIELDS.forEach(f => {
      if (v[f] === it.khs[f] && v[f] === it[f]) return;
      if (v[f] === it[f]) { d.set.push({ it, f, to: v[f], quiet: true }); return; }        // already the same: just remember it
      if (it[f] === it.khs[f]) d.set.push({ it, f, to: v[f] });
      else if (v[f] !== it.khs[f]) d.kept.push({ it, f, to: v[f] });
    });
    if ((it.credits || '') !== v.credits) d.credits.push({ it, to: v.credits });
  });
  items.forEach(it => {
    if (!it.kh || ids.has(it.kh) || it.gone) return;
    if (roGoPointsOf(it.id).length || roLines(it).length) d.gone.push(it); else d.drop.push(it);
  });
  const now = items.filter(it => it.kh && ids.has(it.kh)).map(it => it.kh);
  const want = prog.items.map(p => p.id).filter(id => byKh.has(id));
  d.order = now.join('|') !== want.join('|');
  d.total = d.added.length + d.set.filter(x => !x.quiet).length + d.kept.length + d.credits.length + d.gone.length + d.drop.length + d.back.length + (d.order ? 1 : 0);
  return d;
}
async function khResyncCmd() {
  if (!show.mikhoral) return;
  const ref = { path: show.mikhoral.path, rel: show.mikhoral.rel };
  const r = await khRead(ref);
  if (!r.ok) {
    const ans = await ask('The MiKhoral library can’t be read', `${r.message || ''}\nFind it to keep the link, or unlink the running order (its items stay).`,
      [{ label: 'Cancel', value: '' }, { label: 'Unlink', value: 'unlink' }, { label: 'Find…', value: 'find', cls: 'mi-btn-go' }], '');
    if (ans === 'find') khFindCmd();
    else if (ans === 'unlink') khUnlink(true);
    return;
  }
  if (show.mikhoral.libraryId && r.library.id && r.library.id !== show.mikhoral.libraryId) {
    const ok = await ask('A different MiKhoral library?', `${r.library.name} isn’t the library this running order came from. Use it anyway?`,
      [{ label: 'Cancel', value: false }, { label: 'Use It', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
  }
  const prog = r.programs.find(p => p.id === show.mikhoral.programId);
  if (!prog) {
    const ok = await ask(`“${show.mikhoral.programName}” is no longer in ${r.library.name}`, 'It was deleted in MiKhoral. Unlink the running order? Its items stay.',
      [{ label: 'Cancel', value: false }, { label: 'Unlink', value: true, cls: 'mi-btn-go' }], false);
    if (ok) khUnlink(true);
    return;
  }
  khDlg = { kind: 'sync', r, prog, d: khDiff(prog) };
  khOverlay.classList.add('open');
  khRender();
}
function khSyncHtml() {
  const { d, prog, r } = khDlg;
  const line = (cls, html) => `<div class="kh-ch ${cls}">${html}</div>`;
  const nm = it => esc(it.title || 'Untitled');
  const rows = [
    ...d.added.map(pi => line('add', `+ <b>${esc(khValues(pi).title)}</b> <span class="kh-m">${esc(roTypeLabel(khValues(pi).type))}</span>: a new item`)),
    ...d.back.map(it => line('add', `↩ <b>${nm(it)}</b>: back in the program`)),
    ...d.set.filter(x => !x.quiet).map(x => line('ren', `<b>${nm(x.it)}</b>: ${KH_FIELD_LABEL[x.f]} ${esc(x.f === 'type' ? roTypeLabel(x.it[x.f]) : x.it[x.f] || '(none)')} → ${esc(x.f === 'type' ? roTypeLabel(x.to) : x.to || '(none)')}`)),
    ...d.credits.map(x => line('ren', `<b>${nm(x.it)}</b>: credits → ${esc(x.to || '(none)')}`)),
    ...d.kept.map(x => line('note', `<b>${nm(x.it)}</b>: MiKhoral’s ${KH_FIELD_LABEL[x.f]} is now “${esc(x.f === 'type' ? roTypeLabel(x.to) : x.to)}”; yours is kept`)),
    ...d.gone.map(it => line('gone', `<b>${nm(it)}</b>: taken out of the program. Flagged; it keeps its GO points.`)),
    ...d.drop.map(it => line('gone', `<b>${nm(it)}</b>: taken out of the program (no GO points): removed`)),
    ...(d.order ? [line('ren', 'The items are put in the program’s order (GO points follow them).')] : [])
  ];
  return `
    <div class="modal-title">Re-sync from MiKhoral</div>
    <div class="modal-sub">${esc(prog.name)} · ${esc(r.library.name)}</div>
    <div class="kh-list mi-scroll">${rows.join('') || '<div class="in-hint">Nothing has changed: the running order matches the program.</div>'}</div>
    <div class="modal-btns"><button class="mi-btn" data-kh="cancel">${d.total ? 'Cancel' : 'Close'}</button>${d.total ? '<button class="mi-btn mi-btn-go" data-kh="apply">Apply</button>' : ''}</div>`;
}
function khApply(prog, d, r) {
  checkpoint();
  const ids = new Set(prog.items.map(p => p.id));
  d.set.forEach(x => { x.it[x.f] = x.to; x.it.khs[x.f] = x.to; });
  d.kept.forEach(x => { x.it.khs[x.f] = x.to; });
  d.credits.forEach(x => { if (x.to) x.it.credits = x.to; else delete x.it.credits; });
  d.gone.forEach(it => { it.gone = true; });
  d.back.forEach(it => { delete it.gone; });
  let items = roItems().filter(it => !d.drop.includes(it));
  // Order: the program's items take the program's order in their own places; the others stay put
  const linked = prog.items.map(pi => items.find(it => it.kh === pi.id)).filter(Boolean);
  let k = 0;
  items = items.map(it => (it.kh && ids.has(it.kh)) ? linked[k++] : it);
  // New items: after the item before them in the program, or first
  prog.items.forEach((pi, i) => {
    if (items.some(it => it.kh === pi.id)) return;
    let prev = null;
    for (let j = i - 1; j >= 0 && !prev; j--) prev = items.find(it => it.kh === prog.items[j].id) || null;
    const v = khValues(pi);
    const it = normalizeRoItem({ type: v.type, title: v.title, length: v.length, performers: v.performers, lines: '', kh: pi.id, khs: { title: v.title, type: v.type, length: v.length, performers: v.performers }, credits: v.credits });
    items.splice(prev ? items.indexOf(prev) + 1 : 0, 0, it);
  });
  show.document.items = items;
  show.mikhoral.programName = prog.name;
  show.mikhoral.path = r.path;
  if (r.rel) show.mikhoral.rel = r.rel;
  if (r.library.id) show.mikhoral.libraryId = r.library.id;
  show.mikhoral.syncedAt = new Date().toISOString();
  markDirty();
  roSig = '';
  renderRunningOrder();
  renderMarks();
}
async function khFindCmd() {
  let pick;
  try { pick = await bridge.mikhoral.pick(showPath || ''); } catch (err) { toast(cleanErr(err), 'err'); return; }
  if (!pick || pick.canceled || !show.mikhoral) return;
  show.mikhoral.path = pick.path;
  show.mikhoral.rel = pick.rel || '';
  markDirty();
  khResyncCmd();
}
async function khUnlink(asked) {
  if (!show.mikhoral) return;
  if (!asked) {
    const ok = await ask('Unlink the running order from MiKhoral?', 'Its items stay as they are; Re-sync stops.',
      [{ label: 'Cancel', value: false }, { label: 'Unlink', value: true, cls: 'mi-btn-go' }], false);
    if (!ok) return;
  }
  show.mikhoral = null;
  roItems().forEach(it => { delete it.kh; delete it.khs; delete it.gone; });
  markDirty();
  roSig = '';
  renderRunningOrder();
}
// After a Save that moved the file: the link's relative path. True when it changed.
async function khAfterSave() {
  if (!show.mikhoral || !show.mikhoral.path) return false;
  let rel = '';
  try { rel = await bridge.mikhoral.rel(showPath, show.mikhoral.path); } catch (_) { return false; }
  if ((rel || '') === show.mikhoral.rel) return false;
  show.mikhoral.rel = rel || '';
  return true;
}
// Opening a show: has the program changed?
async function khCheckOnOpen() {
  if (!show.mikhoral || !isRO()) return;
  const forShow = show;
  const r = await khRead({ path: show.mikhoral.path, rel: show.mikhoral.rel });
  if (forShow !== show) return;
  if (!r.ok) { toast(`MiKhoral: ${r.message || 'the library can’t be read.'}`, 'note'); return; }
  const prog = r.programs.find(p => p.id === show.mikhoral.programId);
  if (!prog) { toast(`MiKhoral: “${show.mikhoral.programName}” is no longer in ${r.library.name}.`, 'note'); return; }
  const n = khDiff(prog).total;
  if (n) toast(`The MiKhoral program “${prog.name}” has ${n} change${n === 1 ? '' : 's'}. Re-sync… in the running order.`, 'note');
}

// ── In the running order's header (runorder.js roBuild) ───────────────
function khRoHeadHtml(editing) {
  if (show.mikhoral) {
    return `<span class="kh-chip" title="Made from the MiKhoral program “${esc(show.mikhoral.programName)}”">♫ ${esc(show.mikhoral.programName)}</span>
      ${editing ? '<button class="mi-btn" data-kh-ro="sync" title="New items, titles, lengths, performers and order from the MiKhoral program">Re-sync…</button><button class="mi-btn" data-kh-ro="unlink" title="Stop following the MiKhoral program">Unlink</button>' : ''}`;
  }
  return editing ? '<button class="mi-btn" data-kh-ro="from" title="Items, lengths, performers and credits from a MiKhoral concert program">From MiKhoral…</button>' : '';
}
function khItemExtra(it) {
  return `${it.credits ? `<div class="ro-credits">${esc(it.credits)}</div>` : ''}${it.gone ? '<div class="ro-gone">⚑ No longer in the MiKhoral program</div>' : ''}`;
}

function khRender() { khBody.innerHTML = khDlg.kind === 'pick' ? khPickHtml() : khSyncHtml(); }
khBody.addEventListener('change', e => { if (khDlg && e.target.id === 'khProg') { khDlg.progId = e.target.value; khRender(); } });
khBody.addEventListener('click', async e => {
  const b = e.target.closest('[data-kh]');
  if (!b || b.disabled || !khDlg) return;
  if (b.dataset.kh === 'cancel') { khCancelUndo(); khCloseDialog(); }
  else if (b.dataset.kh === 'use') khUseProgram();
  else if (b.dataset.kh === 'apply') {
    const { prog, d, r } = khDlg;
    const n = d.total;
    khApply(prog, d, r);
    khCloseDialog();
    toast(`Re-synced: ${n} change${n === 1 ? '' : 's'}.`, 'ok');
  }
});
document.getElementById('roView').addEventListener('click', e => {
  const b = e.target.closest('[data-kh-ro]');
  if (!b) return;
  if (b.dataset.khRo === 'from') khFromProgramCmd();
  else if (b.dataset.khRo === 'sync') khResyncCmd();
  else if (b.dataset.khRo === 'unlink') khUnlink(false);
});
document.getElementById('btnEmptyKhoral').addEventListener('click', khFromProgramCmd);
