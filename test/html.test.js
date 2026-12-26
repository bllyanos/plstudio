import test from 'node:test';
import assert from 'node:assert/strict';
import { fails, prints } from './helpers.js';
import { parse } from '../public/js/core/parser.js';
import { printProgram } from '../public/js/core/printer.js';
import { compile, run } from '../public/js/core/engine.js';
import { escaped, hasPlace, isHarmless, layoutOf } from '../public/js/core/html.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { tokenize } from '../public/js/core/lexer.js';
import { normalizeConfig } from '../public/js/core/schema.js';
import { markdownSpec } from '../public/js/core/spec.js';

/** `html"<p>#{name}</p>"`: a piece of a page, in which a value is only ever text. */
const cfg = normalizeConfig({ ...LIBRARY_DESIGN, services: 'built' });
const main = (body) => `import html\nimport io\nimport lists\nfn main() do\n${body}\nend\n`;

/** What stands in a page, and what is wrong with it. */
const PAGES = [
  ["<p>#{text} #{1}</p><a title='#{text}' href='/a/#{text}'>#{page}#{[page]}#{Some(page)}</a><!--#{text}--><title>#{text}</title>", ""],
  ["<input checked='#{true}' value='#{Some(text)}'><p style='width: #{1}px' data-a='#{text}' aria-hidden='#{false}'>", ""],
  ["<script src='/assets/#{text}.js'></script><script src='https://a.b/#{text}'></script><img src='data:image/png;base64,#{text}'>", ""],
  ["<style>a > b { }</style><script>if (a < b) { x = '<p' }</script>", ""],
  ["<script>x = '#{text}'</script>", "a value cannot stand in a `<script>`"],
  ["<SCRIPT type='a'>#{page}</script>", "a value cannot stand in a `<script>`"],
  ["<style>#{text}</style>", "a value cannot stand in a `<style>`"],
  ["<#{text}>", "the name of a tag has to be written out"],
  ["<h#{1}>", "the name of a tag has to be written out"],
  ["</#{text}>", "no value can stand in here"],
  ["<p #{text}>", "attributes have to be written out"],
  ["<p a#{text}='b'>", "attributes have to be written out"],
  ["<p a='b'#{text}>", "attributes have to be written out"],
  ["<p id=#{text}>", "this value needs quotes around it, as it could have a space in it: `id="],
  ["<p id=a#{text}>", "this value needs quotes"],
  ["<p id = #{text}>", "this value needs quotes"],
  ["<p onclick='f(#{1})'>", "`onclick` is a script"],
  ["<p OnClick='#{text}'>", "`onclick` is a script"],
  ["<iframe srcdoc='#{text}'></iframe>", "`srcdoc` is a page of its own"],
  ["<p style='#{text}'>", "only numbers can stand in `style`"],
  ["<p id='#{page}'>", "`Html` cannot stand in an attribute"],
  ["<p id='#{[page]}'>", "`Html` cannot stand in an attribute"],
  ["<p id='a#{Some(text)}'>", "only a whole attribute can be missing"],
  ["<title>#{page}</title>", "in `<title>` there are no other elements"],
  ["#{Some(text)}", "say what stands in the page for `None`"],
  ["#{[text]}", "a page would show this like `[1, 2]`. Make List[String] a text"],
  ["#{{text: 1}}", "Map[String, Int] is no text for a page"],
  ["#{Id(1)}", "a page would show this like `Id(...)`"],
  ["<a href='javascript:#{text}'>", "a value cannot stand in an address with `javascript:`"],
  ["<iframe src=' data:text/html,#{text}'></iframe>", "a value cannot stand in an address with `data:`"],
  ["<script src='#{text}'></script>", "whoever chooses this address can run a script"],
  ["<script src='/#{text}'></script>", "whoever chooses this address"],
  ["<base href='https://#{text}/'>", "whoever chooses this address"],
  ["<p", "this HTML ends inside of a tag"],
  ["<p id='a>", "this HTML ends inside of `id`, so a `'` is missing"],
  ["a <", "this HTML ends with a `<`"],
  ["<!-- a", "this HTML ends inside of a comment"],
  ["<title>a", "this HTML ends inside of `<title>`, so `</title>` is missing"],
  ["<script>'</scripts>'", "this HTML ends inside of `<script>`"],
  ["#{nobody}", "`nobody`"],
];

test('a value only stands in a page where it is text', () => {
  for (const [page, message] of PAGES) {
    const code = `import html\nimport io\nnewtype Id = Int\nfn f(text: String, page: Html) Html, do: html"${page}"\nfn main(), do: io.print(f("", html""), Id(1))\n`;
    const { errors } = compile(code, cfg);
    if (message) assert.ok(errors.length === 1 && errors[0].message.includes(message), `${page}\n  gives: ${errors.map((e) => e.message).join('\n         ')}\n  wants: ${message}`);
    else assert.deepEqual(errors.map((e) => e.message), [], page);
  }
});

