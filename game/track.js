// track.js — Saltwind Circuit: the circuit itself.
// One job: describe the track (centerline, distances, widths) and answer
// geometric questions about it. No rendering, no input, no race state.
(function () {
  'use strict';

  // Control points of the closed loop, clockwise from the start/finish line.
  // The west end carries the hairpin: the road runs south on the outer leg
  // (600,1000 -> 600,1250), turns around at the bottom, and comes back north
  // on the inner leg (750,1250 -> 750,1000). The two legs sit 150 px apart,
  // so the hairpin reads as one tight U-turn, not a kink.
  var CONTROL = [
    [900, 1380],   // 0  start / finish, south straight
    [1400, 1400],  // 1  seaside straight
    [2000, 1340],  // 2  seaside straight (sea to the south)
    [2350, 1100],  // 3  east sweeper
    [2420, 700],   // 4  east side, tunnel mouth
    [2200, 380],   // 5  north-east
    [1600, 300],   // 6  north straight
    [1100, 330],   // 7  north-west
    [850, 520],    // 8  S-bend
    [700, 800],    // 9  west drop
    [600, 1000],   // 10 hairpin approach (heading south)
    [600, 1250],   // 11 hairpin bottom, west leg
    [750, 1250],   // 12 hairpin bottom, east leg
    [750, 1000],   // 13 hairpin exit (heading north)
    [1000, 1150]   // 14 rejoin descent
  ];

  var SUBDIVISIONS = 28;      // samples per control segment
  var ROAD_HALF = 46;         // normal half-width of the road, px
  var TUNNEL_HALF = 34;       // narrowed half-width through the tunnel
  var RUNOFF = 30;            // drivable run-off beyond the road edge, px

  function catmullRom(p0, p1, p2, p3, t) {
    var t2 = t * t;
    var t3 = t2 * t;
    return 0.5 * ((2 * p1) + (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  }

  // Sample the closed Catmull-Rom spline through CONTROL.
  function sampleCenterline() {
    var pts = [];
    var n = CONTROL.length;
    for (var i = 0; i < n; i++) {
      var p0 = CONTROL[(i - 1 + n) % n];
      var p1 = CONTROL[i];
      var p2 = CONTROL[(i + 1) % n];
      var p3 = CONTROL[(i + 2) % n];
      for (var j = 0; j < SUBDIVISIONS; j++) {
        var t = j / SUBDIVISIONS;
        pts.push({
          x: catmullRom(p0[0], p1[0], p2[0], p3[0], t),
          y: catmullRom(p0[1], p1[1], p2[1], p3[1], t)
        });
      }
    }
    return pts;
  }

  var POINTS = sampleCenterline();
  var COUNT = POINTS.length;

  // Rotate the samples so arc position 0 sits at control point 1, mid-way
  // along the seaside straight: the start/finish line belongs on a straight,
  // and the grid rows behind it (s < 0) must sit on that same straight,
  // facing east — not on the rejoin leg that feeds into it.
  (function rotateToStart() {
    var shift = SUBDIVISIONS; // control point 1 is one segment in
    var rotated = POINTS.slice(shift).concat(POINTS.slice(0, shift));
    for (var i = 0; i < COUNT; i++) POINTS[i] = rotated[i];
  })();

  // Cumulative arc length at each sample, and total length.
  var CUM = new Array(COUNT + 1);
  CUM[0] = 0;
  for (var i = 0; i < COUNT; i++) {
    var a = POINTS[i];
    var b = POINTS[(i + 1) % COUNT];
    CUM[i + 1] = CUM[i] + Math.hypot(b.x - a.x, b.y - a.y);
  }
  var LENGTH = CUM[COUNT];

  // Arc-length position of control point 4 (the tunnel mouth), used to place
  // the narrowed tunnel zone on the east side. Samples were rotated by one
  // segment, so control point k now sits at sample ((k - 1 + 15) % 15) * 28.
  function arcAtControl(k) {
    return CUM[(((k - 1 + CONTROL.length) % CONTROL.length) * SUBDIVISIONS)];
  }
  var TUNNEL_S = arcAtControl(4);
  var TUNNEL_SPAN = 260; // px of centerline narrowed through the tunnel

  function wrapS(s) {
    s = s % LENGTH;
    return s < 0 ? s + LENGTH : s;
  }

  function indexAtS(s) {
    s = wrapS(s);
    var lo = 0;
    var hi = COUNT;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (CUM[mid + 1] < s) lo = mid + 1; else hi = mid;
    }
    return lo % COUNT;
  }

  function pointAt(s) {
    var i = indexAtS(s);
    var j = (i + 1) % COUNT;
    var segLen = CUM[i + 1] - CUM[i];
    var f = segLen > 0 ? (wrapS(s) - CUM[i]) / segLen : 0;
    if (f < 0) f = 0;
    if (f > 1) f = 1;
    return {
      x: POINTS[i].x + (POINTS[j].x - POINTS[i].x) * f,
      y: POINTS[i].y + (POINTS[j].y - POINTS[i].y) * f
    };
  }

  function tangentAt(s) {
    var a = pointAt(s - 2);
    var b = pointAt(s + 2);
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
  }

  // Half-width of the road at arc position s. Narrowed through the tunnel.
  function roadHalfWidthAt(s) {
    var d = Math.abs(wrapS(s - TUNNEL_S));
    if (d > LENGTH / 2) d = LENGTH - d;
    if (d >= TUNNEL_SPAN) return ROAD_HALF;
    var f = d / TUNNEL_SPAN; // 0 at the mouth, 1 at the edge of the zone
    var smooth = f * f * (3 - 2 * f);
    return TUNNEL_HALF + (ROAD_HALF - TUNNEL_HALF) * smooth;
  }

  // Nearest centerline sample to (x, y). hintIndex is the caller's last
  // known index (searches a window around it); -1 searches the whole track.
  function nearest(x, y, hintIndex) {
    var best = -1;
    var bestD2 = Infinity;
    function consider(i) {
      var p = POINTS[i];
      var dx = p.x - x;
      var dy = p.y - y;
      var d2 = dx * dx + dy * dy;
      if (d2 < bestD2) { bestD2 = d2; best = i; }
    }
    if (typeof hintIndex === 'number' && hintIndex >= 0) {
      for (var k = -60; k <= 60; k++) {
        consider((hintIndex + k + COUNT) % COUNT);
      }
    } else {
      for (var i = 0; i < COUNT; i++) consider(i);
    }
    return { index: best, dist: Math.sqrt(bestD2), s: CUM[best] };
  }

  // Signed turn angle (radians) across a window centred at s.
  function turnAngleAt(s, halfWindow) {
    var t1 = tangentAt(s - halfWindow);
    var t2 = tangentAt(s + halfWindow);
    var cross = t1.x * t2.y - t1.y * t2.x;
    var dot = t1.x * t2.x + t1.y * t2.y;
    return Math.atan2(cross, dot);
  }

  // Corners: local maxima of |turn angle| over a 60 px window, above 0.30 rad.
  function corners() {
    var out = [];
    var step = 20; // px along the track
    var prev = 0;
    var prevS = 0;
    var rising = false;
    for (var s = 0; s < LENGTH; s += step) {
      var a = Math.abs(turnAngleAt(s, 30));
      if (a > 0.30 && a > prev) {
        rising = true;
        prevS = s;
      } else if (rising && a <= prev) {
        out.push({ s: prevS, angle: prev });
        rising = false;
      }
      prev = a;
    }
    return out;
  }

  // Start pose: on the line, facing along the track.
  function startPose() {
    var p = pointAt(0);
    var t = tangentAt(0);
    return { x: p.x, y: p.y, angle: Math.atan2(t.y, t.x) };
  }

  // Grid slot i (0..5): two columns, three rows behind the line.
  function gridSlot(i) {
    var row = Math.floor(i / 2);
    var col = i % 2 === 0 ? -1 : 1;
    var back = 55 + row * 62;
    var p = pointAt(-back);
    var t = tangentAt(-back);
    var nx = -t.y;
    var ny = t.x;
    return {
      x: p.x + nx * col * 30,
      y: p.y + ny * col * 30,
      angle: Math.atan2(t.y, t.x)
    };
  }

  var Track = {
    controlPoints: CONTROL,
    points: POINTS,
    count: COUNT,
    length: LENGTH,
    roadHalf: ROAD_HALF,
    runoff: RUNOFF,
    tunnelS: TUNNEL_S,
    wrapS: wrapS,
    pointAt: pointAt,
    tangentAt: tangentAt,
    roadHalfWidthAt: roadHalfWidthAt,
    nearest: nearest,
    turnAngleAt: turnAngleAt,
    corners: corners,
    startPose: startPose,
    gridSlot: gridSlot,
    bounds: { minX: 430, maxX: 2570, minY: 170, maxY: 1530 }
  };

  if (typeof globalThis !== 'undefined') {
    globalThis.Saltwind = globalThis.Saltwind || {};
    globalThis.Saltwind.Track = Track;
  }
})();
