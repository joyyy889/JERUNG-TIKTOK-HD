import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../public/browser-detection.js',import.meta.url),'utf8');
const fixtures=JSON.parse(await readFile(new URL('../fixtures/browser-user-agents.json',import.meta.url),'utf8'));
const detect=vm.runInNewContext(source+'\n;detectInAppBrowser');
for (const {name,ua,options,expected} of fixtures) {
  test(name,()=>assert.equal(detect(ua,options),expected));
}
