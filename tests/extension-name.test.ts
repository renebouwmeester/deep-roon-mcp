import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extensionName } from '../src/core/extension-name';

test('the name Roon lists: DEEP_ROON_NAME when set, else Deep Roon MCP', () => {
  delete process.env.DEEP_ROON_NAME;
  assert.equal(extensionName(), 'Deep Roon MCP');
  assert.equal(extensionName(''), 'Deep Roon MCP', 'an empty setting, as in the README examples, is not a name');
  assert.equal(extensionName('   '), 'Deep Roon MCP');
  assert.equal(extensionName(' Deep Roon MCP (server) '), 'Deep Roon MCP (server)');
  process.env.DEEP_ROON_NAME = 'Deep Roon MCP (test)';
  assert.equal(extensionName(), 'Deep Roon MCP (test)', 'read from the environment');
  delete process.env.DEEP_ROON_NAME;
});
