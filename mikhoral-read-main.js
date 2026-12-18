'use strict';
/**
 * MiKollection: reading a MiKhoral library's concert programs (2026-12-16,
 * MiKhoral Phase 3b). Shared by MiStage and MiKallbook; keep the copies
 * identical. Main process only.
 *
 * MiKhoral owns repertoire and programs; MiStage (a Performance with a stage
 * plot per song) and MiKallbook (a running order) read a program from the
 * .mikhoral file and re-sync from it. The file is only ever read here.
 *
 *   mikhoral:pick(ownerPath)          -> { canceled } | { path, rel }
 *       (rel: relative to the owner's file, when the two are near each other)
 *   mikhoral:rel(ownerPath, absPath)  -> the relative path ('' when far apart), after a Save moves the owner
 *   mikhoral:read(ownerPath, ref)     -> { ok:true, path, rel, library:{ id, name, org }, programs:[...] }
 *                                      | { ok:false, error:'missing'|'unreadable'|'newer', message, path }
 *       ref = { path, rel }: the absolute path if it is there, else the relative one
 *
 * A program: { id, name, status, dates:[{ d, t }], venue,
 *              items:[{ id, kind, title, credits, choirs:[name], soloists, accomp, length:'m:ss', notes }] }
 *              (soloists: MiKhoral's Featured performers, one a line, "Name, part" or a name alone)
 * kind: title | speech | intermission | awards | transition | risers | other
 */
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 60 * 1024 * 1024;
const NEWEST = 7;                       // the newest .mikhoral version this reader knows (4: 3c printed programs; 5: Phase 4 festivals; 6: 4b PML list; 7: Phase 5 orders; nothing here changes)

