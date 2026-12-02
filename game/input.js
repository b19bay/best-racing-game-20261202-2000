// input.js — Saltwind Circuit: keyboard input.
// One job: turn key presses into the {throttle, brake, steer, handbrake}
// the physics reads, plus the menu/race keys the bootstrap reads.
(function () {
  'use strict';

  var keys = {};

  function isDown(code) {
    return !!keys[code];
  }

  function attach() {
    window.addEventListener('keydown', function (e) {
      keys[e.code] = true;
      // Keep the page from scrolling on game keys.
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].indexOf(e.code) >= 0) {
        e.preventDefault();
      }
    });
    window.addEventListener('keyup', function (e) {
      keys[e.code] = false;
    });
    window.addEventListener('blur', function () {
      keys = {};
    });
    // A hidden tab keeps the last keys held; clear them so a key held
    // before the tab hid does not drive the car on return.
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) keys = {};
    });
  }

  // Driving input for one step, from the keys held now.
  function driving() {
    var steer = 0;
    if (isDown('ArrowLeft') || isDown('KeyA')) steer -= 1;
    if (isDown('ArrowRight') || isDown('KeyD')) steer += 1;
    return {
      throttle: (isDown('ArrowUp') || isDown('KeyW')) ? 1 : 0,
      brake: (isDown('ArrowDown') || isDown('KeyS')) ? 1 : 0,
      steer: steer,
      handbrake: isDown('Space')
    };
  }

  function pressed(code) {
    return isDown(code);
  }

  var Input = {
    attach: attach,
    driving: driving,
    pressed: pressed
  };

  if (typeof globalThis !== 'undefined') {
    globalThis.Saltwind = globalThis.Saltwind || {};
    globalThis.Saltwind.Input = Input;
  }
})();
