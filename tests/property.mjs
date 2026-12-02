// tests/property.mjs — Saltwind Circuit property tests.
// Loads the game's own logic files (track.js, car.js, race.js) in a vm
// context and asserts invariants over the input domain. Run: node tests/property.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ROOT = new URL('..', import.meta.url).pathname;
const sandbox = { globalThis: {} };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
for (const f of ['game/track.js', 'game/car.js', 'game/race.js']) {
  vm.runInContext(readFileSync(ROOT + f, 'utf8'), sandbox, { filename: f });
}
const { Track, Car, makeRace } = sandbox.Saltwind;

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log('PASS ' + name);
  } else {
    failed++;
    console.log('FAIL ' + name + (detail ? ' — ' + detail : ''));
  }
}
function approx(a, b, tol) { return Math.abs(a - b) <= tol; }

// ---- track geometry ----
check('track length over 5000 px', Track.length > 5000, 'length=' + Track.length.toFixed(0));
let totalTurn = 0;
for (let s = 0; s < Track.length; s += 10) totalTurn += Track.turnAngleAt(s, 5);
check('closed loop turns ~360 deg', approx(Math.abs(totalTurn) * 180 / Math.PI, 360, 2),
  'total=' + (totalTurn * 180 / Math.PI).toFixed(1));
let maxTurn = 0;
for (let s = 0; s < Track.length; s += 5) {
  maxTurn = Math.max(maxTurn, Math.abs(Track.turnAngleAt(s, 150)));
}
check('hairpin turns ~180 deg over 300 px', maxTurn > 2.6, 'max=' + (maxTurn * 180 / Math.PI).toFixed(1) + 'deg');
let minD = Infinity;
const P = Track.points, n = P.length;
for (let i = 0; i < n; i += 2) {
  for (let j = i + 120; j < i + n - 120; j += 2) {
    const jj = j % n;
    minD = Math.min(minD, Math.hypot(P[i].x - P[jj].x, P[i].y - P[jj].y));
  }
}
check('no self-intersection (parallel legs clear)', minD > 92, 'min=' + minD.toFixed(1));
const start = Track.startPose();
check('start faces east along the straight', Math.abs(start.angle) < 0.1, 'angle=' + start.angle.toFixed(3));
let gridOk = true;
for (let i = 0; i < 6; i++) {
  const g = Track.gridSlot(i);
  if (Math.abs(g.angle) > 0.1) gridOk = false;
}
check('all grid slots face east', gridOk);
check('tunnel narrows the road', approx(Track.roadHalfWidthAt(Track.tunnelS), 34, 0.5) &&
  approx(Track.roadHalfWidthAt(Track.tunnelS + 400), 46, 0.5));
// corner count, merged within 150 px (the number the title claims:
// 80 px window, 11 deg threshold — the turns a driver actually steers for)
let peaks = [];
let prev = 0, rising = false, peakS = 0, peakA = 0;
for (let s = 0; s < Track.length; s += 10) {
  const a = Math.abs(Track.turnAngleAt(s, 40));
  if (a > 0.20 && a >= prev) { rising = true; peakS = s; peakA = a; }
  else if (rising && a < prev) { peaks.push({ s: peakS, a: peakA }); rising = false; }
  prev = a;
}
const merged = peaks.filter((p, i) => i === 0 || p.s - peaks[i - 1].s > 150);
console.log('INFO merged corner zones: ' + merged.length + ' (' +
  merged.map(p => (p.a * 180 / Math.PI).toFixed(0) + 'deg').join(', ') + ')');
check('corner zones number 7..9', merged.length >= 7 && merged.length <= 9,
  'zones=' + merged.length);

