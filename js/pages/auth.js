// auth.js — layar masuk/daftar + status "belum dikonfigurasi". Tidak ada saldo/kredensial yang disimpan di sini.
import { h, esc } from '../ui.js';
import { signIn, signUp, isConfigured } from '../api.js';

export function authScreen(onDone) {
  let mode = 'in', busy = false;
  const el = h(`<div class="page auth"><div class="auth-main"><div id="box"></div></div><div class="auth-foot">Simulasi trading — dana virtual, bukan uang sungguhan</div></div>`);
  const box = el.querySelector('#box');
  const draw = (msg = '', kind = 'err') => {
    // tab yang tidak aktif memakai id="sw" (selector lama dipertahankan untuk tes E2E)
    const tab = (m, l) => `<button type="button" ${mode === m ? 'class="on" aria-selected="true"' : 'id="sw"'} role="tab" data-mode="${m}">${l}</button>`;
    box.innerHTML = `<div class="auth-brand"><img class="auth-logo" src="assets/rift-logo.png" alt="RIFT" width="132" height="132"><h1>RIFT</h1></div>
    <div class="auth-card"><div class="auth-tabs" role="tablist">${tab('in', 'Masuk')}${tab('up', 'Daftar')}</div>
    <form id="f" novalidate><label class="lbl">Email</label><div class="field"><input id="em" type="email" autocomplete="email" required placeholder="nama@email.com"></div>
    <label class="lbl">Kata sandi</label><div class="field"><input id="pw" type="password" autocomplete="${mode === 'in' ? 'current-password' : 'new-password'}" minlength="8" required placeholder="Minimal 8 karakter"><button type="button" class="pwt" id="pwt" aria-label="Lihat kata sandi">Lihat</button></div>
    <div id="msg" role="alert" class="${kind === 'ok' ? 'up' : 'dn'}" style="min-height:20px;margin:10px 0;font-size:13px">${esc(msg)}</div>
    <button class="btn prim wide" id="go" type="submit">${mode === 'in' ? 'Masuk' : 'Daftar'}</button></form>
    ${mode === 'up' ? '<p class="hint">Akun baru mendapat modal awal 1.000 USDC virtual (satu kali per akun).</p>' : ''}</div>`;
    box.querySelector('#sw').onclick = () => { mode = mode === 'in' ? 'up' : 'in'; draw(); };
    box.querySelector('#pwt').onclick = (e) => { const i = box.querySelector('#pw'), show = i.type === 'password'; i.type = show ? 'text' : 'password'; e.currentTarget.textContent = show ? 'Tutup' : 'Lihat'; e.currentTarget.setAttribute('aria-label', show ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'); };
    box.querySelector('#f').onsubmit = async (e) => {
      e.preventDefault(); if (busy) return;
      const email = box.querySelector('#em').value.trim(), pw = box.querySelector('#pw').value;
      if (!/^\S+@\S+\.\S+$/.test(email)) return draw('Email tidak valid');
      if (pw.length < 8) return draw('Kata sandi minimal 8 karakter');
      busy = true; const b = box.querySelector('#go'); b.disabled = true; b.textContent = 'Memproses…';
      try {
        if (mode === 'up') { const r = await signUp(email, pw); if (!r.signedIn) { busy = false; mode = 'in'; return draw('Pendaftaran berhasil. Cek email untuk konfirmasi, lalu masuk.', 'ok'); } }
        else await signIn(email, pw);
        busy = false; onDone();
      } catch (err) { busy = false; draw(err.message || 'Gagal. Coba lagi.'); }
    };
  };
  draw();
  return el;
}

export function setupNeeded() {
  return h(`<div class="page" style="display:grid;place-items:center;padding:24px"><div style="max-width:380px;text-align:center">
    <div style="font-size:42px">🛠️</div><h1 style="font-size:20px">Backend belum dikonfigurasi</h1>
    <p class="mut" style="font-size:13px;line-height:1.5">Isi <code>supabaseUrl</code> dan <code>supabaseAnonKey</code> di <code>js/config.js</code> (hanya kunci publik/anon) setelah proyek Supabase RIFT dibuat dan migrasi diterapkan. Lihat <code>docs/RIFT.md</code>.</p></div></div>`);
}
export { isConfigured };
