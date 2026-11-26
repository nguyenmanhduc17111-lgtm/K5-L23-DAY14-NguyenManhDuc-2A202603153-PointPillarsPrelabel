// ==UserScript==
// @name         CVAT 3D - chế độ màu point cloud (Day 14)
// @namespace    k5-day14
// @version      1.3
// @description  Thêm nút đổi màu point cloud (gốc / độ cao / mix / sáng / làm tối mặt đường) dưới mục Appearance của CVAT 3D. Chỉ đổi màu hiển thị trong trình duyệt, không đổi tọa độ, không đổi nhãn.
// @match        http://localhost:8080/*
// @match        http://127.0.0.1:8080/*
// @run-at       document-start
// @grant        none
// @sandbox      raw
// @inject-into  page
// ==/UserScript==

// Tampermonkey (Manifest V3) có thể chạy userscript trong "thế giới" riêng, khi đó việc
// chặn XMLHttpRequest không tác động tới CVAT. Vì vậy toàn bộ mã được chèn vào chính trang
// bằng thẻ <script> (CVAT local không đặt CSP nên được phép).
function d14Main() {
  'use strict';
  if (window.__d14ColorLoaded) return;
  window.__d14ColorLoaded = true;

  const KEY = 'd14PointColor';
  const DEFAULT = { mode: 'orig', groundDim: false, hMax: 3.0, gamma: 0.6 };
  const load = () => { try { return Object.assign({}, DEFAULT, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { return Object.assign({}, DEFAULT); } };
  const save = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* bỏ qua */ } };
  const S = load();
  console.info('[d14-color] đã nạp userscript, chế độ =', JSON.stringify(S));

  // ------------------------------------------------------------ tô màu
  const STOPS = [0, 0.15, 0.35, 0.55, 0.75, 1];
  const COLS = [[48, 18, 59], [40, 120, 240], [30, 220, 150], [200, 240, 50], [250, 150, 30], [200, 20, 20]];
  function cmap(t) {
    t = Math.max(0, Math.min(1, t));
    let i = 1; while (i < STOPS.length - 1 && t > STOPS[i]) i++;
    const a = (t - STOPS[i - 1]) / (STOPS[i] - STOPS[i - 1]);
    return [0, 1, 2].map((c) => COLS[i - 1][c] + a * (COLS[i][c] - COLS[i - 1][c]));
  }

  // Sửa màu một file PCD binary (x y z rgb ...) nằm tại bytes[off .. off+len) ngay tại chỗ.
  function recolorPcd(bytes, off, len) {
    const headMax = Math.min(len, 4096);
    let head = '';
    for (let i = 0; i < headMax; i++) head += String.fromCharCode(bytes[off + i]);
    const end = head.indexOf('DATA binary\n');
    if (end < 0) return false;
    const lines = head.slice(0, end).split('\n');
    const get = (k) => (lines.find((l) => l.startsWith(k + ' ')) || '').split(' ').slice(1);
    const fields = get('FIELDS'), sizes = get('SIZE').map(Number), counts = get('COUNT').map(Number);
    const n = Number(get('POINTS')[0]);
    if (!fields.length || !n) return false;
    const fo = {}; let stride = 0;
    fields.forEach((f, i) => { fo[f] = stride; stride += sizes[i] * (counts[i] || 1); });
    if (fo.rgb === undefined || fo.z === undefined) return false;
    const base = off + end + 'DATA binary\n'.length;
    if (base + n * stride > off + len) return false;
    const dv = new DataView(bytes.buffer, bytes.byteOffset);

    const z = new Float32Array(n), inten = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const p = base + i * stride;
      const x = dv.getFloat32(p + fo.x, true), y = dv.getFloat32(p + fo.y, true);
      z[i] = dv.getFloat32(p + fo.z, true);
      const c = dv.getUint32(p + fo.rgb, true);
      const g = Math.max((c >> 16) & 255, (c >> 8) & 255, c & 255);
      inten[i] = Math.max(0, Math.min(1, (g - 40) / 215)); // ngược lại intensity_gray của lab
      if (Math.hypot(x, y) >= 25) z[i] = NaN; // chỉ dùng điểm gần để ước lượng mặt đường
    }
    const near = Array.from(z).filter((v) => !Number.isNaN(v)).sort((a, b) => a - b);
    const ground = near.length > 100 ? near[Math.floor(near.length * 0.05)] : 0;

    for (let i = 0; i < n; i++) {
      const p = base + i * stride;
      const h = dv.getFloat32(p + fo.z, true) - ground;
      const lum = Math.pow(inten[i], S.gamma);
      let rgb;
      if (S.mode === 'bright') { const g = 70 + 185 * lum; rgb = [g, g, g]; }
      else if (S.mode === 'orig') { const c = dv.getUint32(p + fo.rgb, true); rgb = [(c >> 16) & 255, (c >> 8) & 255, c & 255]; }
      else {
        rgb = cmap(h / S.hMax);
        if (S.mode === 'mix') rgb = rgb.map((v) => v * (0.55 + 0.45 * lum));
      }
      if (S.groundDim && Math.abs(h) < 0.15) rgb = rgb.map((v) => v * 0.45);
      const [r, g, b] = rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))));
      dv.setUint32(p + fo.rgb, ((r << 16) | (g << 8) | b) >>> 0, true);
    }
    return true;
  }

  // Duyệt zip chunk của CVAT (file lưu không nén) và tô màu từng .pcd. Trả về bản sao đã sửa.
  function patchChunk(buf) {
    const bytes = new Uint8Array(buf.slice(0));
    const dv = new DataView(bytes.buffer);
    let p = 0, done = 0;
    while (p + 30 <= bytes.length && dv.getUint32(p, true) === 0x04034b50) {
      const method = dv.getUint16(p + 8, true);
      const csize = dv.getUint32(p + 18, true);
      const nlen = dv.getUint16(p + 26, true), xlen = dv.getUint16(p + 28, true);
      let name = ''; for (let i = 0; i < nlen; i++) name += String.fromCharCode(bytes[p + 30 + i]);
      const data = p + 30 + nlen + xlen;
      if (method === 0 && /\.pcd$/i.test(name) && recolorPcd(bytes, data, csize)) done++;
      p = data + csize;
    }
    if (!done) console.warn('[d14-color] chunk không có .pcd nào sửa được');
    if (done) console.info(`[d14-color] chế độ ${S.mode}${S.groundDim ? '+tối mặt đường' : ''}: đã tô ${done} frame`);
    return done ? bytes.buffer : buf;
  }

  const isChunkUrl = (u) => /\/api\/(jobs|tasks)\/\d+\/data/.test(u) && /type=chunk/.test(u);
  const active = () => S.mode !== 'orig' || S.groundDim;

  // ------------------------------------------------------------ chặn XHR (axios)
  const XO = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__d14url = String(url);
    return XO.apply(this, arguments);
  };
  const desc = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'response');
  Object.defineProperty(XMLHttpRequest.prototype, 'response', {
    configurable: true,
    get() {
      const r = desc.get.call(this);
      if (this.__d14url && isChunkUrl(this.__d14url) && this.readyState === 4 && !this.__d14seen) {
        this.__d14seen = true;
        console.info('[d14-color] thấy chunk', this.__d14url, r instanceof ArrayBuffer ? `${r.byteLength} byte` : typeof r);
      }
      if (!active() || !this.__d14url || !isChunkUrl(this.__d14url) || !(r instanceof ArrayBuffer) || this.readyState !== 4) return r;
      if (!this.__d14patched) {
        try { this.__d14patched = patchChunk(r); } catch (e) { console.warn('[d14-color] lỗi', e); this.__d14patched = r; }
      }
      return this.__d14patched;
    },
  });

  // ------------------------------------------------------------ chặn fetch (phòng khi axios dùng fetch)
  const F = window.fetch;
  window.fetch = async function (input, init) {
    const res = await F.apply(this, arguments);
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (!active() || !isChunkUrl(url) || !res.ok) return res;
    const buf = patchChunk(await res.clone().arrayBuffer());
    return new Response(buf, { status: res.status, statusText: res.statusText, headers: res.headers });
  };

  // ------------------------------------------------------------ chặn Web Worker tải chunk (CVAT 2.7x)
  // CVAT gửi {url, config:{params:{type:'chunk'}}, id} cho worker; worker fetch rồi trả {responseData, id}.
  const W = window.Worker;
  function PatchedWorker(url, opts) {
    const w = new W(url, opts);
    const pending = new Set();
    const post = w.postMessage.bind(w);
    w.postMessage = function (msg) {
      try {
        const p = msg && msg.config && msg.config.params;
        if (msg && msg.id !== undefined && p && p.type === 'chunk' && /\/data$/.test(String(msg.url))) pending.add(msg.id);
      } catch (e) { /* bỏ qua */ }
      return post.apply(w, arguments);
    };
    // Listener đăng ký đầu tiên nên chạy trước handler của CVAT; sửa ev.data tại chỗ.
    w.addEventListener('message', (ev) => {
      const d = ev.data;
      if (!d || !pending.has(d.id)) return;
      pending.delete(d.id);
      console.info('[d14-color] thấy chunk (worker)', d.responseData instanceof ArrayBuffer ? `${d.responseData.byteLength} byte` : typeof d.responseData);
      if (!active() || !d.isSuccess || !(d.responseData instanceof ArrayBuffer)) return;
      try {
        const nd = Object.assign({}, d, { responseData: patchChunk(d.responseData) });
        Object.defineProperty(ev, 'data', { value: nd, configurable: true });
      } catch (e) { console.warn('[d14-color] lỗi', e); }
    });
    return w;
  }
  PatchedWorker.prototype = W.prototype;
  window.Worker = PatchedWorker;

  // ------------------------------------------------------------ nút bấm dưới Appearance
  const MODES = [['orig', 'Gốc'], ['height', 'Độ cao'], ['mix', 'Mix'], ['bright', 'Sáng']];
  function buildPanel() {
    const box = document.createElement('div');
    box.id = 'd14-color-panel';
    box.style.cssText = 'margin:8px 0 4px;padding:6px 8px;border:1px solid #d9d9d9;border-radius:4px;background:#fafafa;font-size:13px';
    const btn = (label, on, fn) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.style.cssText = `margin:2px;padding:2px 8px;border:1px solid ${on ? '#1890ff' : '#d9d9d9'};border-radius:3px;background:${on ? '#e6f4ff' : '#fff'};color:${on ? '#1890ff' : '#333'};cursor:pointer`;
      b.onclick = fn; return b;
    };
    const apply = () => { save(S); location.reload(); };
    const t = document.createElement('div'); t.textContent = 'Màu point cloud (D14)'; t.style.color = '#888'; box.appendChild(t);
    MODES.forEach(([m, label]) => box.appendChild(btn(label, S.mode === m, () => { S.mode = m; apply(); })));
    box.appendChild(btn('Tối mặt đường', S.groundDim, () => { S.groundDim = !S.groundDim; apply(); }));
    const note = document.createElement('div'); note.textContent = 'Bấm sẽ tải lại trang (nhãn đã Save không mất).'; note.style.cssText = 'color:#aaa;font-size:11px';
    box.appendChild(note);
    return box;
  }
  function mount() {
    if (document.getElementById('d14-color-panel')) return;
    const header = Array.from(document.querySelectorAll('.ant-collapse-header, .ant-collapse-header-text'))
      .find((el) => el.textContent.trim() === 'Appearance');
    if (!header) return;
    const item = header.closest('.ant-collapse-item');
    const content = item && item.querySelector('.ant-collapse-content-box');
    if (content) content.appendChild(buildPanel());
  }
  const start = () => new MutationObserver(mount).observe(document.body, { childList: true, subtree: true });
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
}

(function inject() {
  const s = document.createElement('script');
  s.textContent = '(' + d14Main.toString() + ')();';
  (document.head || document.documentElement).appendChild(s);
  s.remove();
})();
