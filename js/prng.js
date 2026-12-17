(function (global) {
  'use strict';

  function hashString(str) {
    var s = String(str || 'astray-default');
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function hashCoords(seedInt, a, b, salt) {
    var h = (seedInt ^ (salt || 0x9e3779b9)) >>> 0;
    h = Math.imul(h ^ (a | 0), 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (b | 0), 0xc2b2ae35) >>> 0;
    h ^= h >>> 16;
    return h >>> 0;
  }

  function createRng(seedValue) {
    var state = typeof seedValue === 'number' ? (seedValue >>> 0) : hashString(seedValue);
    if (state === 0) state = 0x6d2b79f5;
    return function next() {
      state = (state + 0x6d2b79f5) | 0;
      var t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randomSeedCode() {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var out = '';
    for (var i = 0; i < 6; i++) {
      out += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return out;
  }

  function randomRoomCode() {
    var num = Math.floor(1000 + Math.random() * 9000);
    return 'ASTRAY-' + num;
  }

  global.AstrayRNG = {
    hashString: hashString,
    hashCoords: hashCoords,
    createRng: createRng,
    randomSeedCode: randomSeedCode,
    randomRoomCode: randomRoomCode
  };
})(window);
