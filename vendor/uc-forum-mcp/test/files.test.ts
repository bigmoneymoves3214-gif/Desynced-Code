import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyFile, filenameFromDisposition, formatBytes, sanitizeFilename, sniffType } from '../src/site/files.js';

test('sanitises hostile filenames', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFilename('C:\\Windows\\evil.exe'), 'evil.exe');
  assert.equal(sanitizeFilename('a<b>c:d"e|f?.pdf'), 'a_b_c_d_e_f_.pdf');
  assert.equal(sanitizeFilename('..'), 'download.bin');
  assert.equal(sanitizeFilename(''), 'download.bin');
  assert.equal(sanitizeFilename('.hidden'), 'hidden');
  assert.ok(sanitizeFilename('x'.repeat(400) + '.zip').length <= 120);
});

test('sniffs common file types', () => {
  assert.equal(sniffType(Buffer.from('MZ\x90\x00', 'latin1')), 'Windows PE executable');
  assert.equal(sniffType(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])), 'ZIP archive');
  assert.equal(sniffType(Buffer.from('Rar!\x1a\x07\x00', 'latin1')), 'RAR archive');
  assert.equal(sniffType(Buffer.from('%PDF-1.7', 'latin1')), 'PDF document');
  assert.equal(sniffType(Buffer.from('7z\xbc\xaf\x27\x1c', 'latin1')), '7-Zip archive');
  assert.equal(sniffType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'PNG image');
  assert.equal(sniffType(Buffer.from('plain text', 'utf8')), undefined);
});

test('classifies files by extension and content', () => {
  assert.deepEqual(classifyFile('build.exe'), { category: 'executable', dangerous: true });
  assert.deepEqual(classifyFile('setup.msi'), { category: 'installer', dangerous: true });
  assert.deepEqual(classifyFile('loader.dll'), { category: 'executable', dangerous: true });
  assert.deepEqual(classifyFile('config.json'), { category: 'document', dangerous: false });
  assert.deepEqual(classifyFile('pack.rar'), { category: 'archive', dangerous: false });
  assert.deepEqual(classifyFile('screenshot.png'), { category: 'image', dangerous: false });
  assert.deepEqual(classifyFile('blob.dat', 'Windows PE executable'), {
    category: 'executable',
    dangerous: true,
  });
  assert.deepEqual(classifyFile('mystery.bin'), { category: 'binary', dangerous: false });
});

test('formats byte sizes', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
});


test('preserves safe server filenames including encoded UTF-8 names', () => {
  assert.equal(filenameFromDisposition('attachment; filename="trace.log"'), 'trace.log');
  assert.equal(filenameFromDisposition("attachment; filename*=UTF-8''trace%20output.log"), 'trace output.log');
  assert.equal(filenameFromDisposition('attachment; filename="../../trace.log"'), 'trace.log');
  assert.equal(filenameFromDisposition('inline'), undefined);
});
