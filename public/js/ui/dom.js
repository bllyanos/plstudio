/**
 * Small DOM builder. Strings always become text nodes, so user input can never
 * turn into markup; there is no innerHTML anywhere in this app.
 */
export function h(tag, props, ...children) {
  const [, name, rest] = /^([a-z0-9-]+)(.*)$/i.exec(tag);
  const el = document.createElement(name);
  for (const m of rest.matchAll(/([.#])([\w-]+)/g)) m[1] === '.' ? el.classList.add(m[2]) : (el.id = m[2]);
  const isProps = props && typeof props === 'object' && !Array.isArray(props) && !(props instanceof Node);
  if (isProps) setProps(el, props);
  append(el, isProps || props === null ? children : [props, ...children]);
  return el;
}

function setProps(el, props) {
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || (value === false && !(key in el))) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'class') el.classList.add(...String(value).split(/\s+/).filter(Boolean));
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'vars') for (const [k, v] of Object.entries(value)) el.style.setProperty(k, v);
    else if (key in el && typeof value !== 'string') el[key] = value;
    else if (key === 'value') el.value = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export const fill = (el, ...children) => { el.replaceChildren(); append(el, children); return el; };
export const $ = (id) => document.getElementById(id);

/** Arrow-key navigation for a row of role=tab buttons. */
export function tabKeys(container) {
  container.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const tabs = [...container.querySelectorAll('[role=tab]')];
    const i = tabs.indexOf(document.activeElement);
    if (i === -1) return;
    const next = step ? tabs[(i + step + tabs.length) % tabs.length] : e.key === 'Home' ? tabs[0] : e.key === 'End' ? tabs.at(-1) : null;
    if (!next) return;
    e.preventDefault();
    next.focus();
    next.click();
  });
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
