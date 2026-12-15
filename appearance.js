(() => {
  'use strict';
  const system = matchMedia('(prefers-color-scheme: dark)');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const modes = {auto:'기기 설정', dark:'다크 모드', light:'라이트 모드'};
  const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const save = (key,value) => { try { localStorage.setItem(key,value); } catch {} };
  let mode = read('sss.mode'), hidden = read('sss.hideHome')==='1';
  if (!Object.keys(modes).includes(mode)) mode='auto';
  function apply(doc) {
    if (!doc?.documentElement) return;
    doc.documentElement.classList.toggle('sss-dark',mode==='dark'||(mode==='auto' && system.matches));
    doc.documentElement.classList.toggle('mask-home',hidden);
    doc.querySelectorAll('[data-mode]').forEach(b=>{
      const value=b.querySelector('[data-mode-value]');
      if(value)value.textContent=modes[mode];
      else b.textContent='화면 · '+modes[mode];
      b.onclick=()=>{
        mode=({auto:'dark',dark:'light',light:'auto'})[mode];
        save('sss.mode',mode);
        update();
      };
    });
    doc.querySelectorAll('[data-mask]').forEach(b=>{
      const label=hidden?'홈 금액 보기':'홈 금액 숨기기';
      if (b.getAttribute('role')==='switch') {
        b.setAttribute('aria-checked',String(hidden));
      } else if (!b.classList.contains('eye-toggle')) b.textContent=label;
      b.title=label;
      b.setAttribute('aria-label',b.getAttribute('role')==='switch'?'홈 금액 숨기기':label);
      b.onclick=()=>{
        hidden=!hidden;
        save('sss.hideHome',hidden?'1':'0');
        update();
      };
    });
  }
  function update() {
    apply(document);
    try { apply(document.getElementById('page-frame')?.contentDocument); } catch {}
  }
  function attach(doc) {
    if (!doc?.head) return;
    if (!doc.getElementById('appearance')) doc.head.append(document.getElementById('appearance').cloneNode());
    apply(doc);
  }
  // Keep the final value in the document for screen readers and copying.
  function rates(root) {
    if (reduce.matches || !root?.querySelectorAll) return;
    root.querySelectorAll('.profit-rate,.portfolio-return,.own-price strong').forEach(el=>{
      const value=el.textContent.trim();
      const m=value.match(/^([+-]?)(\d+)(\.\d+)?%$/);
      if (!m || +m[2]>10000 || !el.animate || el.hasAttribute('data-rolling')) return;
      const number=parseFloat(value);
      if (!number) return;
      el.dataset.rolling=value;
      const start=performance.now();
      function tick(now) {
        const t=Math.min(1,Math.max(0,(now-start)/340));
        if (t===1 || !el.isConnected || reduce.matches || el.textContent.trim()!==value) {
          delete el.dataset.rolling;
          return;
        }
        el.dataset.rolling=m[1]+(Math.abs(number)*(1-(1-t)**3)).toFixed(m[3]?m[3].length-1:0)+'%';
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });
  }
  window.SssDisplay={attach,rates,home(box){apply(box.ownerDocument);rates(box);}};
  apply(document);
  document.addEventListener('DOMContentLoaded',update,{once:true});
  system.addEventListener?.('change',update);
  window.addEventListener('storage',e=>{
    if (e.key==='sss.mode' || e.key==='sss.hideHome' || !e.key) {
      mode=read('sss.mode')||'auto';
      hidden=read('sss.hideHome')==='1';
      update();
    }
  });
})();
