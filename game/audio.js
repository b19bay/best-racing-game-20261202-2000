// audio.js — Saltwind Circuit: engine sound.
// One job: make a generated engine hum (WebAudio oscillators, no assets)
// whose pitch follows the player's speed. Silent until the player drives.
(function () {
  'use strict';

  var ctx = null;
  var osc1 = null;
  var osc2 = null;
  var gain = null;
  var started = false;

  // Start on a user gesture (browsers block audio before one). Never throws:
  // a headless run or a missing AudioContext just stays silent.
  function ensure() {
    if (started) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      osc1 = ctx.createOscillator();
      osc2 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc2.type = 'square';
      gain = ctx.createGain();
      gain.gain.value = 0;
      var filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc1.start();
      osc2.start();
      // A context created inside a gesture may still start suspended;
      // resume it now so the first lap is not silent.
      if (ctx.state === 'suspended') ctx.resume().catch(function () {});
      started = true;
    } catch (e) {
      started = false;
    }
  }

  // Call every frame with the player's speed (px/s) and whether the race
  // is running. Pitch and volume follow speed; silence everywhere else.
  function update(speed, racing) {
    if (!started) return;
    try {
      var target = racing ? 0.05 + Math.min(0.09, Math.abs(speed) / 520 * 0.09) : 0;
      var freq = 55 + Math.abs(speed) * 0.32;
      gain.gain.setTargetAtTime(target, ctx.currentTime, 0.08);
      osc1.frequency.setTargetAtTime(freq, ctx.currentTime, 0.05);
      osc2.frequency.setTargetAtTime(freq * 1.5, ctx.currentTime, 0.05);
    } catch (e) {
      // Audio is decoration; a failure never stops the game.
    }
  }

  var Audio = {
    ensure: ensure,
    update: update
  };

  if (typeof globalThis !== 'undefined') {
    globalThis.Saltwind = globalThis.Saltwind || {};
    globalThis.Saltwind.Audio = Audio;
  }
})();
