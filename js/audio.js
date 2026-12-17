(function (global) {
  'use strict';

  var ctx = null;
  var muted = false;
  var lastBumpTime = 0;

  try {
    muted = localStorage.getItem('astray_muted') === '1';
  } catch (e) {
    muted = false;
  }

  function ensureContext() {
    if (muted) return null;
    if (!ctx) {
      var AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(function () {});
    }
    return ctx;
  }

  function playTone(freq, endFreq, duration, type, gainVal) {
    var ac = ensureContext();
    if (!ac) return;
    var now = ac.currentTime;
    var osc = ac.createOscillator();
    var gain = ac.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq && endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(gainVal || 0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playBump(intensity) {
    var nowMs = performance.now();
    if (nowMs - lastBumpTime < 90) return;
    lastBumpTime = nowMs;
    var vol = Math.min(0.11, Math.max(0.015, intensity * 0.04));
    playTone(130, 52, 0.08, 'triangle', vol);
  }

  function playBeacon() {
    playTone(523.25, 659.25, 0.14, 'triangle', 0.09);
    setTimeout(function () {
      playTone(659.25, 1046.5, 0.22, 'sine', 0.09);
    }, 90);
  }

  function playVictory() {
    var notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach(function (n, idx) {
      setTimeout(function () {
        playTone(n, n, 0.24, 'triangle', 0.1);
      }, idx * 100);
    });
  }

  function setMuted(nextMuted) {
    muted = !!nextMuted;
    try {
      localStorage.setItem('astray_muted', muted ? '1' : '0');
    } catch (e) {}
    return muted;
  }

  function isMuted() {
    return muted;
  }

  function toggleMute() {
    return setMuted(!muted);
  }

  global.AstrayAudio = {
    playBump: playBump,
    playBeacon: playBeacon,
    playVictory: playVictory,
    setMuted: setMuted,
    isMuted: isMuted,
    toggleMute: toggleMute
  };
})(window);
