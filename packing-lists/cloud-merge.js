'use strict';

(() => {
  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    return value;
  }
  const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

  function merge(baseValue, local, remote) {
    if (equal(local, remote)) return local;
    if (equal(local, baseValue)) return remote;
    if (equal(remote, baseValue)) return local;
    if (Array.isArray(baseValue) && Array.isArray(local) && Array.isArray(remote)) {
      if (![...baseValue, ...local, ...remote].every(entry => entry && typeof entry.id === 'string')) throw new Error('conflict');
      const byId = array => new Map(array.map(entry => [entry.id, entry]));
      const b = byId(baseValue), l = byId(local), r = byId(remote);
      const ids = [...new Set([...local.map(v => v.id), ...remote.map(v => v.id), ...baseValue.map(v => v.id)])];
      return ids.map(id => merge(b.get(id), l.get(id), r.get(id))).filter(value => value !== undefined);
    }
    if (baseValue && local && remote && typeof baseValue === 'object' && typeof local === 'object' && typeof remote === 'object' && !Array.isArray(baseValue) && !Array.isArray(local) && !Array.isArray(remote)) {
      return Object.fromEntries([...new Set([...Object.keys(baseValue), ...Object.keys(local), ...Object.keys(remote)])].map(key => [key, merge(baseValue[key], local[key], remote[key])]).filter(([, value]) => value !== undefined));
    }
    throw new Error('conflict');
  }
  const api = {equal, merge};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.PackingMerge = api;
})();
