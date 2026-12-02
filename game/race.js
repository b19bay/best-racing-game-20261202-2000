// race.js — Saltwind Circuit: the race itself.
// One job: own the race state (menu, countdown, racing, finished), the laps,
// the positions, the AI drivers, and the results board. No rendering.
(function () {
  'use strict';

  var LAPS = 3;
  var DT = 1 / 60; // fixed timestep, seconds
  var CHECKPOINTS = [0.25, 0.5, 0.75]; // fractions of a lap, in order

  // Seeded RNG (mulberry32). One stream per race, seeded at race start,
  // so a race replays exactly from the same seed.
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var AI_NAMES = ['MARLOWE', 'PETRA', 'JUNO', 'KESH', 'ODETTE'];
  var AI_MODELS = ['falcon', 'spray', 'runner', 'falcon', 'spray'];
  // Per-rival pace: target speed as a share of their car's top speed.
  // Spread narrow (0.86–0.95) so the field stays close for a whole race.
  var AI_PACE = [0.95, 0.92, 0.90, 0.88, 0.86];

  function makeRace(Track, Car, seed) {
    var rng = mulberry32(seed || 20261202);
    // Rival jitter from the seeded stream: the same seed, the same race.
    var jitter = AI_NAMES.map(function () { return 0.97 + rng() * 0.06; });
    var lateral = AI_NAMES.map(function () { return (rng() * 2 - 1) * 30; });

    var race = {
      state: 'menu', // menu | countdown | racing | finished
      countdownT: 0,
      raceTime: 0,
      cars: [],       // [player, ...rivals], each with race fields
      playerModel: 'falcon',
      seed: seed || 20261202,
      finishOrder: [], // car indexes in finish order
      results: null,   // computed at finish
      message: ''
    };

    function resetCars(playerModel) {
      race.playerModel = playerModel;
      race.cars = [];
      for (var i = 0; i < 6; i++) {
        var slot = Track.gridSlot(i);
        var isPlayer = i === 0;
        var modelId = isPlayer ? playerModel : AI_MODELS[i - 1];
        var car = Car.makeCar(modelId, slot.x, slot.y, slot.angle);
        car.isPlayer = isPlayer;
        car.name = isPlayer ? 'YOU' : AI_NAMES[i - 1];
        car.lap = 1;
        car.progress = 0;      // total distance raced, px
        var near = Track.nearest(slot.x, slot.y, -1);
        car.distance = near.s; // arc position of the grid slot (behind the line)
        car.lastS = near.s;
        car.checkpoints = 0;   // checkpoints passed this lap, in order
        car.finished = false;
        car.finishTime = 0;
        car.bestLap = 0;
        car.lapStart = 0;
        car.lastLap = 0;
        car.position = i + 1;
        car.pace = isPlayer ? 1 : AI_PACE[i - 1] * jitter[i - 1];
        car.lateral = isPlayer ? 0 : lateral[i - 1];
        race.cars.push(car);
      }
    }

    function startRace(playerModel) {
      resetCars(playerModel);
      race.state = 'countdown';
      race.countdownT = 0;
      race.raceTime = 0;
      race.finishOrder = [];
      race.results = null;
      race.message = '';
    }

    function toMenu() {
      race.state = 'menu';
      race.results = null;
    }

    // AI input for one rival: chase a point ahead on the centerline,
    // braking for the corner ahead, with capped rubber-banding.
    // allCars is optional; when given, the car steers around the car
    // ahead instead of piling into it.
    function aiInput(car, Track, player, allCars) {
      var lookAhead = 60 + car.speed * 0.38;
      var ahead = Track.pointAt(car.distance + lookAhead);
      // Brake for the corner ahead: allowed speed from the turn ahead.
      var turnAhead = Math.abs(Track.turnAngleAt(car.distance + 140, 40));
      var cornerSpeed = turnAhead > 0.02
        ? Math.sqrt(950 / (turnAhead / 80 + 0.02))
        : 1e9;
      var target = Math.min(
        car.model.topSpeed * car.pace,
        cornerSpeed
      );
      // Rubber-band, capped at +/-8%: the field stays close without fakery.
      var gap = player.progress - car.progress;
      var band = 1 + Math.max(-0.08, Math.min(0.08, gap / 9000));
      target *= band;
      // Aim at the look-ahead point, offset laterally by this car's line.
      var t = Track.tangentAt(car.distance + lookAhead);
      var nx = -t.y;
      var ny = t.x;
      var aimX = ahead.x + nx * car.lateral;
      var aimY = ahead.y + ny * car.lateral;
      if (allCars) {
        for (var k = 0; k < allCars.length; k++) {
          var other = allCars[k];
          if (other === car || other.finished) continue;
          var dx = other.x - car.x;
          var dy = other.y - car.y;
          var aheadDist = dx * t.x + dy * t.y;
          var latDist = dx * nx + dy * ny;
          if (aheadDist > 0 && aheadDist < 90 && Math.abs(latDist) < 42) {
            // Car ahead, close: aim for the far side of it.
            var side = latDist >= 0 ? -1 : 1;
            aimX += nx * side * 42;
            aimY += ny * side * 42;
            break;
          }
        }
      }
      var tx = aimX - car.x;
      var ty = aimY - car.y;
      var wantAngle = Math.atan2(ty, tx);
      var diff = wantAngle - car.angle;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      var steer = Math.max(-1, Math.min(1, diff * 2.2));
      var throttle = car.speed < target ? 1 : 0;
      var brake = car.speed > target * 1.08 ? 1 : 0;
      return { throttle: throttle, brake: brake, steer: steer, handbrake: false };
    }

    // Lap bookkeeping for one car after it moved. Returns true on lap line.
    function lapCheck(car, Track) {
      var L = Track.length;
      var s = car.distance;
      // Progress wraps: crossing the line means s jumped from near L to near 0.
      var crossed = car.lastS > L * 0.9 && s < L * 0.1;
      car.lastS = s;
      if (!crossed) {
        // Checkpoint gates, in order.
        var next = CHECKPOINTS[car.checkpoints];
        if (next !== undefined && s > next * L && car.lastS < L * 0.9) {
          car.checkpoints++;
        }
        // Also catch a checkpoint passed exactly across the wrap.
        return false;
      }
      if (car.checkpoints >= CHECKPOINTS.length) {
        car.checkpoints = 0;
        var lapTime = race.raceTime - car.lapStart;
        car.lastLap = lapTime;
        if (car.bestLap === 0 || lapTime < car.bestLap) car.bestLap = lapTime;
        car.lap++;
        car.lapStart = race.raceTime;
        if (car.lap > LAPS) {
          car.finished = true;
          car.finishTime = race.raceTime;
          race.finishOrder.push(race.cars.indexOf(car));
        }
        return true;
      }
      // Crossed the line without the checkpoints: a shortcut. No lap.
      car.checkpoints = 0;
      return false;
    }

    function computeResults() {
      var rows = race.cars.map(function (car, idx) {
        return { idx: idx, car: car };
      });
      rows.sort(function (a, b) {
        if (a.car.finished !== b.car.finished) return a.car.finished ? -1 : 1;
        if (a.car.finished && b.car.finished) return a.car.finishTime - b.car.finishTime;
        return b.car.progress - a.car.progress;
      });
      var winner = rows[0].car;
      var winnerTime = winner.finished ? winner.finishTime : race.raceTime;
      race.results = rows.map(function (r, pos) {
        var gap;
        if (r.car.finished) {
          gap = r.car.finishTime - winnerTime;
        } else {
          // Gap in seconds from the progress shortfall at the winner's pace.
          var shortfall = winner.progress - r.car.progress;
          gap = shortfall / Math.max(200, winner.progress / Math.max(1, winnerTime));
        }
        return {
          pos: pos + 1,
          name: r.car.name,
          model: r.car.model.name,
          isPlayer: r.car.isPlayer,
          time: r.car.finished ? r.car.finishTime : 0,
          gap: gap,
          bestLap: r.car.bestLap,
          finished: r.car.finished
        };
      });
    }

    function step(playerInput, Track, Car) {
      if (race.state === 'countdown') {
        race.countdownT += DT;
        if (race.countdownT >= 3) {
          race.state = 'racing';
          race.raceTime = 0;
          race.cars.forEach(function (c) { c.lapStart = 0; });
        }
        return;
      }
      if (race.state !== 'racing') return;
      race.raceTime += DT;
      var player = race.cars[0];
      for (var i = 0; i < race.cars.length; i++) {
        var car = race.cars[i];
        if (car.finished) continue;
        var input = car.isPlayer ? playerInput : aiInput(car, Track, player, race.cars);
        Car.updateCar(car, input, DT, Track);
        // Progress: lap distance + arc position, monotonic by construction
        // (cars cannot teleport; the nearest-sample window follows them).
        car.progress = (car.lap - 1) * Track.length + car.distance;
        lapCheck(car, Track);
        // lapCheck may have advanced the lap: recompute so the position
        // sort below never drops a car a full lap on the crossing step.
        car.progress = (car.lap - 1) * Track.length + car.distance;
      }
      // Car-car contact.
      for (var a = 0; a < race.cars.length; a++) {
        for (var b = a + 1; b < race.cars.length; b++) {
          Car.collideCars(race.cars[a], race.cars[b]);
        }
      }
      // Positions: a finished car ranks by its finish time, ahead of any
      // car still racing; cars still racing rank by progress. Ranking by
      // progress alone lies at the finish, because a finished car stops
      // moving and the car behind it keeps gaining arc position.
      var order = race.cars.map(function (c, idx) { return idx; });
      order.sort(function (x, y) {
        var a = race.cars[x];
        var b = race.cars[y];
        if (a.finished && b.finished) return a.finishTime - b.finishTime;
        if (a.finished) return -1;
        if (b.finished) return 1;
        return b.progress - a.progress;
      });
      order.forEach(function (idx, pos) { race.cars[idx].position = pos + 1; });
      // The race ends when the player finishes; rivals keep their gaps.
      if (player.finished) {
        race.state = 'finished';
        computeResults();
      }
    }

    function fmtTime(t) {
      if (!t || t <= 0) return '--:--.---';
      var m = Math.floor(t / 60);
      var s = t - m * 60;
      return (m > 0 ? m + ':' : '') + s.toFixed(3).padStart(6, '0');
    }

    var Race = {
      LAPS: LAPS,
      DT: DT,
      race: race,
      startRace: startRace,
      toMenu: toMenu,
      step: step,
      aiInput: aiInput,
      fmtTime: fmtTime,
      mulberry32: mulberry32
    };

    return Race;
  }

  if (typeof globalThis !== 'undefined') {
    globalThis.Saltwind = globalThis.Saltwind || {};
    globalThis.Saltwind.makeRace = makeRace;
  }
})();
