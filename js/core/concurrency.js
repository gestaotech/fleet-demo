(function (root) {
  'use strict';

  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function stable(value) {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === 'object') {
      return Object.keys(value).sort().reduce((out, key) => {
        out[key] = stable(value[key]);
        return out;
      }, {});
    }
    return value;
  }

  function same(a, b) {
    return JSON.stringify(stable(a)) === JSON.stringify(stable(b));
  }

  function mergeValue(base, local, remote, path, conflicts) {
    const localChanged = !same(base, local);
    const remoteChanged = !same(base, remote);
    if (!localChanged) return clone(remote);
    if (!remoteChanged || same(local, remote)) return clone(local);

    const plainObjects = [base, local, remote].every(value =>
      value === undefined || (value !== null && typeof value === 'object' && !Array.isArray(value))
    );
    if (plainObjects) {
      const result = {};
      const keys = new Set([
        ...Object.keys(base || {}),
        ...Object.keys(local || {}),
        ...Object.keys(remote || {}),
      ]);
      for (const key of keys) {
        const value = mergeValue(base?.[key], local?.[key], remote?.[key], path + '.' + key, conflicts);
        if (value !== undefined) result[key] = value;
      }
      return result;
    }

    conflicts.push(path);
    return clone(remote);
  }

  function mergeCollection(base, local, remote, key, conflicts) {
    const byId = list => new Map(list.filter(item => item && item.id != null).map(item => [String(item.id), item]));
    const ba = Array.isArray(base) ? base : [];
    const la = Array.isArray(local) ? local : [];
    const ra = Array.isArray(remote) ? remote : [];
    const bm = byId(ba), lm = byId(la), rm = byId(ra);
    const ids = [...new Set([
      ...ra.filter(x => x && x.id != null).map(x => String(x.id)),
      ...la.filter(x => x && x.id != null).map(x => String(x.id)),
    ])];
    const result = [];

    for (const id of ids) {
      const value = mergeValue(bm.get(id), lm.get(id), rm.get(id), key + ':' + id, conflicts);
      if (value !== undefined) result.push(value);
    }

    const bNoId = ba.filter(x => !x || x.id == null);
    const lNoId = la.filter(x => !x || x.id == null);
    const rNoId = ra.filter(x => !x || x.id == null);
    const noId = mergeValue(bNoId, lNoId, rNoId, key + ':sem-id', conflicts);
    if (Array.isArray(noId)) result.push(...noId);
    return result;
  }

  function merge(base, local, remote) {
    const b = base || {}, l = local || {}, r = remote || {};
    const state = clone(r) || {};
    const conflicts = [];
    const keys = new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)]);

    for (const key of keys) {
      if (Array.isArray(b[key]) || Array.isArray(l[key]) || Array.isArray(r[key])) {
        state[key] = mergeCollection(b[key], l[key], r[key], key, conflicts);
      } else {
        const value = mergeValue(b[key], l[key], r[key], key, conflicts);
        if (value === undefined) delete state[key];
        else state[key] = value;
      }
    }
    return { state, conflicts };
  }

  const api = Object.freeze({ merge });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ConcurrentState = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
