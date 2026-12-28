/**
 * Pages: `html"<p>#{name}</p>"`. This finds where in a page every value stands, so that none of them can
 * become anything but text there. The checker reports places where it could, and the simulator puts the
 * page together.
 */
const RAW = new Set(['title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);
const ADDRESSES = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'data', 'poster', 'cite', 'background', 'manifest', 'ping', 'codebase', 'longdesc']);
/** Attributes for which `false` is a word like any other. */
const WORDS = new Set(['contenteditable', 'draggable', 'spellcheck', 'translate', 'autocapitalize', 'autocorrect', 'writingsuggestions']);
const SPACE = /[ \t\n\r\f]/, LETTER = /[A-Za-z]/;
const lower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** Reads on from `r.at`, and says where in the text the last attribute and its value began. */
function read(r, text) {
  let attribute = 0, value = 0;
  for (let i = 0; i < text.length;) {
    const c = text[i];
    const isTagEnd = () => c === '<' && text[i + 1] === '/' && lower(text.slice(i + 2, i + 2 + r.tag.length)) === r.tag && /^[ \t\n\r\f/>]/.test(text.slice(i + 2 + r.tag.length));
    let step = 1;
    if (c === '>' && ['tag name', 'tag', 'name', 'equals', 'bare'].includes(r.at)) r.at = r.tag === 'script' || r.tag === 'style' ? 'code' : RAW.has(r.tag) ? 'raw' : 'text';
    else switch (r.at) {
      case 'text': if (text.startsWith('<!--', i)) { r.at = 'comment'; step = 4; } else if (c === '<') r.at = 'open'; break;
      case 'raw': case 'code': if (r.tag !== 'plaintext' && isTagEnd()) { r.at = 'mark'; step = 2; } break;
      case 'comment': if (text.startsWith('-->', i)) { r.at = 'text'; step = 3; } break;
      case 'open':
        if ('/!?'.includes(c)) r.at = 'mark';
        else if (LETTER.test(c)) { r.tag = lower(c); r.at = 'tag name'; } else { r.at = 'text'; step = 0; } // `1 < 2`
        break;
      case 'mark': if (c === '>') r.at = 'text'; break;
      case 'tag name': if (SPACE.test(c) || c === '/') r.at = 'tag'; else r.tag += lower(c); break;
      case 'tag': if (!SPACE.test(c) && c !== '/') { attribute = text.slice(0, i).trimEnd().length; r.name = lower(c); r.at = 'name'; } break;
      case 'name':
        if (c === '=') r.at = 'equals';
        else if (c === '/') r.at = 'tag';
        else if (SPACE.test(c)) { if (!text.slice(i).trimStart().startsWith('=')) r.at = 'tag'; } else r.name += lower(c); // there can be spaces before the `=`
        break;
      case 'equals':
        if (SPACE.test(c)) break;
        Object.assign(r, { value: '', hasValue: false, at: c === '"' || c === "'" ? 'quoted' : 'bare', quote: c });
        value = i + 1;
        break;
      case 'bare': if (SPACE.test(c)) r.at = 'tag'; break;
      case 'quoted': if (c === r.quote) r.at = 'tag'; else r.value += c; break;
      default:
    }
    i += step;
  }
  return { attribute, value };
}

