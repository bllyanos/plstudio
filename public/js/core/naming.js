/** Splits camelCase into words and joins them the way the language spells identifiers. */
export function convertName(name, naming) {
  if (naming === 'camel' || !/^[a-z].*[A-Z]/.test(name)) return name; // type names keep their case
  const sep = naming === 'snake' ? '_' : '-';
  return name.replace(/([a-z0-9])([A-Z])/g, (_, a, b) => `${a}${sep}${b.toLowerCase()}`);
}

/** Builtins are matched by letters only, so forEach, for_each and for-each are the same function. */
export const canonicalName = (name) => name.replace(/[_-]/g, '').toLowerCase();

/** Collects the visibility of functions and fields so call sites can be spelled like their declaration. */
export function functionVisibility(program) {
  const vis = new Map();
  for (const node of program.body) {
    if (node.type === 'Fn') vis.set(node.name, node.vis);
    for (const m of node.methods ?? []) vis.set(m.name, m.vis);
    for (const f of [...(node.fields ?? []), ...(node.variants ?? []).flatMap((v) => v.fields)]) if (f.vis) vis.set(`.${f.name}`, f.vis);
  }
  return vis;
}

/** A field wherever it is used. Where names show who can see them, it is spelled like its declaration. */
export const fieldName = (name, vis, cfg) => functionName(name, vis.get(`.${name}`) ?? null, cfg);

export function functionName(name, visibility, cfg) {
  const spelled = convertName(name, cfg.naming);
  if (cfg.visibility === 'capitalized' && visibility === 'pub') return spelled[0].toUpperCase() + spelled.slice(1);
  if (cfg.visibility === 'underscore' && visibility === 'priv') return `_${spelled}`;
  return spelled;
}

/** Whether other modules can use a name. */
export function isPublic(name, vis, cfg) {
  if (cfg.visibility === 'capitalized') return /^\p{Lu}/u.test(name);
  if (cfg.visibility === 'underscore') return !name.startsWith('_');
  return vis === 'pub';
}

/** The modifier written before a declaration, if this language uses one. */
export function visibilityModifier(visibility, cfg) {
  if (cfg.visibility === 'pub_keyword') return visibility === 'pub' ? 'pub' : '';
  if (cfg.visibility === 'access_modifiers') return visibility === 'pub' ? 'public' : visibility === 'priv' ? 'private' : '';
  return '';
}
