const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const ts = require('typescript');

function loadComponent(fileName, imports) {
  const localRequire = createRequire(fileName);
  const { outputText } = ts.transpileModule(readFileSync(fileName, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
    fileName,
  });
  const component = {};
  new Function('require', 'exports', outputText)((id) => {
    if (Object.hasOwn(imports, id)) return imports[id];
    if (id.startsWith('.')) return localRequire(id + '.ts');
    return localRequire(id);
  }, component);
  return component;
}

function render(node) {
  if (Array.isArray(node)) return node.flatMap(render);
  if (node == null || typeof node === 'boolean') return [];
  if (typeof node !== 'object') return [node];
  if (typeof node.type === 'function') return render(node.type(node.props));
  return [node, ...render(node.props.children)];
}

module.exports = { loadComponent, render };
