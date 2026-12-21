// Runs with packaged Electron on Windows to exercise real native binaries.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = process.argv[2];
const require = createRequire(join(root, 'package.json'));
const pty = require('node-pty');
await new Promise((resolve, reject) => {
  const terminal = pty.spawn(process.env.ComSpec, ['/d', '/c', 'echo ZMZAI_PTY_OK'], { cols: 80, rows: 24, cwd: process.cwd(), env: process.env });
  let text = '';
  const timer = setTimeout(() => { terminal.kill(); reject(Error('终端测试超时')); }, 30000);
  terminal.onData(data => { text += data; });
  terminal.onExit(({exitCode}) => { clearTimeout(timer); try { assert.equal(exitCode, 0); assert.match(text, /ZMZAI_PTY_OK/); resolve(); } catch (e) { reject(e); } });
});
const fixture = join(process.cwd(), 'office-fixture');
await mkdir(join(fixture, '_rels'), {recursive:true});
await mkdir(join(fixture, 'word'), {recursive:true});
await writeFile(join(fixture, '[Content_Types].xml'), '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
await writeFile(join(fixture, '_rels', '.rels'), '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
await writeFile(join(fixture, 'word', 'document.xml'), '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>ZMZAI Office</w:t></w:r></w:p><w:sectPr/></w:body></w:document>');
const inputPath = join(process.cwd(), 'fixture.docx'), outputPath = join(process.cwd(), 'fixture.pdf');
execFileSync('7z', ['a', '-tzip', inputPath, '[Content_Types].xml', '_rels', 'word'], {cwd:fixture, stdio:'ignore'});
const office = await import(pathToFileURL(require.resolve('@deepseek-ai/libreoffice-kit')).href);
const converter = await office.createConverter();
try { await converter.render({inputPath, outputPath}); assert.equal((await readFile(outputPath)).subarray(0, 5).toString(), '%PDF-'); }
finally { await converter.dispose(); }
console.log('已验证 Windows 终端及 Office 文档转换');
// Native libraries may keep Windows worker handles open after disposal.
process.exit(0);
