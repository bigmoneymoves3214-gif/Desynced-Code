import test from 'node:test';
import assert from 'node:assert/strict';
import {runtimeArchitecture} from './runtime-target.mjs';
test('Intel builders package Apple Silicon Node only when explicitly targeting it',()=>{
  const host={platform:'darwin',arch:'x64'};
  assert.equal(runtimeArchitecture(host), 'x64');
  assert.equal(runtimeArchitecture(host,'arm64'), 'arm64');
  assert.equal(runtimeArchitecture({platform:'darwin',arch:'arm64'}), 'arm64');
});
test('Windows native builds remain native and invalid targets fail before download',()=>{
  assert.equal(runtimeArchitecture({platform:'win32',arch:'x64'}), 'x64');
  assert.throws(()=>runtimeArchitecture({platform:'win32',arch:'x64'},'arm64'));
  assert.throws(()=>runtimeArchitecture({platform:'darwin',arch:'x64'},'universal'));
});
