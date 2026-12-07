// auth.js — layar masuk/daftar + status "belum dikonfigurasi". Tidak ada saldo/kredensial yang disimpan di sini.
import { h, esc } from '../ui.js';
import { signIn, signUp, isConfigured } from '../api.js';

export function authScreen(onDone) {
  let mode = 'in', busy = false;
  const el = h(`<div class="page" style="display:grid;place-items:center;padding:24px"><div style="width:100%;max-width:380px" id="box"></div></div>`);
  const box = el.querySelector('#box');
  const draw = (msg = '', kind = 'err') => {
    box.innerHTML = `<div style="text-align:center;margin-bottom:18px"><div style="font-size:42px">🐸</div><h1 style="margin:6px 0 2px;font-size:22px">RIFT</h1>
      <small class="mut">Simulasi trading — dana virtual, bukan uang sungguhan</small></div>
    <form id="f" novalidate><label class="lbl">Email</label><div class="field"><input id="em" type="email" autocomplete="email" required placeholder="nama@email.com"></div>
    <label class="lbl">Kata sandi</label><div class="field"><input id="pw" type="password" autocomplete="${mode === 'in' ? 'current-password' : 'new-password'}" minlength="8" required placeholder="Minimal 8 karakter"></div>
    <div id="msg" role="alert" class="${kind === 'ok' ? 'up' : 'dn'}" style="min-height:20px;margin:10px 0;font-size:13px">${esc(msg)}</div>
    <button class="btn lime wide" id="go" type="submit">${mode === 'in' ? 'Masuk' : 'Daftar & ambil 1.000 USDC simulasi'}</button></form>
    <button class="pill" id="sw" style="margin:14px auto 0;display:block">${mode === 'in' ? 'Belum punya akun? Daftar' : 'Sudah punya akun? Masuk'}</button>
    ${mode === 'up' ? '<p class="mut" style="font-size:12px;text-align:center;margin-top:10px">Saldo awal 1.000 USDC simulasi diberikan otomatis satu kali per akun.</p>' : ''}`;
    box.querySelector('#sw').onclick = () => { mode = mode === 'in' ? 'up' : 'in'; draw(); };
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
