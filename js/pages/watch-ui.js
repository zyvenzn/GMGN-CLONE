// Sheet UI untuk watchlist: "Tambah ke Koleksi" (grup + remark) dan "Kelola Grup".
import { $, ico, sheet, toast, esc, confirmSheet } from '../ui.js';
import { W, loadWatch, watchReady, groupIdsOf, remarkOf, setItem, createGroup, renameGroup, deleteGroup } from '../watchlist.js';

const fail = (e) => toast(e?.message || 'Gagal menyimpan', 'err');

export async function collectionSheet(t, onDone) {
  await loadWatch();
  if (!watchReady()) return toast('Watchlist belum bisa dimuat. Periksa koneksi lalu coba lagi.', 'err');
  const sel = new Set(groupIdsOf(t.id)); if (!sel.size) sel.add(W.groups.find((g) => g.is_default).id);
  let remark = remarkOf(t.id), adding = false;
  const s = sheet({ title: `Tambah ke Koleksi · ${esc(t.sym)}`, body: '<div id="cs"></div>', foot: '<div class="row2"><button class="btn ghost c">Batal</button><button class="btn white o">Simpan</button></div>' });
  const draw = () => {
    $('#cs', s.el).innerHTML = `<div class="list">${W.groups.map((g) => `<div class="rowset" data-g="${g.id}"><span class="chk ${sel.has(g.id) ? 'on' : ''}"><i>${ico('check', 12)}</i></span><span class="grow">${esc(g.name)}${g.is_default ? '' : ''}</span></div>`).join('')}</div>
    ${adding ? `<div class="field" style="margin-top:10px"><input id="gn" maxlength="30" placeholder="Nama grup (maks. 30)"><button class="btn white" id="gok" style="margin-left:8px">Buat</button></div>` : `<button class="btn ghost wide" id="gnew" style="margin-top:10px">${ico('plus', 14)} Buat Grup Baru</button>`}
    <label class="lbl" style="margin-top:12px">Remark (opsional)</label><div class="field"><input id="rm" maxlength="100" placeholder="Catatan pribadi" value="${esc(remark)}"></div>`;
    s.qa('[data-g]').forEach((r) => (r.onclick = () => { const id = r.dataset.g; sel.has(id) ? sel.delete(id) : sel.add(id); draw(); }));
    $('#rm', s.el).oninput = (e) => (remark = e.target.value);
    const nb = $('#gnew', s.el); if (nb) nb.onclick = () => { adding = true; draw(); $('#gn', s.el)?.focus(); };
    const ok = $('#gok', s.el); if (ok) ok.onclick = async () => {
      const name = $('#gn', s.el).value;
      try { await createGroup(name); const g = W.groups.find((x) => x.name.toLowerCase() === name.trim().toLowerCase()); if (g) sel.add(g.id); adding = false; draw(); } catch (e) { fail(e); }
    };
  };
  draw();
  s.q('.c').onclick = s.close;
  s.q('.o').onclick = async () => {
    const b = s.q('.o'); b.disabled = true;
    try { await setItem(t.id, [...sel], remark); toast(sel.size ? 'Disimpan ke Koleksi' : 'Dihapus dari Koleksi', 'ok'); s.close(); onDone && onDone(); } catch (e) { b.disabled = false; fail(e); }
  };
}

export function manageGroupsSheet(onDone) {
  const s = sheet({ title: 'Kelola Grup', body: '<div id="mg"></div>', foot: '<button class="btn ghost wide close">Tutup</button>', onClose: () => onDone && onDone() });
  let editing = null, adding = false;
  const draw = () => {
    $('#mg', s.el).innerHTML = `<div class="list">${W.groups.map((g) => `<div class="rowset"><span class="grow">${editing === g.id ? `<input id="en" maxlength="30" value="${esc(g.name)}" style="width:100%">` : esc(g.name)}</span>${g.is_default ? '<small class="mut">Default</small>' : editing === g.id ? `<button class="btn white sm" data-ok="${g.id}">Simpan</button>` : `<button class="btn ghost sm" data-ed="${g.id}">Ubah</button><button class="btn ghost sm" data-rm="${g.id}">Hapus</button>`}</div>`).join('')}</div>
    ${adding ? `<div class="field" style="margin-top:10px"><input id="gn" maxlength="30" placeholder="Nama grup"><button class="btn white" id="gok" style="margin-left:8px">Buat</button></div>` : `<button class="btn ghost wide" id="gnew" style="margin-top:10px">${ico('plus', 14)} Buat Grup Baru</button>`}`;
    s.qa('[data-ed]').forEach((b) => (b.onclick = () => { editing = b.dataset.ed; draw(); }));
    s.qa('[data-ok]').forEach((b) => (b.onclick = async () => { try { await renameGroup(b.dataset.ok, $('#en', s.el).value); editing = null; draw(); } catch (e) { fail(e); } }));
    s.qa('[data-rm]').forEach((b) => (b.onclick = () => confirmSheet({ title: 'Hapus grup?', body: '<p style="padding:6px 0">Token di grup ini akan dihapus dari grup tersebut (grup lain tidak berubah).</p>', ok: 'Hapus', onOk: async () => { try { await deleteGroup(b.dataset.rm); draw(); } catch (e) { fail(e); } } })));
    const nb = $('#gnew', s.el); if (nb) nb.onclick = () => { adding = true; draw(); };
    const ok = $('#gok', s.el); if (ok) ok.onclick = async () => { try { await createGroup($('#gn', s.el).value); adding = false; draw(); } catch (e) { fail(e); } };
  };
  draw(); s.q('.close').onclick = s.close;
}