test('the reader knows where in a page it is', () => {
  const at = (text) => { const { places: [, p] } = layoutOf([{ type: 'Str', value: text }, { type: 'Num' }]); return [p.at, p.tag, p.name]; };
  const is = (text, ...where) => assert.deepEqual(at(text), where, text);
  is('<p>a < b <', 'open', 'p', '');
  is('<!doctype html><P>', 'text', 'p', '');
  is('<!-- <a href="', 'comment', '', '');
  is('<!-- --><Title>a <b> </titles>', 'raw', 'title', '');
  is('<script>if (a < b) "</div>"', 'code', 'script', '');
  is('<script>1</SCRIPT >', 'text', 'script', '');
  is("<a href = '", 'quoted', 'a', 'href');
  is('<a HREF="/" hidden class="a>b', 'quoted', 'a', 'class');
  is('<a href=/x', 'bare', 'a', 'href');
  is('<a href=', 'equals', 'a', 'href');
  is('<br/><img src="x"/', 'tag', 'img', 'src');
  is('<input checked><b', 'tag name', 'b', 'checked');
  is('</p', 'mark', '', '');
  for (const ok of ['/assets/', 'https://cdn.example.com/', '//cdn.example.com/x', './a']) assert.ok(hasPlace(ok), ok);
  for (const not of ['', '/', '//', 'https://', 'https://cdn', 'https:///', '/\\', 'a', './']) assert.ok(!hasPlace(not), not);
});

test('addresses that run something are known', () => {
  for (const ok of ['', '/a', 'a', 'a/b:c', '?a=b:c', '#a:b', 'https://a.b', 'HTTP://a', 'mailto:a@b', 'tel:+1', '//a.b', 'a b/c:']) assert.ok(isHarmless(ok), ok);
  for (const not of ['javascript:a', 'JavaScript:a', ' \u0001javascript:a', 'java\nscript:a', 'java\tscript\r:a', 'vbscript:a', 'data:text/html,a', 'data:image/png,a', ':', 'ftp://a', 'x:/a']) assert.ok(!isHarmless(not), not);
  assert.ok(isHarmless('data:image/png;base64,a', true) && !isHarmless('data:text/html,a', true));
  assert.equal(escaped('<b class="a">Tom & \'Jerry\' \u732b</b>'), '&lt;b class=&quot;a&quot;&gt;Tom &amp; &#39;Jerry&#39; \u732b&lt;/b&gt;');
});

test('pages are put together', () => {
  prints(cfg, main(`  name = "<b>\\"x\\"&"
  io.print(html"<p title=\\"#{name}\\">#{name}#{1}</p>".value)
  rows = ["a", "b"] |> lists.map(x -> html"<li>#{x}</li>")
  io.print(html"<ul>#{rows}#{Some(html"!")}</ul>")
  for (flag, some) in [(true, Some("a b")), (false, None)] do
    io.print(html"""
      <input checked="#{flag}" value='#{some}' aria-hidden="#{flag}" data-x="#{some}">
      """.value)
  end
  for at in ["javascript:a", "/a", "java"] do
    io.print(html"<a href='#{at}'><a href='#{at}script:x' id='b'><a href='ja#{at}b#{at}' hidden='#{false}'><a href='#{Some(at)}'>".value)
  end
  io.print(html.data("a\\"b", ["</script>"]).value)`),
  '<p title="&lt;b&gt;&quot;x&quot;&amp;">&lt;b&gt;&quot;x&quot;&amp;1</p>', 'Html("<ul><li>a</li><li>b</li>!</ul>")',
  '<input checked="" value=\'a b\' aria-hidden="true" data-x="a b">', '<input aria-hidden="false">',
  "<a href='about:invalid#'><a href='about:invalid#script:x' id='b'><a href='about:invalid#bjavascript:a'><a href='about:invalid#'>",
  "<a href='/a'><a href='/ascript:x' id='b'><a href='ja/ab/a'><a href='/a'>", "<a href='java'><a href='about:invalid#' id='b'><a href='jajavabjava'><a href='java'>",
  '<script type="application/json" id="a&quot;b">["\\u003c/script>"]</script>');
});

test('a page is a literal like others', () => {
  const bad = (body, message, phase = 'syntax') => fails(cfg, main(body), phase, message);
  bad('  x = html"a', /unterminated HTML/);
  bad('  x = html"\\d"', /there is no escape `\\d`/);
  bad('  x = html"a#{}"', /nothing to insert here/);
  bad('  match 1 do\n    html"a" -> 1\n  end', /a page cannot be a pattern/);
  bad('  x: Html = "<b>"\n  io.print(x)', /`x` expects Html, got String\. Write a page as `html"\.\.\."`/, 'check');
  const code = 'fn f(name: String) Html do\n  html"<a title=\\"#{name}\\">#{"b"}</a>"\nend\n';
  assert.equal(printProgram(parse(code, cfg), cfg).trim(), code.trim());
  const [token] = tokenize(code, cfg).filter((t) => t.type === 'html');
  assert.deepEqual(token.holes.map(([a, b]) => token.value.slice(a, b)), ['#{name}', '#{"b"}']);
});

test('only a design that asks for it has pages', () => {
  const { htmlText, ...old } = cfg;
  assert.equal(normalizeConfig(old).htmlText, 'none');
  assert.ok(run(main('  io.print(html"a")'), { ...cfg, htmlText: 'none' }).error);
  assert.match(markdownSpec(cfg), /`html"\.\.\."` and `html"""\.\.\."""` are a piece of a page/);
  assert.doesNotMatch(markdownSpec({ ...cfg, htmlText: 'none' }), /are a piece of a page/);
});
