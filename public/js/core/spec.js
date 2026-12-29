import { CHOICE_FIELDS, STEPS, applies, labelOf, meaningOf } from './schema.js';
import { fileName, samplesFor } from './programs.js';
import { filesOf } from './modules.js';
import { lockFile, manifestFile } from './packages.js';
import { generateCode } from './engine.js';
import { grammarText } from './grammar.js';
import { fixedRules, standardLibrary } from './rules.js';
import { cousins, insights, recommendedStack, roadmap, scorecard } from './analysis.js';

const cell = (s) => String(s).replaceAll('|', '\\|').replace(/([<>*_`[\]])/g, '\\$1');

/** A fence longer than any run of backticks inside, so the block cannot be broken out of. */
function fence(code, lang) {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = '`'.repeat(Math.max(3, longest + 1));
  return `${ticks}${lang}\n${code.trimEnd()}\n${ticks}`;
}

/** One table with every decision that exists in this design, from the given wizard steps. */
const table = (cfg, ...ids) => {
  const fields = ids.flatMap((id) => STEPS.find((s) => s.id === id).fields).filter((f) => f.options && applies(f.key, cfg));
  return ['| Decision | Choice | What it means |', '| --- | --- | --- |', ...fields.map((f) => `| ${cell(f.label)} | ${cell(labelOf(f.key, cfg))} | ${cell(meaningOf(f.key, cfg))} |`)].join('\n');
};

/** Text from the library is Markdown already. In a table it stands in one line, without its examples. */
const inLine = (s) => s.replace(/^```[\s\S]*?^```$/gm, '').replace(/\s+/g, ' ').trim().replaceAll('|', '\\|');

/** One subject of the library: what it is for, its types, and its functions. */
function librarySection(g, cfg) {
  const isOwn = g.about !== undefined;
  const rows = g.rows.map((r) => `| ${r.text.split('\n').map((t) => `\`${t.replaceAll('|', '\\|')}\``).join('<br>')} | ${isOwn ? inLine(r.about) : cell(r.about)} |`);
  return [
    `### ${g.title}${g.pack ? ` (package \`${g.pack}\`)` : ''}`,
    g.about,
    ...(g.types ?? []).flatMap((t) => [fence(t.text, cfg.ext), t.about]),
    rows.length && `| Function | What it does |\n| --- | --- |\n${rows.join('\n')}`,
  ].filter(Boolean).join('\n\n');
}

export function markdownSpec(cfg, code = {}) {
  const scores = scorecard(cfg).map((s) => `| ${s.label}${s.inverted ? ' (lower is easier)' : ''} | ${s.score} / 100 |`).join('\n');
  const notes = insights(cfg).map((n) => `- **${{ warn: 'Warning', info: 'Note', good: 'Synergy' }[n.level]}: ${cell(n.title)}.** ${cell(n.text)}`).join('\n');
  return `# ${cell(cfg.name)} Language Specification

Files end in \`.${cfg.ext}\`.${cfg.command ? ` The command is \`${cfg.command}\`.` : ''} Generated with PL Studio.

## 1. Core Identity

${table(cfg, 'identity')}

## 2. Syntax & Grammar

${table(cfg, 'syntax')}

## 3. Variables, Types & Values

${table(cfg, 'variables', 'types', 'values')}

## 4. Functions, Control Flow & Data

${table(cfg, 'functions', 'control', 'iteration', 'data', 'collections')}

## 5. Memory, Errors & Concurrency

${table(cfg, 'runtime', 'concurrency')}

## 6. Modules, Packages & Tooling

${table(cfg, 'modules', 'packages', 'tooling', 'docs')}

## 7. Serialization, Standard Library & Evolution

${table(cfg, 'formats', 'library')}

${standardLibrary(cfg).map((g) => librarySection(g, cfg)).join('\n\n')}

## 8. Rules That Always Hold

These have one sensible answer, so the design does not ask. An implementation has to follow them all the same.

${fixedRules(cfg).map((g) => `### ${g.title}\n\n${g.rules.map((r) => `- ${r}`).join('\n')}`).join('\n\n')}

${notes ? `## 9. Design Notes\n\n${notes}\n` : ''}
## 10. Sample Code

${['user', 'values', 'data', 'formats', 'flow', 'async', 'crash', 'docs'].filter((id) => samplesFor(cfg).some((s) => s.id === id)).map((id) => `\`${fileName(id, cfg)}\`\n\n${fence(code[id] ?? generateCode(id, cfg), cfg.ext)}`).join('\n\n')}

## 11. Starter EBNF Grammar

${fence(grammarText(cfg), 'ebnf')}

## 12. Scorecard & Recommended Stack

| Metric | Score |
| --- | --- |
${scores}

Closest real-world cousins: ${cousins(cfg).map((c) => `${c.name} (${c.similarity}%)`).join(', ')}.

${recommendedStack(cfg).map((s) => `- **${s.role}:** ${s.choice}. ${s.why}`).join('\n')}

### Roadmap

${roadmap(cfg).map((s, i) => `${i + 1}. **${s.title}** (${s.time}). ${s.text}`).join('\n')}
`;
}

export const BLUEPRINT_FORMAT = 'pl-studio/blueprint@1';

export function jsonBlueprint(cfg, code = {}) {
  return JSON.stringify({
    format: BLUEPRINT_FORMAT,
    language: { name: cfg.name, extension: cfg.ext, ...(cfg.command && { command: cfg.command }) },
    config: cfg,
    choices: Object.fromEntries(CHOICE_FIELDS.filter((f) => applies(f.key, cfg)).map((f) => [f.key, { label: f.label, value: labelOf(f.key, cfg) }])),
    scorecard: Object.fromEntries(scorecard(cfg).map((s) => [s.id, s.score])),
    cousins: cousins(cfg),
    recommendedStack: recommendedStack(cfg),
    rules: fixedRules(cfg),
    standardLibrary: standardLibrary(cfg),
    grammar: grammarText(cfg),
    samples: Object.fromEntries(samplesFor(cfg).filter((s) => s.id !== 'project').map((s) => [fileName(s.id, cfg), code[s.id] ?? generateCode(s.id, cfg)])),
    project: Object.fromEntries([manifestFile(cfg), lockFile(cfg), ...filesOf(code.project ?? generateCode('project', cfg), cfg)].filter(Boolean).map((f) => [f.path, f.text])),
    editedSamples: code,
  }, null, 2);
}
