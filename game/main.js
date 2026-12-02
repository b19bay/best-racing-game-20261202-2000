// main.js — Saltwind Circuit: bootstrap and the game loop.
// One job: wire the modules together, run the fixed-timestep loop, own the
// camera, and stage the deterministic screenshot scenes (?shot=1..4).
(function () {
  'use strict';

  var Track = globalThis.Saltwind.Track;
  var Car = globalThis.Saltwind.Car;
  var makeRace = globalThis.Saltwind.makeRace;
  var Render = globalThis.Saltwind.Render;
  var Audio = globalThis.Saltwind.Audio;
  var Input = globalThis.Saltwind.Input;

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');

  var Race = makeRace(Track, Car, 20261202);
  var race = Race.race;

  var selectedModel = 'falcon';
  var frame = 0;
  var frozen = false;
  var camera = { x: 1500, y: 850, zoom: 0.52 };

  var params = new URLSearchParams(window.location.search);
  var shot = params.get('shot');
  var shotNum = shot ? parseInt(shot, 10) : 0;

  // The scripted driver for screenshot scenes: the same AI brain as the
  // rivals, driving the player at full pace. No hand-written race times:
  // every lap time and gap on the finish screen comes out of this sim.
  function scriptedInput(car) {
    return Race.aiInput(car, Track, car);
  }

  function stepOnce(playerInput) {
    Race.step(playerInput, Track, Car);
    frame++;
  }

  // Run the race from the start until stopWhen() is true (or the tick cap).
  // The player drives on the scripted brain; rivals drive themselves.
  function simulateUntil(stopWhen, maxTicks) {
    var ticks = 0;
    while (ticks < maxTicks) {
      var player = race.cars[0];
      var input = scriptedInput(player);
      stepOnce(input);
      ticks++;
      if (stopWhen()) break;
    }
    return ticks;
  }

  function stageShot(n) {
    frozen = true;
    if (n === 1) {
      // Cover: the start grid, lights up, the whole track in frame.
      Race.startRace(selectedModel);
      race.countdownT = 2.0;
      camera = { x: 1500, y: 850, zoom: 0.52 };
      return;
    }
    if (n === 2) {
      // Hairpin drift, lap 2: run the race on the scripted brain until the
      // player is entering the hairpin on lap 2, then slide the next
      // stretch with the handbrake so the frame carries drift marks and
      // sparks — while the car is still carrying speed.
      Race.startRace(selectedModel);
      simulateUntil(function () {
        var p = race.cars[0];
        return p.lap === 2 && p.distance > 4000 && p.distance < 4150;
      }, 12000);
      for (var i = 0; i < 45; i++) {
        var p2 = race.cars[0];
        var inp = scriptedInput(p2);
        inp.handbrake = true;
        inp.throttle = 1;
        stepOnce(inp);
      }
      return;
    }
    if (n === 3) {
      // Final straight, lap 3: the player is closing on the line. Stop
      // 300 px short of it, then run flat out so the frame catches the
      // car at speed with the checkered line ahead.
      Race.startRace(selectedModel);
      simulateUntil(function () {
        var p = race.cars[0];
        return p.lap === 3 && p.distance > Track.length - 300;
      }, 20000);
      for (var j = 0; j < 45; j++) {
        var p3 = race.cars[0];
        var inp3 = scriptedInput(p3);
        inp3.throttle = 1;
        inp3.brake = 0;
        stepOnce(inp3);
      }
      return;
    }
    if (n === 4) {
      // Finish: run the whole race on the scripted brain. The results
      // board is whatever the sim produced — times, gaps, best laps.
      Race.startRace(selectedModel);
      simulateUntil(function () { return race.state === 'finished'; }, 30000);
      return;
    }
  }

  function updateCamera() {
    if (race.cars.length === 0) {
      camera = { x: 1500, y: 850, zoom: 0.52 };
      return;
    }
    var player = race.cars[0];
    if (shotNum === 1) {
      camera = { x: 1500, y: 850, zoom: 0.52 };
      return;
    }
    var zx = 1.0;
    var cx = player.x;
    var cy = player.y;
    // Keep the view inside the world, with a margin.
    var halfW = Render.W / 2 / zx;
    var halfH = Render.H / 2 / zx;
    var b = Track.bounds;
    cx = Math.max(b.minX - 100 + halfW, Math.min(b.maxX + 100 - halfW, cx));
    cy = Math.max(b.minY - 100 + halfH, Math.min(b.maxY + 100 - halfH, cy));
    camera = { x: cx, y: cy, zoom: zx };
  }

  function draw() {
    updateCamera();
    Render.draw(ctx, { Track: Track, Car: Car, race: race }, {
      camera: camera,
      selectedModel: selectedModel,
      frame: frame,
      frozen: frozen
    });
  }

  // Keys the bootstrap owns: menu navigation, race start, restart.
  // Menu keys fire once per press, not once per frame: track edges.
  var prevKeys = {};
  function edgePressed(code) {
    var now = Input.pressed(code);
    var was = !!prevKeys[code];
    prevKeys[code] = now;
    return now && !was;
  }

  function handleKeys() {
    if (race.state === 'menu') {
      if (edgePressed('ArrowLeft') || edgePressed('KeyA')) {
        var order = ['falcon', 'spray', 'runner'];
        var i = order.indexOf(selectedModel);
        selectedModel = order[(i + order.length - 1) % order.length];
      }
      if (edgePressed('ArrowRight') || edgePressed('KeyD')) {
        var order2 = ['falcon', 'spray', 'runner'];
        var j = order2.indexOf(selectedModel);
        selectedModel = order2[(j + 1) % order2.length];
      }
      if (edgePressed('Enter')) {
        Audio.ensure();
        Race.startRace(selectedModel);
      }
      return;
    }
    if (race.state === 'finished') {
      if (edgePressed('KeyR')) Race.startRace(selectedModel);
      if (edgePressed('KeyM')) Race.toMenu();
      return;
    }
    if (edgePressed('KeyR')) Race.startRace(selectedModel);
  }

  var last = 0;
  var acc = 0;
  function loop(t) {
    requestAnimationFrame(loop);
    if (frozen) {
      draw();
      return;
    }
    if (!last) last = t;
    var dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    acc += dt;
    var steps = 0;
    while (acc >= Race.DT && steps < 5) {
      handleKeys();
      if (race.state === 'racing' || race.state === 'countdown') {
        Race.step(Input.driving(), Track, Car);
      }
      Audio.update(race.cars.length ? race.cars[0].speed : 0, race.state === 'racing');
      acc -= Race.DT;
      steps++;
      frame++;
    }
    if (steps === 5) acc = 0; // drop backlog, never spiral
    draw();
  }

  Input.attach();
  if (shotNum >= 1 && shotNum <= 4) {
    stageShot(shotNum);
  }
  draw();
  requestAnimationFrame(loop);
})();