module.exports = function setupMikhoralRead({ ipcMain, dialog, getMainWindow, rememberedDir, rememberDir }) {
  function readJson(p) {
    const st = fs.statSync(p);
    if (st.size > MAX_BYTES) throw new Error('too large');
    let text = fs.readFileSync(p, 'utf8');
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    return JSON.parse(text);
  }
  const s = v => (v == null ? '' : Array.isArray(v) ? v.map(x => String(x)).join(', ') : String(v)).trim();

  // The library's programs, with each title's name, credits and length filled in
  // A person's name as "First Last" for printed programs (Mike, 2026-12-16), however the
  // library lists it: "Rutter, John" -> "John Rutter"; "Vaughan Williams, Ralph" -> "Ralph
  // Vaughan Williams"; "King, Martin Luther, Jr." -> "Martin Luther King Jr.". Several people
  // (" & ", " and ", "/", ";") are each turned. Two full names with a comma between them
  // ("John Rutter, Bob Chilcott") are left as they are.
  const NAME_SUFFIX_RX = /^(jr\.?|sr\.?|ii|iii|iv|v)$/i;
  function firstLast(s) {
    return String(s == null ? '' : s).split(/(\s*(?:&|\/|;|\band\b)\s*)/).map((part, i) => {
      if (i % 2) return part;
      const bits = part.split(',').map(x => x.trim()).filter(Boolean);
      if (bits.length === 2 && !NAME_SUFFIX_RX.test(bits[1]) && !(/\s/.test(bits[0]) && /\s/.test(bits[1]))) return bits[1] + ' ' + bits[0];
      if (bits.length === 3 && NAME_SUFFIX_RX.test(bits[2])) return `${bits[1]} ${bits[0]} ${bits[2]}`;
      return part;
    }).join('');
  }
  function summary(doc) {
    const fields = Array.isArray(doc.fields) ? doc.fields : [];
    const byRole = role => fields.find(f => f && f.role === role);
    const titles = new Map((Array.isArray(doc.titles) ? doc.titles : []).filter(t => t && t.id).map(t => [t.id, t]));
    const val = (t, role) => { const f = byRole(role); return f && t && t.v ? s(t.v[f.id]) : ''; };
    const credits = t => {
      const c = firstLast(val(t, 'composer')), a = firstLast(val(t, 'arranger'));      // names First Last, as MiKhoral prints them
      return [c, a ? 'arr. ' + a : ''].filter(Boolean).join(', ');
    };
    return (Array.isArray(doc.programs) ? doc.programs : []).filter(p => p && p.id).map(p => {
      const choirs = new Map((Array.isArray(p.choirs) ? p.choirs : []).filter(c => c && c.id).map(c => [c.id, s(c.name)]));
      const items = (Array.isArray(p.items) ? p.items : []).filter(it => it && it.id).map(it => {
        const t = it.kind === 'title' ? titles.get(it.titleId) : null;
        const kind = t ? 'title' : (it.kind === 'title' ? 'other' : s(it.kind) || 'other');
        // Sung by: the item's choirs, or the program's only choir
        let ids = Array.isArray(it.choirIds) && it.choirIds.length ? it.choirIds : [];
        if (t && !ids.length && choirs.size === 1) ids = [...choirs.keys()];
        return {
          id: String(it.id), kind,
          title: t ? (val(t, 'title') || '(untitled)') : (s(it.text) || kind),
          credits: t ? credits(t) : '',
          choirs: t ? ids.map(id => choirs.get(id)).filter(Boolean) : [],
          soloists: s(it.soloists), accomp: s(it.accomp), notes: s(it.notes),
          length: s(it.length) || (t ? val(t, 'length') : '')
        };
      });
      return {
        id: String(p.id), name: s(p.name) || 'Program', status: p.status === 'performed' ? 'performed' : 'planning',
        dates: (Array.isArray(p.dates) ? p.dates : []).filter(x => x && /^\d{4}-\d{2}-\d{2}$/.test(String(x.d))).map(x => ({ d: String(x.d), t: /^\d{2}:\d{2}$/.test(String(x.t || '')) ? String(x.t) : '' })),
        venue: s(p.venue), items
      };
    });
  }

  function relOf(ownerPath, abs) {
    if (typeof ownerPath !== 'string' || !ownerPath) return '';
    const rel = path.relative(path.dirname(ownerPath), abs);
    // Only for files near the owner: in its folder, below it, or one or two levels up and across
    if (!rel || path.isAbsolute(rel) || /^(\.\.[\\/]){3,}/.test(rel)) return '';
    return rel.split(path.sep).join('/');
  }
  function resolveRef(ownerPath, ref) {
    const abs = ref && typeof ref.path === 'string' ? ref.path : '';
    if (abs && fs.existsSync(abs)) return abs;
    if (ref && typeof ref.rel === 'string' && ref.rel && typeof ownerPath === 'string' && ownerPath) {
      const r = path.resolve(path.dirname(ownerPath), ref.rel);
      if (fs.existsSync(r)) return r;
    }
    return abs;
  }

  function readNow(ownerPath, ref) {
    const p = resolveRef(ownerPath, ref);
    if (!p || !fs.existsSync(p)) return { ok: false, path: p, error: 'missing', message: `${p ? path.basename(p) : 'The MiKhoral library'} can't be found.` };
    let doc;
    try { doc = readJson(p); }
    catch (err) { return { ok: false, path: p, error: 'unreadable', message: `${path.basename(p)} can't be read (${err.message}).` }; }
    if (!doc || doc.format !== 'mikhoral') return { ok: false, path: p, error: 'unreadable', message: `${path.basename(p)} isn't a MiKhoral library.` };
    if (Number(doc.version) > NEWEST) return { ok: false, path: p, error: 'newer', message: `${path.basename(p)} was saved by a newer MiKhoral. Update this app to read it.` };
    return {
      ok: true, path: p, rel: relOf(ownerPath, p),
      library: { id: String(doc.id || ''), name: path.basename(p, path.extname(p)), org: s(doc.org) },
      programs: summary(doc)
    };
  }

  ipcMain.handle('mikhoral:pick', async (_e, ownerPath) => {
    const w = getMainWindow();
    const r = await dialog.showOpenDialog(w, {
      title: 'A MiKhoral Library',
      defaultPath: rememberedDir('mikhoral'),
      filters: [{ name: 'MiKhoral Library', extensions: ['mikhoral'] }],
      properties: ['openFile']
    });
    if (r.canceled || !r.filePaths.length) return { canceled: true };
    const p = r.filePaths[0];
    rememberDir('mikhoral', path.dirname(path.dirname(p)));
    return { path: p, rel: relOf(ownerPath, p) };
  });
  ipcMain.handle('mikhoral:read', (_e, ownerPath, ref) => {
    try { return readNow(typeof ownerPath === 'string' ? ownerPath : '', ref && typeof ref === 'object' ? ref : null); }
    catch (err) { return { ok: false, error: 'unreadable', message: String(err && err.message || err) }; }
  });

  ipcMain.handle('mikhoral:rel', (_e, ownerPath, abs) => (typeof abs === 'string' && abs ? relOf(typeof ownerPath === 'string' ? ownerPath : '', abs) : ''));

  return { _readNow: readNow, _summary: summary };
};
