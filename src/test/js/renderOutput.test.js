// Run with node --test src/test/js/renderOutput.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '../../main/webapp/js', name), 'utf8');

// Capture DataTables configurations without a browser. Use the bundled HTML encoder.
function report(data) {
  const tables = {};
  const jQuery = id => ({
    ready: fn => fn(), click() {}, change() {}, attr() {}, val() {},
    DataTable(config) {
      tables[id] = config;
      return {
        clear: () => ({ draw() {} }),
        rows: { add: rows => { config.data = rows; } },
        columns: { adjust: () => ({ draw() {} }) },
      };
    },
  });
  jQuery.each = (items, fn) => Object.entries(items).forEach(([key, item]) => fn(key, item));
  jQuery.getJSON = (_, fn) => {
    fn(data);
    return { done(callback) { callback(); return this; }, fail() {} };
  };
  const encoder = read('dataTables-2.1.7.js').match(/var _escapeHtml = function[\s\S]*?\n\s*};/)[0];
  const context = vm.createContext({ jQuery, document: {} });
  vm.runInContext(encoder, context);
  jQuery.fn = { dataTable: { util: { escapeHtml: context._escapeHtml } } };
  vm.runInContext(read('renderOutput.js'), context);
  return { tables, context };
}

const marker = '<b>sample</b>';
function checkCells(table) {
  for (const row of table.data) {
    row.forEach((cell, index) => {
      const def = table.columnDefs.find(d => d.targets === index || d.targets === '_all');
      const html = def ? def.render(cell, 'display', row) : cell;
      assert.ok(!String(html).includes(marker), `Unescaped column ${index}`);
    });
  }
}

test('vulnerability fields render as text; only generated advisory links are trusted', () => {
  const titles = ['CVE ID', 'URL', 'Severity', 'Vulnerability Package', 'Package Type',
    'Package Path', 'Disclosure Date', 'Fix Available', 'Solution Date', 'Flashpoint KEV', 'CVSS Temporal Score'];
  const data = { columns: titles.map(title => ({ title })), data: [titles.map(() => marker),
    ['custom', 'javascript:void(0)', 'high', 'pkg', '', '', '', 'None', '', '', '']] };
  const { tables, context } = report(data);
  context.buildSecurityTable('security', 'fixture');
  checkCells(tables.security);
  assert.equal(tables.security.data[1][0], 'custom');
  assert.equal(data.data[0][3], marker);
  assert.match(context.advisoryLink('CVE-1' + marker), /https:\/\/nvd\.nist\.gov\/.*&lt;b&gt;/);
  assert.match(context.advisoryLink('GHSA-123'), /https:\/\/github\.com\/advisories\/GHSA-123/);
  assert.equal(context.fixAvailableRender('None'), '');
});

test('HTML in the report URL cannot replace or decorate a plain vulnerability ID', () => {
  const { tables, context } = report({
    columns: [{ title: 'CVE ID' }, { title: 'URL' }],
    data: [['custom-id', '<b>untrusted link</b>']],
  });
  context.buildSecurityTable('security', 'fixture');
  const table = tables.security;
  const row = table.data[0];
  const column = table.columnDefs.find(d => d.targets === 0);
  assert.equal(row[0], 'custom-id');
  assert.equal(column.render(row[0], 'display', row), 'custom-id');
});

test('policy and severity sort keys ignore whitespace and case', () => {
  const { context } = report({});
  assert.equal(context.gateAction(' Stop '), context.gateAction('stop'));
  assert.match(context.severity(' High '), /display:none;">\s*1\s*<\/span>/);
});

test('policy names, output, status and summary are escaped', () => {
  const header = ['Policy_Name', 'Gate', 'Trigger', 'Check_Output', 'Gate_Action'];
  const { tables, context } = report({ image: { result: { header, rows: [header.map(() => marker)] } } });
  context.buildPolicyEvalTable('policy', 'fixture');
  checkCells(tables.policy);
  context.buildPolicyEvalSummaryTable('summary', { header: [{ data: 'Stop_Actions' }], rows: [{ Stop_Actions: marker }] });
  assert.match(tables.summary.columnDefs[0].render(marker), /&lt;b&gt;sample&lt;\/b&gt;/);
});

test('added and fixed vulnerabilities use safe renderers', () => {
  const vuln = { cve: marker, severity: 'high' + marker, packageName: marker, packageVersion: marker,
    packageType: marker, fixVersion: marker, cvssTemporalScore: marker };
  const { tables, context } = report({ vulnerabilitiesAdded: [vuln], vulnerabilitiesFixed: [vuln] });
  context.buildDiffTable('added', 'fixed', 'fixture');
  checkCells(tables.added);
  checkCells(tables.fixed);
});
