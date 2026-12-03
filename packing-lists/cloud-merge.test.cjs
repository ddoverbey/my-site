'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {equal, merge} = require('./cloud-merge.js');

test('JSON object key order does not create false changes', () => {
  assert.equal(equal({a:1, b:{x:2, y:3}}, {b:{y:3, x:2}, a:1}), true);
});
test('independent edits merge across nested items', () => {
  const base = [{id:'list', name:'Trip', sections:[{id:'sec', items:[{id:'item', name:'Glasses', checked:false}]}]}];
  const local = structuredClone(base), remote = structuredClone(base);
  local[0].sections[0].items[0].checked = true;
  remote[0].name = 'Vacation';
  const result = merge(base, local, remote);
  assert.equal(result[0].name, 'Vacation');
  assert.equal(result[0].sections[0].items[0].checked, true);
});
test('independent additions and deletions merge', () => {
  const base = [{id:'a', name:'A'}, {id:'b', name:'B'}];
  const local = [{id:'b', name:'B'}, {id:'c', name:'C'}];
  const remote = [{id:'a', name:'A'}, {id:'b', name:'B'}, {id:'d', name:'D'}];
  assert.deepEqual(merge(base, local, remote).map(item => item.id), ['b','c','d']);
});
test('conflicting edits or deletion versus edit require a choice', () => {
  assert.throws(() => merge({name:'A'}, {name:'B'}, {name:'C'}), /conflict/);
  assert.throws(() => merge([{id:'a', name:'A'}], [], [{id:'a', name:'Changed'}]), /conflict/);
});
test('same change on both devices does not conflict', () => {
  assert.deepEqual(merge([{id:'a', checked:false}], [{id:'a', checked:true}], [{id:'a', checked:true}]), [{id:'a', checked:true}]);
});