const isAddress = (r) => ADDRESSES.has(r.name) || (['animate', 'set'].includes(r.tag) && ['to', 'from', 'by', 'values'].includes(r.name));
/** Whether the start of an address settles what kind of address it is. */
const isSettled = (start) => /[:/?#]/.test(start);
/** Whether a script comes from where the text says, whatever follows. */
export function hasPlace(start) {
  const host = /^(?:https?:)?\/\/([^]*)$/.exec(start);
  return host ? host[1].indexOf('/') > 0 : /^\/[^/\\]/.test(start) || /^\.\/[^]/.test(start);
}

const isWritten = (part) => part.type === 'Str' && !part.inserted;

const known = new WeakMap();
/**
 * Where every value of a page stands. A text is `{ text }` there, with where in it the last attribute and its value begin.
 * @param {object[]} parts of the page, where a `Str` is written out and everything else is a value
 */
export function layoutOf(parts) {
  if (known.has(parts)) return known.get(parts);
  const r = { at: 'text', quote: '', tag: '', name: '', value: '', hasValue: false };
  const places = parts.map((part, i) => {
    if (isWritten(part)) return { text: part.value, ...read(r, part.value) };
    const next = parts[i + 1];
    const isIn = r.at === 'quoted';
    const place = {
      ...r, isIn, isAddress: isIn && isAddress(r), isWhole: isIn && !r.value && !r.hasValue && next && isWritten(next) && next.value.startsWith(r.quote),
      isOpen: isIn && isAddress(r) && !isSettled(r.value), isImage: r.tag === 'img' && r.name === 'src',
      isWord: /^(aria|data)-/.test(r.name) || WORDS.has(r.name),
    };
    r.hasValue = true;
    return place;
  });
  const ends = {
    text: null, open: 'ends with a `<`. As a string, that is `&lt;`', raw: `ends inside of \`<${r.tag}>\`, so \`</${r.tag}>\` is missing`, comment: 'ends inside of a comment, so `-->` is missing',
    quoted: `ends inside of \`${r.name}\`, so a \`${r.quote}\` is missing`,
  };
  const open = r.at === 'code' ? ends.raw : r.at in ends ? ends[r.at] : 'ends inside of a tag, so a `>` is missing';
  const out = { places, open };
  known.set(parts, out);
  return out;
}

/**
 * Why a value of this type cannot stand here, or null.
 * @param {(t: object) => string} say how a type is written
 * @param {{isHtml: Function, isNumber: Function, isNew: Function}} is what is known about types
 */
export function whyNotHere(p, type, say, is) {
  const name = type.name, inner = ['Option', 'List'].includes(name) ? type.args?.[0] : null;
  const holdsHtml = is.isHtml(type) || (inner && is.isHtml(inner));
  const noText = ['Map', 'Set', 'Result', 'Unit', 'Tuple', 'Function'];
  const hole = '#{...}';
  if (p.at === 'code') return p.tag === 'script'
    ? 'a value cannot stand in a `<script>`, where it could become a part of the program. `html.data("id", value)` puts it into the page for a script to read'
    : 'a value cannot stand in a `<style>`, where it could change the whole page. A class for each case can, or a number in `style="width: #{n}%"`';
  if (p.at === 'open' || p.at === 'tag name') return 'the name of a tag has to be written out';
  if (p.at === 'mark') return 'no value can stand in here';
  if (p.at === 'tag' || p.at === 'name') return 'attributes have to be written out: a value stands in their quotes. With `checked="#{is_done}"` a Bool says whether there is one, and an Option too';
  if (p.at === 'equals' || p.at === 'bare') return `this value needs quotes around it, as it could have a space in it: \`${p.name}="${hole}"\``;
  if (p.isIn) {
    if ((p.name.startsWith('on') && p.name.length > 2) || p.name.startsWith('hx-on')) return `\`${p.name}\` is a script, and a value could become a part of it. Put it into an attribute like \`data-id="${hole}"\`, where the script reads it`;
    if (p.name === 'srcdoc') return '`srcdoc` is a page of its own, and a value could be anything in there';
    if (p.name === 'style' && !is.isNumber(type)) return `only numbers can stand in \`style\`, as a string could change more than you mean, and this is ${say(type)}. A class for each case works`;
    if (holdsHtml) return '`Html` cannot stand in an attribute, only a string or a number';
    if (name === 'Option' && !p.isWhole) return `only a whole attribute can be missing, like in \`${p.name}="${hole}"\`. Say what stands here for \`None\`, with \`options.unwrap_or\``;
    if (name === 'Option' && ['Option', 'List', ...noText].includes(inner?.name)) return `${say(type)} is no text for a page`;
  }
  if (p.at === 'raw' && holdsHtml) return `in \`<${p.tag}>\` there are no other elements, so it takes a string and no \`Html\``;
  if (!(p.isIn && name === 'Option') && !(p.at === 'text' && holdsHtml)) {
    if (is.isNew(type) && p.at !== 'comment') return `a page would show this like \`${say({ name })}(...)\`. Take the value out: \`#{x.value}\``;
    if (name === 'Option') return 'say what stands in the page for `None`, with `match` or `options.unwrap_or`. Only an `Option[Html]` leaves nothing there';
    if (name === 'List') return `a page would show this like \`[1, 2]\`. Make ${say(type)} a string, or a List[Html] with \`lists.map\``;
    if (noText.includes(name) && name !== 'Tuple' && name !== 'Function' && name !== 'Set') return `${say(type)} is no text for a page`;
  }
  if (!p.isAddress) return null;
  const start = p.value.trimStart().toLowerCase();
  if ((p.tag === 'script' && ['src', 'href', 'xlink:href'].includes(p.name)) || (p.tag === 'base' && p.name === 'href')) {
    return hasPlace(start) ? null : `whoever chooses this address can run a script in the page. Write out where it is, like \`${p.name}="/assets/${hole}"\``;
  }
  const runs = /^(javascript|vbscript):/.test(start) || (start.startsWith('data:') && !start.startsWith('data:image/'));
  return runs ? `a value cannot stand in an address with \`${start.split(':')[0]}:\`, where it could become a part of a program` : null;
}

const SIGNS = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Text as it can stand between tags, and in the quotes of an attribute. */
export const escaped = (text) => text.replace(/[&<>"']/g, (c) => SIGNS[c]);

/** Whether nothing happens with an address but that a browser goes there. Without a scheme it is on the same site. A browser leaves out some characters before it looks. */
export function isHarmless(address, isImage = false) {
  const start = address.replace(/^[\0- ]+/, '').replace(/[\t\n\r]/g, '');
  const scheme = /^([^:/?#]*):/.exec(start)?.[1].toLowerCase();
  return scheme === undefined || ['http', 'https', 'mailto', 'tel', 'sms'].includes(scheme) || (isImage && start.toLowerCase().startsWith('data:image/'));
}

/**
 * The page, as a text. Every value is `{ html }` for a piece of a page, `{ text }`, or `{ is }` for one that says
 * whether its attribute is there: a Bool, or an Option with the `text` in it or null.
 */
export function pageOf({ places }, values) {
  let out = '', from = 0, start = 0, isGone = false, address = null, isImage = false;
  /** Takes an address back that could run something. */
  const look = () => { if (address !== null && !isHarmless(address, isImage)) { out = `${out.slice(0, start)}about:invalid#`; address = '#'; } };
  places.forEach((p, i) => {
    if (p.text !== undefined) {
      const text = isGone ? p.text.slice(1) : p.text;
      const cut = p.text.length - text.length;
      isGone = false;
      let end = 0;
      if (address !== null) {
        end = text.indexOf(places[i - 1].quote);
        const more = end < 0 ? text : text.slice(0, end);
        address += more;
        out += more;
        look();
        if (end < 0) return;
        address = null;
      }
      const begin = out.length - end - cut;
      [from, start] = [begin + p.attribute, begin + p.value];
      out += text.slice(end);
      return;
    }
    const v = values[i];
    if (v.html !== undefined) { out += v.html; return; }
    if (v.is !== undefined && p.isWhole && !(v.text === undefined && p.isWord)) {
      if (!v.is) { out = out.slice(0, from); isGone = true; } else if (v.text) out += p.isOpen && !isHarmless(v.text, p.isImage) ? 'about:invalid#' : escaped(v.text);
      return;
    }
    const text = v.text ?? String(v.is);
    if (!p.isOpen) { out += escaped(text); return; }
    if (address === null) { address = out.slice(start); isImage = p.isImage; }
    address += text;
    out += escaped(text);
    look();
  });
  return out;
}
