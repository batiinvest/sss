(() => {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const enabled = () => !reduced.matches && !document.hidden;
  const amounts = new Map();
  const nav = document.querySelector('.mobile-bottom-nav');
  if (nav && window.ResizeObserver) {
    const place = () => {
      const button = nav.querySelector('button.active');
      const icon = button?.firstElementChild;
      if (!icon?.offsetWidth) return;
      nav.style.setProperty('--tab-x', (button.offsetLeft + icon.offsetLeft) + 'px');
      nav.style.setProperty('--tab-y', (button.offsetTop + icon.offsetTop) + 'px');
      nav.classList.add('has-indicator');
    };
    const changes = new MutationObserver(place);
    const sizes = new ResizeObserver(place);
    for (const button of nav.querySelectorAll('button')) {
      changes.observe(button,{attributes:true,attributeFilter:['class','hidden']});
      sizes.observe(button);
    }
    place();
  }

  // Keep the final formatted text readable even while the old digits slide away.
  function roll(key, node, value) {
    const previous = amounts.get(key);
    if (!node || !Number.isFinite(value) || document.documentElement.classList.contains('mask-home')) {
      amounts.delete(key);
      return;
    }
    const text = node.textContent;
    amounts.set(key, {value, text});
    if (!previous || previous.text === text || !enabled() || !node.getClientRects().length) return;
    const parts = document.createDocumentFragment();
    const old = previous.text;
    for (let i=0; i<text.length; i++) {
      const before = old[i + old.length - text.length];
      if (!/\d/.test(text[i]) || before === text[i]) {
        parts.append(text[i]);
        continue;
      }
      const slot = document.createElement('span');
      slot.className = 'sss-digit ' + (value > previous.value ? 'digit-up' : 'digit-down');
      const next = document.createElement('i');
      next.textContent = text[i];
      const prior = document.createElement('i');
      prior.setAttribute('aria-hidden','true');
      prior.dataset.was = /\d/.test(before) ? before : '';
      slot.append(next,prior);
      parts.append(slot);
    }
    node.replaceChildren(parts);
    const last = node.firstChild;
    setTimeout(() => {
      if (node.firstChild === last && node.textContent === text) node.textContent = text;
    }, 560);
  }

  const plots = new WeakMap();
  function draw(box) {
    const svg = box.querySelector('.trend-plot svg,.viz-chart svg');
    if (!svg || !enabled() || !window.IntersectionObserver || !svg.animate) return;
    const previous = plots.get(box);
    previous?.observer.disconnect();
    const key = [...svg.querySelectorAll('path[fill="none"]')].map(p => p.getAttribute('d')).join('|');
    const tip = svg.querySelector('.viz-mine') ? null : svg.querySelector(':scope > circle:last-of-type');
    tip?.classList.add('sss-chart-tip');
    if (!key || previous?.played === key) return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      if (!svg.isConnected || plots.get(box)?.observer !== observer || !enabled()) return;
      plots.get(box).played = key;
      // Reveal the original paths together so missing dates and comparison lines stay aligned.
      svg.animate([{clipPath:'inset(-8px 100% -8px -8px)'},{clipPath:'inset(-8px)'}],
        {duration:740,easing:'cubic-bezier(.22,.76,.3,1)'});
      for (const shape of svg.querySelectorAll('path[fill^="url"]')) {
        shape.animate([{opacity:0},{opacity:1}],{delay:300,duration:440,fill:'backwards'});
      }
      if (tip) {
        tip.animate([{opacity:0},{opacity:1}],{delay:600,duration:180,fill:'backwards'});
      }
      const marker = svg.nextElementSibling;
      if (marker?.matches('i')) {
        const reveal = marker.animate([{opacity:0},{opacity:getComputedStyle(marker).opacity}],
          {delay:600,duration:180,fill:'backwards'});
        const stop = () => reveal.cancel();
        const input = marker.nextElementSibling;
        input?.addEventListener('input',stop,{once:true});
        input?.addEventListener('pointerdown',stop,{once:true});
      }
    });
    plots.set(box,{observer});
    observer.observe(svg);
  }
  window.SssMotion = {roll,draw};
})();
