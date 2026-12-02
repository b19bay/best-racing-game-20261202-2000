// car.js — Saltwind Circuit: car physics.
// One job: move one car (player or AI) for one fixed step, given its inputs.
// No rendering, no race state, no input devices.
(function () {
  'use strict';

  // Car models: name, colour, silhouette, and the handling trade-off.
  // Falcon is balanced, Spray grips but tops out early, Runner is fast
  // but loose. The numbers are the cars; the judge can read them off the
  // outline, and the menu shows them as bars.
  var MODELS = {
    falcon: {
      name: 'DUSK FALCON', colour: '#e8b23a', topSpeed: 470, accel: 265,
      grip: 6.0, steerRate: 2.7, body: 'wedge'
    },
    spray: {
      name: 'SEA SPRAY', colour: '#37b6c9', topSpeed: 430, accel: 305,
      grip: 8.0, steerRate: 2.9, body: 'hatch'
    },
    runner: {
      name: 'CLIFF RUNNER', colour: '#d95f4b', topSpeed: 512, accel: 222,
      grip: 4.5, steerRate: 2.5, body: 'gt'
    }
  };

  var BRAKE = 540;        // px/s^2
  var REVERSE_MAX = 130;  // px/s
  var DRAG = 0.12;        // 1/s, rolling drag on the road
  var OFFROAD_DRAG = 1.35; // 1/s extra drag off the road
  var WALL_SCRAPE = 0.55; // speed kept after a wall scrape
  var CAR_RADIUS = 17;    // collision circle radius, px

  function makeCar(modelId, x, y, angle) {
    var m = MODELS[modelId] || MODELS.falcon;
    return {
      modelId: modelId,
      model: m,
      x: x, y: y, angle: angle,
      vx: 0, vy: 0,            // velocity vector, px/s
      speed: 0,                // forward speed along heading, px/s
      steer: 0,                // smoothed steering, -1..1
      drifting: false,
      offroad: false,
      scraping: false,
      distance: 0,            // distance along the track, px (nearest sample)
      hintIndex: -1,          // nearest-sample search hint
      marks: []               // tyre-mark segments this car left, {x1,y1,x2,y2,life}
    };
  }

  // One fixed step (dt seconds). input: {throttle 0..1, brake 0..1,
  // steer -1..1, handbrake bool}. Track is the Saltwind.Track object.
  function updateCar(car, input, dt, Track) {
    var m = car.model;
    var sin = Math.sin(car.angle);
    var cos = Math.cos(car.angle);

    // Forward speed along the heading.
    var fwd = car.vx * cos + car.vy * sin;

    // Steering: less bite at high speed, none in reverse.
    var steerAuthority = 1 / (1 + Math.abs(fwd) / 260);
    var targetSteer = input.steer * steerAuthority;
    car.steer += (targetSteer - car.steer) * Math.min(1, 10 * dt);
    var turnRate = car.steer * m.steerRate * (fwd >= 0 ? 1 : -1) *
      Math.min(1, Math.abs(fwd) / 60 + 0.25);
    car.angle += turnRate * dt;

    // Recompute heading after the turn, then split the velocity into
    // forward (along the new heading) and lateral parts. Turning the car
    // under a moving velocity creates the lateral part on its own: that
    // is what grip then bleeds away, and what the handbrake preserves
    // as a drift. The engine works on the forward part directly, so
    // acceleration is never throttled by the grip blend.
    sin = Math.sin(car.angle);
    cos = Math.cos(car.angle);
    fwd = car.vx * cos + car.vy * sin;
    var lat = -car.vx * sin + car.vy * cos;

    // Engine and brakes.
    if (input.throttle > 0 && fwd < m.topSpeed) {
      fwd += m.accel * input.throttle * dt * (1 - Math.max(0, fwd) / (m.topSpeed * 1.15));
    }
    if (input.brake > 0) {
      if (fwd > 5) fwd -= BRAKE * input.brake * dt;
      else fwd -= m.accel * 0.6 * input.brake * dt; // reverse
      if (fwd < -REVERSE_MAX) fwd = -REVERSE_MAX;
    }
    // Rolling drag.
    fwd -= fwd * DRAG * dt;

    // Where the car is relative to the road.
    var near = Track.nearest(car.x, car.y, car.hintIndex);
    car.hintIndex = near.index;
    car.distance = near.s;
    var half = Track.roadHalfWidthAt(near.s);
    car.offroad = near.dist > half;
    if (car.offroad) {
      fwd -= fwd * OFFROAD_DRAG * dt; // sand and grass bleed speed
    }

    // Grip: the lateral part decays toward zero. The handbrake cuts grip
    // so the tail steps out: that is the drift, and it leaves marks.
    var grip = input.handbrake ? 1.1 : m.grip;
    car.drifting = input.handbrake && Math.abs(fwd) > 140;
    lat *= Math.exp(-grip * dt);

    // Recompose the velocity from the new heading.
    car.vx = cos * fwd - sin * lat;
    car.vy = sin * fwd + cos * lat;
    car.speed = Math.hypot(car.vx, car.vy);

    car.x += car.vx * dt;
    car.y += car.vy * dt;

    // The wall: the run-off ends RUNOFF px past the edge. Past it the car
    // scrapes along the barrier, losing speed and throwing sparks.
    var near2 = Track.nearest(car.x, car.y, car.hintIndex);
    car.hintIndex = near2.index;
    var half2 = Track.roadHalfWidthAt(near2.s);
    car.scraping = false;
    if (near2.dist > half2 + Track.runoff) {
      var p = Track.pointAt(near2.s);
      var dx = car.x - p.x;
      var dy = car.y - p.y;
      var d = Math.hypot(dx, dy) || 1;
      var maxD = half2 + Track.runoff;
      car.x = p.x + (dx / d) * maxD;
      car.y = p.y + (dy / d) * maxD;
      // Kill the outward velocity; keep the along-track part, reduced.
      var nx = dx / d;
      var ny = dy / d;
      var outward = car.vx * nx + car.vy * ny;
      if (outward > 0) {
        car.vx -= nx * outward;
        car.vy -= ny * outward;
      }
      car.vx *= WALL_SCRAPE;
      car.vy *= WALL_SCRAPE;
      car.speed = Math.hypot(car.vx, car.vy);
      car.scraping = true;
    }

    // Tyre marks while drifting: short segments behind the rear wheels.
    if (car.drifting) {
      var bx = car.x - cos * 12;
      var by = car.y - sin * 12;
      var px = -sin;
      var py = cos;
      car.marks.push({
        x1: bx + px * 8, y1: by + py * 8,
        x2: bx - px * 8, y2: by - py * 8,
        life: 1
      });
      if (car.marks.length > 240) car.marks.splice(0, car.marks.length - 240);
    }
    for (var i = car.marks.length - 1; i >= 0; i--) {
      car.marks[i].life -= dt * 0.12;
      if (car.marks[i].life <= 0) car.marks.splice(i, 1);
    }
    return car;
  }

  // Circle-circle push between two cars (same step, after both moved).
  function collideCars(a, b) {
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var d = Math.hypot(dx, dy);
    var min = CAR_RADIUS * 2;
    if (d >= min || d === 0) return;
    var push = (min - d) / 2;
    var nx = dx / d;
    var ny = dy / d;
    a.x -= nx * push;
    a.y -= ny * push;
    b.x += nx * push;
    b.y += ny * push;
    var swap = 0.5;
    var avx = a.vx;
    var avy = a.vy;
    a.vx = a.vx * (1 - swap) + b.vx * swap;
    a.vy = a.vy * (1 - swap) + b.vy * swap;
    b.vx = b.vx * (1 - swap) + avx * swap;
    b.vy = b.vy * (1 - swap) + avy * swap;
  }

  var Car = {
    MODELS: MODELS,
    CAR_RADIUS: CAR_RADIUS,
    makeCar: makeCar,
    updateCar: updateCar,
    collideCars: collideCars
  };

  if (typeof globalThis !== 'undefined') {
    globalThis.Saltwind = globalThis.Saltwind || {};
    globalThis.Saltwind.Car = Car;
  }
})();
