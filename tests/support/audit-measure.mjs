// Measurements shared by the browser audits (tests/ui-audit.e2e.mjs for the student app, tests/admin-audit.e2e.mjs
// for the operator console). `measure` is passed to page.evaluate, so it must stay self-contained.
// Runs inside the page. Returns plain findings so the report can be compared before and after a change.
export function measure({minTarget, ownTarget, scrollers = ['#panel-scroll']}) {
  const visible = el => {
    if (!el.isConnected) return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) return false;
    // Content under an open modal dialog is inert.
    const modal = document.querySelector('dialog[open]');
    if (modal && !modal.contains(el)) return false;
    return !el.closest('[inert], [aria-hidden="true"]');
  };
  const parse = value => {
    const m = value.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return {r:parts[0], g:parts[1], b:parts[2], a:parts.length > 3 ? parts[3] : 1};
  };
  const blend = (top, bottom) => ({
    r:top.r * top.a + bottom.r * (1 - top.a), g:top.g * top.a + bottom.g * (1 - top.a),
    b:top.b * top.a + bottom.b * (1 - top.a), a:1
  });
  const background = el => {
    const layers = [];
    for (let node = el; node; node = node.parentElement) {
      const color = parse(getComputedStyle(node).backgroundColor);
      if (color && color.a > 0) {
        layers.push(color);
        if (color.a >= 1) break;
      }
    }
    let result = {r:255, g:255, b:255, a:1};
    if (document.documentElement.matches('[data-theme="dark"]') || matchMedia('(prefers-color-scheme: dark)').matches && !document.documentElement.matches('[data-theme="light"]')) {
      result = parse(getComputedStyle(document.body).backgroundColor) || parse(getComputedStyle(document.documentElement).backgroundColor) || result;
    }
    for (const layer of layers.reverse()) result = blend(layer, result);
    return result;
  };
  const luminance = ({r,g,b}) => {
    const channel = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
    return .2126 * channel(r) + .7152 * channel(g) + .0722 * channel(b);
  };
  const ratio = (a, b) => {
    const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
    return (x + .05) / (y + .05);
  };
  const label = el => {
    const id = el.id ? '#' + el.id : '';
    const cls = el.classList.length ? '.' + [...el.classList].slice(0,2).join('.') : '';
    const action = el.dataset?.action ? `[data-action=${el.dataset.action}]` : '';
    return el.tagName.toLowerCase() + id + cls + action;
  };
  const name = el => (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.textContent ||
    el.textContent || el.getAttribute('title') || el.labels?.[0]?.textContent || el.getAttribute('alt') || '').trim();

  const findings = {overflow:[], smallTargets:[], belowOwnTarget:[], contrast:[], unnamed:[]};
  if (document.documentElement.scrollWidth > innerWidth + 1) findings.overflow.push(`document ${document.documentElement.scrollWidth}>${innerWidth}`);
  for (const scroll of scrollers.flatMap(selector => [...document.querySelectorAll(selector)])) {
    if (visible(scroll) && scroll.scrollWidth > scroll.clientWidth + 1) findings.overflow.push(`${scrollers.length === 1 && scrollers[0] === '#panel-scroll' ? 'panel' : label(scroll)} ${scroll.scrollWidth}>${scroll.clientWidth}`);
  }
  for (const el of document.querySelectorAll('dialog[open] .sheet-body, dialog[open]')) {
    if (el.scrollWidth > el.clientWidth + 1) findings.overflow.push(`${label(el)} ${el.scrollWidth}>${el.clientWidth}`);
  }

  const controls = [...document.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"]')]
    .filter(el => visible(el) && !el.disabled && !(el.tagName === 'INPUT' && ['checkbox','radio'].includes(el.type) && el.closest('label')));
  for (const el of controls) {
    // Inline links inside running text are exempt from the target size criterion.
    if (el.tagName === 'A' && getComputedStyle(el).display === 'inline' && el.closest('p, li, dd')) continue;
    const target = el.tagName === 'INPUT' && el.closest('label') ? el.closest('label') : el;
    const rect = target.getBoundingClientRect();
    const size = `${Math.round(rect.width)}×${Math.round(rect.height)}`;
    if (rect.width < minTarget - .5 || rect.height < minTarget - .5) findings.smallTargets.push(`${label(el)} ${size}`);
    else if (rect.width < ownTarget - .5 || rect.height < ownTarget - .5) findings.belowOwnTarget.push(`${label(el)} ${size}`);
    if (!name(el)) findings.unnamed.push(label(el));
  }

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.textContent.trim()) continue;
    const el = node.parentElement;
    if (!el || seen.has(el) || el.closest('svg, script, style, .sr-only, option') || !visible(el)) continue;
    seen.add(el);
    const style = getComputedStyle(el);
    const fg = parse(style.color);
    if (!fg) continue;
    const bg = background(el);
    const contrast = ratio(blend(fg, bg), bg);
    const size = parseFloat(style.fontSize);
    const bold = Number(style.fontWeight) >= 700;
    const large = size >= 24 || bold && size >= 18.66;
    const required = large ? 3 : 4.5;
    // Placeholder-like disabled controls are exempt (WCAG 1.4.3 incidental text).
    if (el.closest('button:disabled')) continue;
    if (contrast < required) findings.contrast.push(`${label(el)} “${node.textContent.trim().slice(0,24)}” ${contrast.toFixed(2)}:1 < ${required}`);
  }
  return findings;
}

export async function focusVisible(page, tabs = 6) {
  // Tab to the first few controls and verify an outline or box-shadow is drawn on each.
  const missing = [];
  await page.locator('body').click({position:{x:2,y:2}}).catch(()=>{});
  for (let i=0; i<tabs; i++) {
    await page.keyboard.press('Tab');
    const result = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const outlined = node => { const style = getComputedStyle(node); return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0; };
      // A text field may hand its indicator to its own field wrapper (.route-field:focus-within draws the ring).
      const wrapper = el.matches('input, textarea') ? el.closest('form, label') : null;
      const drawn = outlined(el) || getComputedStyle(el).boxShadow !== 'none' || Boolean(wrapper && wrapper.matches(':focus-within') && outlined(wrapper));
      return drawn ? null : (el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.dataset.action ? `[${el.dataset.action}]` : ''));
    });
    if (result) missing.push(result);
  }
  return missing;
}