// ---- car physics ----
function freshCar(modelId) {
  const pose = Track.startPose();
  return Car.makeCar(modelId, pose.x, pose.y, pose.angle);
}
{
  const car = freshCar('falcon');
  for (let i = 0; i < 120; i++) Car.updateCar(car, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 60, Track);
  check('falcon reaches 300+ px/s in 2 s flat out', car.speed > 300, 'speed=' + car.speed.toFixed(0));
}
{
  const car = freshCar('runner');
  for (let i = 0; i < 600; i++) Car.updateCar(car, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 60, Track);
  check('runner top speed under its cap', car.speed < 512 * 1.05, 'speed=' + car.speed.toFixed(0));
}
{
  // Brake from speed on the straight: 2 s flat out, then 1 s on the brake.
  // (Brake held longer than the stop acts as reverse, by design.)
  const car = freshCar('runner');
  for (let i = 0; i < 120; i++) Car.updateCar(car, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 60, Track);
  const before = car.speed;
  for (let i = 0; i < 60; i++) Car.updateCar(car, { throttle: 0, brake: 1, steer: 0, handbrake: false }, 1 / 60, Track);
  check('braking stops the car', before > 250 && car.speed < 80,
    'before=' + before.toFixed(0) + ' after=' + car.speed.toFixed(0));
}
{
  // Off-road: point the car at the grass and hold the throttle.
  const car = freshCar('spray');
  car.angle = Track.startPose().angle + Math.PI / 2; // face away from the road
  let offroadSeen = false;
  for (let i = 0; i < 300; i++) {
    Car.updateCar(car, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 60, Track);
    if (car.offroad) offroadSeen = true;
  }
  check('car leaves the road and is flagged offroad', offroadSeen);
  check('off-road speed stays well under top speed', car.speed < 200, 'speed=' + car.speed.toFixed(0));
}
{
  // Wall: drive into the barrier; the car must stay inside road + runoff.
  const car = freshCar('falcon');
  car.angle = Track.startPose().angle + Math.PI / 2;
  let maxOver = 0;
  for (let i = 0; i < 600; i++) {
    Car.updateCar(car, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 60, Track);
    const near = Track.nearest(car.x, car.y, car.hintIndex);
    maxOver = Math.max(maxOver, near.dist - (Track.roadHalfWidthAt(near.s) + Track.runoff));
  }
  check('wall clamp holds (never past runoff)', maxOver <= 2, 'over=' + maxOver.toFixed(1));
}
{
  // Drift: handbrake at speed leaves tyre marks.
  const car = freshCar('falcon');
  for (let i = 0; i < 120; i++) Car.updateCar(car, { throttle: 1, brake: 0, steer: 0, handbrake: false }, 1 / 60, Track);
  for (let i = 0; i < 60; i++) Car.updateCar(car, { throttle: 1, brake: 0, steer: 0.6, handbrake: true }, 1 / 60, Track);
  check('handbrake drift leaves tyre marks', car.marks.length > 10, 'marks=' + car.marks.length);
}

// ---- race: full sim, determinism, laps, positions ----
function driveFullRace(seed) {
  const R = makeRace(Track, Car, seed);
  R.startRace('falcon');
  let ticks = 0;
  while (R.race.state !== 'finished' && ticks < 30000) {
    const input = R.aiInput(R.race.cars[0], Track, R.race.cars[0]);
    R.step(input, Track, Car);
    ticks++;
    if (ticks % 600 === 0) {
      const positions = R.race.cars.map(c => c.position).sort((a, b) => a - b);
      if (positions.join(',') !== '1,2,3,4,5,6') {
        return { error: 'positions not a permutation at tick ' + ticks, R, ticks };
      }
    }
  }
  return { R, ticks };
}
{
  const { R, ticks, error } = driveFullRace(20261202);
  check('full race finishes', !error && R.race.state === 'finished', error || ('ticks=' + ticks));
  if (!error) {
    const player = R.race.cars[0];
    check('player ran 3 laps', player.lap === 4, 'lap=' + player.lap);
    check('results have 6 rows', (R.race.results || []).length === 6);
    check('player best lap recorded', player.bestLap > 10 && player.bestLap < 120,
      'best=' + player.bestLap.toFixed(2));
    const gaps = (R.race.results || []).map(r => r.gap);
    check('result gaps are non-negative', gaps.every(g => g >= -0.001), 'gaps=' + gaps.join(','));
    console.log('INFO race ticks=' + ticks + ' winner time=' +
      R.race.results[0].time.toFixed(2) + 's player pos=P' + player.position);
  }
}
{
  // Determinism: the same seed replays to the same results.
  const a = driveFullRace(20261202);
  const b = driveFullRace(20261202);
  const same = JSON.stringify(a.R.race.results) === JSON.stringify(b.R.race.results);
  check('same seed replays to identical results', same);
}
{
  // Shortcut guard: crossing the line without checkpoints earns no lap.
  const R = makeRace(Track, Car, 20261202);
  R.startRace('falcon');
  const player = R.race.cars[0];
  // Fast-forward the countdown.
  for (let i = 0; i < 200; i++) R.step({ throttle: 0, brake: 0, steer: 0, handbrake: false }, Track, Car);
  // Place the player just past the line with no checkpoints passed.
  const p = Track.pointAt(30);
  player.x = p.x; player.y = p.y;
  player.distance = 30;
  player.lastS = Track.length - 10;
  player.checkpoints = 0;
  R.step({ throttle: 0, brake: 0, steer: 0, handbrake: false }, Track, Car);
  check('line crossed without checkpoints earns no lap', player.lap === 1, 'lap=' + player.lap);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
