// render.js — Saltwind Circuit: everything the eye sees.
// One job: draw the game (track, cars, particles, HUD, menus) on a canvas.
// No simulation, no input, no race state of its own.
(function () {
  'use strict';

  var W = 1280;
  var H = 720;

  // Dusk palette. The sun is down over the sea to the south; the track
  // sits between dark headland and a last orange band on the water.
  var C = {
    landTop: '#2e2a3d', landBottom: '#3d2f2a',
    sea: '#16324a', seaDeep: '#0e2233', seaShine: '#e8722a',
    cliff: '#4a3628', sand: '#8a6f4d', grass: '#33402c',
    asphalt: '#33363e', asphaltEdge: '#c9c2ae', centreDash: '#e8d44d',
    tunnelRock: '#241d18', tunnelShade: 'rgba(10,8,14,0.45)',
    hudBar: 'rgba(10,10,20,0.78)', hudText: '#f2ead8', hudDim: '#b8ac93',
    accent: '#e8b23a', white: '#ffffff'
  };

  // Decorations, placed once per load from a fixed seed so every load
  // draws the same headland. Rejected when too close to the road.
  var decorations = null;
  var speckles = null;
  function buildDecorations(Track) {
    if (decorations) return decorations;
    var rng = mulberry32(7);
    var items = [];
    var kinds = ['palm', 'rock', 'bush', 'rock', 'flower', 'tuft'];
    for (var tries = 0; tries < 900 && items.length < 190; tries++) {
      var x = 460 + rng() * 2080;
      var y = 200 + rng() * 1300;
      var near = Track.nearest(x, y, -1);
      if (near.dist < Track.roadHalfWidthAt(near.s) + 70) continue;
      items.push({
        x: x, y: y,
        kind: kinds[Math.floor(rng() * kinds.length)],
        size: 7 + rng() * 14,
        rot: rng() * Math.PI * 2
      });
    }
    // Grass speckles: hundreds of tiny tufts and stones across the
    // headland, so the land reads as ground, not a flat fill.
    var srng = mulberry32(11);
    var dots = [];
    var tones = ['#2a3325', '#3d4a33', '#4a3d2c', '#232b21'];
    for (var s = 0; s < 500; s++) {
      var dx = 460 + srng() * 2080;
      var dy = 200 + srng() * 1300;
      var dn = Track.nearest(dx, dy, -1);
      if (dn.dist < Track.roadHalfWidthAt(dn.s) + 60) continue;
      dots.push({ x: dx, y: dy, r: 1 + srng() * 2, c: tones[Math.floor(srng() * tones.length)] });
    }
    speckles = dots;
    decorations = items;
    return items;
  }

  // Film grain: one seeded 128 px noise tile, drawn over the frame at low
  // alpha. Dusk light is grainy; the tile is fixed per load, so every
  // frame and every screenshot carries the same grain.
  var grainTile = null;
  function getGrainTile() {
    if (grainTile) return grainTile;
    var tile = document.createElement('canvas');
    tile.width = 128;
    tile.height = 128;
    var tctx = tile.getContext('2d');
    var img = tctx.createImageData(128, 128);
    var grng = mulberry32(99);
    for (var i = 0; i < img.data.length; i += 4) {
      var v = Math.floor(grng() * 255);
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    tctx.putImageData(img, 0, 0);
    grainTile = tile;
    return tile;
  }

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

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ---- world drawing ----

  function drawBackground(ctx, cam, Track) {
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, C.landTop);
    grad.addColorStop(1, C.landBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    // The sea: south of the south straight and east of the east side.
    // Drawn in world space so it stays put under the camera.
    ctx.save();
    applyCamera(ctx, cam);
    ctx.fillStyle = C.sea;
    ctx.beginPath();
    ctx.moveTo(Track.bounds.minX - 400, 1490);
    ctx.lineTo(Track.bounds.maxX + 400, 1490);
    ctx.lineTo(Track.bounds.maxX + 400, Track.bounds.maxY + 400);
    ctx.lineTo(Track.bounds.minX - 400, Track.bounds.maxY + 400);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = C.seaDeep;
    ctx.beginPath();
    ctx.moveTo(2480, 200);
    ctx.lineTo(Track.bounds.maxX + 400, 200);
    ctx.lineTo(Track.bounds.maxX + 400, 1490);
    ctx.lineTo(2480, 1490);
    ctx.closePath();
    ctx.fill();
    // Cliff edge where the land meets the sea.
    ctx.strokeStyle = C.cliff;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(Track.bounds.minX - 400, 1490);
    ctx.lineTo(Track.bounds.maxX + 400, 1490);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(2480, 200);
    ctx.lineTo(2480, 1490);
    ctx.stroke();
    // Orange shimmer on the water, deterministic from the frame number.
    ctx.strokeStyle = C.seaShine;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 2;
    for (var i = 0; i < 12; i++) {
      var sx = 600 + ((i * 173 + (drawBackground.frame || 0) * 0) % 1800);
      var sy = 1520 + (i % 4) * 22;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + 60 + (i % 3) * 30, sy);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function applyCamera(ctx, cam) {
    ctx.translate(W / 2, H / 2);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);
  }

  function drawTrack(ctx, cam, Track) {
    ctx.save();
    applyCamera(ctx, cam);
    var pts = Track.points;
    // Run-off: sand.
    ctx.beginPath();
    pts.forEach(function (p, i) {
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.strokeStyle = C.sand;
    ctx.lineWidth = (Track.roadHalf + Track.runoff) * 2;
    ctx.lineJoin = 'round';
    ctx.stroke();
    // Edge lines.
    ctx.strokeStyle = C.asphaltEdge;
    ctx.lineWidth = Track.roadHalf * 2 + 6;
    ctx.stroke();
    // Asphalt.
    ctx.strokeStyle = C.asphalt;
    ctx.lineWidth = Track.roadHalf * 2;
    ctx.stroke();
    // Centre dashes.
    ctx.strokeStyle = C.centreDash;
    ctx.lineWidth = 3;
    ctx.setLineDash([26, 34]);
    ctx.globalAlpha = 0.75;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    // Tunnel: narrowed road under a rock arch on the east side.
    var tp = Track.pointAt(Track.tunnelS);
    var tt = Track.tangentAt(Track.tunnelS);
    var nx = -tt.y;
    var ny = tt.x;
    ctx.fillStyle = C.tunnelShade;
    ctx.beginPath();
    ctx.ellipse(tp.x, tp.y, 130, Track.roadHalf + 8, Math.atan2(tt.y, tt.x), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.tunnelRock;
    for (var side = -1; side <= 1; side += 2) {
      ctx.beginPath();
      ctx.ellipse(
        tp.x + nx * side * (Track.roadHalf + 58),
        tp.y + ny * side * (Track.roadHalf + 58),
        40, 26, Math.atan2(tt.y, tt.x), 0, Math.PI * 2
      );
      ctx.fill();
    }
    // Start / finish: a checkered band across the road at s = 0.
    var sp = Track.pointAt(0);
    var st = Track.tangentAt(0);
    var snx = -st.y;
    var sny = st.x;
    var sq = 11.5;
    for (var r = -4; r < 4; r++) {
      for (var c = -1; c <= 0; c++) {
        if ((r + c) % 2 === 0) continue;
        ctx.fillStyle = '#f2f2f2';
        var cx = sp.x + st.x * c * sq + snx * r * sq;
        var cy = sp.y + st.y * c * sq + sny * r * sq;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(Math.atan2(st.y, st.x));
        ctx.fillRect(-sq / 2, -sq / 2, sq, sq);
        ctx.restore();
      }
    }
    // Decorations.
    var items = buildDecorations(Track);
    // Grass speckles first, under the larger pieces.
    for (var sp = 0; sp < speckles.length; sp++) {
      var dot = speckles[sp];
      ctx.fillStyle = dot.c;
      ctx.fillRect(dot.x - dot.r, dot.y - dot.r, dot.r * 2, dot.r * 2);
    }
    for (var i = 0; i < items.length; i++) {
      var d = items[i];
      ctx.save();
      ctx.translate(d.x, d.y);
      ctx.rotate(d.rot);
      if (d.kind === 'palm') {
        ctx.strokeStyle = '#1d2b1a';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -d.size);
        ctx.stroke();
        ctx.fillStyle = '#2f5230';
        for (var f = 0; f < 5; f++) {
          ctx.save();
          ctx.rotate((f / 5) * Math.PI * 2);
          ctx.beginPath();
          ctx.ellipse(d.size * 0.7, 0, d.size * 0.7, d.size * 0.28, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      } else if (d.kind === 'rock') {
        ctx.fillStyle = '#4d4438';
        ctx.beginPath();
        ctx.ellipse(0, 0, d.size, d.size * 0.7, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#5d5346';
        ctx.beginPath();
        ctx.ellipse(-d.size * 0.2, -d.size * 0.2, d.size * 0.55, d.size * 0.35, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (d.kind === 'flower') {
        ctx.fillStyle = '#c65a7a';
        for (var p = 0; p < 5; p++) {
          var pa = (p / 5) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(Math.cos(pa) * d.size * 0.45, Math.sin(pa) * d.size * 0.45, d.size * 0.22, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#e8b23a';
        ctx.beginPath();
        ctx.arc(0, 0, d.size * 0.2, 0, Math.PI * 2);
        ctx.fill();
      } else if (d.kind === 'tuft') {
        ctx.strokeStyle = '#46543a';
        ctx.lineWidth = 2;
        for (var b = -2; b <= 2; b++) {
          ctx.beginPath();
          ctx.moveTo(b * d.size * 0.2, 0);
          ctx.lineTo(b * d.size * 0.3, -d.size * (0.7 + Math.abs(b) * 0.08));
          ctx.stroke();
        }
      } else {
        ctx.fillStyle = C.grass;
        ctx.beginPath();
        ctx.arc(0, 0, d.size * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  function drawTyreMarks(ctx, cam, cars) {
    ctx.save();
    applyCamera(ctx, cam);
    for (var i = 0; i < cars.length; i++) {
      var marks = cars[i].marks;
      for (var j = 0; j < marks.length; j++) {
        var m = marks[j];
        ctx.strokeStyle = 'rgba(12,10,12,' + (0.55 * m.life).toFixed(3) + ')';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(m.x1, m.y1);
        ctx.lineTo(m.x2, m.y2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawCar(ctx, cam, car) {
    ctx.save();
    applyCamera(ctx, cam);
    ctx.translate(car.x, car.y);
    ctx.rotate(car.angle);
    var m = car.model;
    // Headlight cones (dusk: the lights are on).
    ctx.fillStyle = 'rgba(255, 236, 170, 0.20)';
    ctx.beginPath();
    ctx.moveTo(14, -7);
    ctx.lineTo(120, -34);
    ctx.lineTo(120, 34);
    ctx.lineTo(14, 7);
    ctx.closePath();
    ctx.fill();
    // Body by silhouette.
    ctx.fillStyle = m.colour;
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 2;
    if (m.body === 'wedge') {
      ctx.beginPath();
      ctx.moveTo(20, -9);
      ctx.lineTo(8, -9);
      ctx.lineTo(-16, -8);
      ctx.lineTo(-18, 8);
      ctx.lineTo(8, 9);
      ctx.lineTo(20, 9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (m.body === 'hatch') {
      roundRect(ctx, -18, -9, 36, 18, 9);
      ctx.fill();
      ctx.stroke();
    } else { // gt: long body with a rear fin
      roundRect(ctx, -20, -8, 40, 16, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(-21, -10, 4, 20);
    }
    // Cabin + windshield.
    ctx.fillStyle = '#1c2733';
    roundRect(ctx, -4, -6, 12, 12, 3);
    ctx.fill();
    ctx.fillStyle = '#9fc6d8';
    ctx.fillRect(6, -5, 4, 10);
    // Headlights.
    ctx.fillStyle = '#fff6c8';
    ctx.beginPath();
    ctx.arc(18, -6, 2.2, 0, Math.PI * 2);
    ctx.arc(18, 6, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // Name tag for the player, in screen space above the car.
    if (car.isPlayer) {
      var sx = (car.x - cam.x) * cam.zoom + W / 2;
      var sy = (car.y - cam.y) * cam.zoom + H / 2;
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('YOU', sx, sy - 26);
    }
  }

  // ---- HUD and screens (screen space) ----

  function drawHud(ctx, race) {
    var player = race.cars[0];
    ctx.fillStyle = C.hudBar;
    ctx.fillRect(0, 0, W, 54);
    ctx.fillStyle = C.hudText;
    ctx.textAlign = 'left';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText('SALTWIND CIRCUIT', 16, 24);
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillStyle = C.hudDim;
    ctx.fillText('dusk cliff road · 3 laps · 6 cars', 16, 43);
    // Lap counter, centred.
    ctx.textAlign = 'center';
    ctx.fillStyle = C.hudText;
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillText('LAP ' + Math.min(player.lap, 3) + '/3', W / 2, 33);
    // Speed + position + time, right.
    ctx.textAlign = 'right';
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillText(Math.round(Math.abs(player.speed) * 0.42) + ' km/h', W - 16, 33);
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillStyle = C.accent;
    ctx.fillText('P' + player.position + '/6', W - 180, 33);
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillStyle = C.hudDim;
    ctx.fillText(race.state === 'racing' || race.state === 'finished'
      ? Race_fmtTime(race.raceTime) : '0:00.000', W - 300, 33);
    // Bottom-left: laps + controls.
    ctx.textAlign = 'left';
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillStyle = C.hudDim;
    ctx.fillText(
      'BEST ' + Race_fmtTime(player.bestLap) + '   LAST ' + Race_fmtTime(player.lastLap),
      16, H - 34
    );
    ctx.fillText('Arrows / WASD drive · Space handbrake · R restart', 16, H - 14);
    drawMinimap(ctx, race);
  }

  function Race_fmtTime(t) {
    if (!t || t <= 0) return '--:--.---';
    var m = Math.floor(t / 60);
    var s = t - m * 60;
    return (m > 0 ? m + ':' : '') + s.toFixed(3).padStart(6, '0');
  }

  function drawMinimap(ctx, race) {
    var Track = race.trackRef;
    var mw = 220;
    var mh = 128;
    var mx = W - mw - 16;
    var my = H - mh - 16;
    ctx.fillStyle = 'rgba(10,10,20,0.72)';
    roundRect(ctx, mx - 6, my - 6, mw + 12, mh + 12, 8);
    ctx.fill();
    var b = Track.bounds;
    var sx = mw / (b.maxX - b.minX);
    var sy = mh / (b.maxY - b.minY);
    var sc = Math.min(sx, sy);
    function px(x) { return mx + (x - b.minX) * sc; }
    function py(y) { return my + (y - b.minY) * sc; }
    ctx.strokeStyle = '#8a8272';
    ctx.lineWidth = 3;
    ctx.beginPath();
    Track.points.forEach(function (p, i) {
      if (i === 0) ctx.moveTo(px(p.x), py(p.y)); else ctx.lineTo(px(p.x), py(p.y));
    });
    ctx.closePath();
    ctx.stroke();
    for (var i = 0; i < race.cars.length; i++) {
      var car = race.cars[i];
      ctx.fillStyle = car.isPlayer ? '#ffd94d' : car.model.colour;
      ctx.beginPath();
      ctx.arc(px(car.x), py(car.y), car.isPlayer ? 5 : 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawCountdown(ctx, race) {
    var t = race.countdownT;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(8,8,16,0.45)';
    ctx.fillRect(0, 0, W, H);
    for (var i = 0; i < 3; i++) {
      var lit = t >= i * 0.9;
      ctx.beginPath();
      ctx.arc(W / 2 - 90 + i * 90, H / 2 - 40, 34, 0, Math.PI * 2);
      ctx.fillStyle = lit ? '#e8392e' : '#3a2020';
      ctx.fill();
      ctx.strokeStyle = '#120a0a';
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    ctx.fillStyle = C.hudText;
    ctx.font = 'bold 30px system-ui, sans-serif';
    ctx.fillText(t < 2.7 ? 'GET READY' : 'GO!', W / 2, H / 2 + 60);
  }

  function drawMenu(ctx, selectedModel, Track) {
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#1a1440');
    grad.addColorStop(0.6, '#3a2030');
    grad.addColorStop(1, '#8a4a22');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f2ead8';
    ctx.font = 'bold 72px system-ui, sans-serif';
    ctx.fillText('SALTWIND CIRCUIT', W / 2, 130);
    ctx.font = '22px system-ui, sans-serif';
    ctx.fillStyle = '#e8b23a';
    ctx.fillText('A dusk cliff-road racer — 3 laps, 6 cars, 8 corners, 1 hairpin that punishes late braking', W / 2, 172);
    // Car cards.
    var models = ['falcon', 'spray', 'runner'];
    var cardW = 300;
    var gap = 30;
    var x0 = W / 2 - (cardW * 3 + gap * 2) / 2;
    for (var i = 0; i < models.length; i++) {
      var m = Saltwind.Car.MODELS[models[i]];
      var x = x0 + i * (cardW + gap);
      var y = 220;
      var sel = models[i] === selectedModel;
      ctx.fillStyle = sel ? 'rgba(232,178,58,0.22)' : 'rgba(10,10,20,0.6)';
      roundRect(ctx, x, y, cardW, 190, 12);
      ctx.fill();
      ctx.strokeStyle = sel ? '#e8b23a' : 'rgba(255,255,255,0.25)';
      ctx.lineWidth = sel ? 3 : 1;
      ctx.stroke();
      ctx.fillStyle = m.colour;
      ctx.beginPath();
      ctx.arc(x + 40, y + 42, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f2ead8';
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(m.name, x + 66, y + 50);
      var stats = [
        ['ACCEL', m.accel / 320],
        ['TOP SPEED', m.topSpeed / 520],
        ['GRIP', m.grip / 8]
      ];
      for (var s = 0; s < stats.length; s++) {
        var sy = y + 92 + s * 30;
        ctx.font = '13px system-ui, sans-serif';
        ctx.fillStyle = '#b8ac93';
        ctx.fillText(stats[s][0], x + 20, sy);
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(x + 120, sy - 10, 160, 10);
        ctx.fillStyle = m.colour;
        ctx.fillRect(x + 120, sy - 10, 160 * Math.min(1, stats[s][1]), 10);
      }
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f2ead8';
    ctx.font = '18px system-ui, sans-serif';
    ctx.fillText('Arrows / WASD — drive · Space — handbrake drift · Brake early for the hairpin · The tunnel is narrow: stay centred or scrape', W / 2, 460);
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillStyle = '#e8b23a';
    ctx.fillText('← → choose car · ENTER to race', W / 2, 520);
    ctx.font = '15px system-ui, sans-serif';
    ctx.fillStyle = '#b8ac93';
    ctx.fillText('5 rivals stay close all race · 3 laps · finish line after lap 3', W / 2, 560);
  }

  function drawFinished(ctx, race) {
    ctx.fillStyle = 'rgba(8,8,16,0.72)';
    ctx.fillRect(0, 0, W, H);
    var player = race.cars[0];
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f2ead8';
    ctx.font = 'bold 56px system-ui, sans-serif';
    ctx.fillText('FINISH — P' + player.position + '/6', W / 2, 110);
    ctx.font = '20px system-ui, sans-serif';
    ctx.fillStyle = '#e8b23a';
    ctx.fillText('Your time ' + Race_fmtTime(player.finishTime) + ' · Best lap ' + Race_fmtTime(player.bestLap), W / 2, 150);
    var rows = race.results || [];
    var y0 = 200;
    ctx.font = '18px system-ui, sans-serif';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var y = y0 + i * 44;
      ctx.textAlign = 'left';
      ctx.fillStyle = r.isPlayer ? '#ffd94d' : '#f2ead8';
      ctx.fillText(r.pos + '.', W / 2 - 300, y);
      ctx.fillText(r.name, W / 2 - 260, y);
      ctx.fillStyle = '#b8ac93';
      ctx.fillText(r.model, W / 2 - 140, y);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#f2ead8';
      ctx.fillText(
        r.finished ? Race_fmtTime(r.time) : '+' + r.gap.toFixed(1) + 's',
        W / 2 + 300, y
      );
    }
    ctx.textAlign = 'center';
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.fillStyle = '#e8b23a';
    ctx.fillText('R to race again · M for menu', W / 2, y0 + rows.length * 44 + 30);
  }

  // Particles: sparks from drifting and scraping. Visual only; spawned from
  // car state each frame with the frame number as their seed, so a frozen
  // frame keeps its sparks.
  var sparks = [];
  function drawSparks(ctx, cam, cars, frame, frozen) {
    if (!frozen) {
      for (var i = 0; i < cars.length; i++) {
        var car = cars[i];
        if (car.drifting || car.scraping) {
          var seed = (frame * 31 + i * 17) % 1000;
          var a = ((seed * 2654435761) % 360) * Math.PI / 180;
          sparks.push({
            x: car.x - Math.cos(car.angle) * 14 + Math.cos(a) * 10,
            y: car.y - Math.sin(car.angle) * 14 + Math.sin(a) * 10,
            vx: Math.cos(a) * 60, vy: Math.sin(a) * 60,
            life: 0.5
          });
        }
      }
      if (sparks.length > 300) sparks.splice(0, sparks.length - 300);
    }
    ctx.save();
    applyCamera(ctx, cam);
    for (var j = sparks.length - 1; j >= 0; j--) {
      var s = sparks[j];
      if (!frozen) {
        s.x += s.vx * 0.016;
        s.y += s.vy * 0.016;
        s.life -= 0.016;
        if (s.life <= 0) { sparks.splice(j, 1); continue; }
      }
      ctx.fillStyle = 'rgba(255,170,60,' + s.life.toFixed(2) + ')';
      ctx.beginPath();
      ctx.arc(s.x, s.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Speed lines at high speed: streaks at the screen edges, seeded by frame.
  function drawSpeedLines(ctx, player, frame) {
    var speed = Math.abs(player.speed);
    if (speed < 330) return;
    var alpha = Math.min(0.5, (speed - 330) / 300);
    ctx.strokeStyle = 'rgba(255,255,255,' + alpha.toFixed(2) + ')';
    ctx.lineWidth = 2;
    for (var i = 0; i < 14; i++) {
      var seed = (frame * 7 + i * 131) % 1000;
      var edge = seed % 4;
      var t = ((seed * 37) % 1000) / 1000;
      var len = 40 + (seed % 60);
      ctx.beginPath();
      if (edge === 0) { ctx.moveTo(t * W, 0); ctx.lineTo(t * W, len); }
      else if (edge === 1) { ctx.moveTo(t * W, H); ctx.lineTo(t * W, H - len); }
      else if (edge === 2) { ctx.moveTo(0, t * H); ctx.lineTo(len, t * H); }
      else { ctx.moveTo(W, t * H); ctx.lineTo(W - len, t * H); }
      ctx.stroke();
    }
  }

  // Main entry: draw one frame. view = { camera, mode, selectedModel, frame, frozen }.
  function draw(ctx, world, view) {
    var race = world.race;
    var Track = world.Track;
    race.trackRef = Track; // the minimap reads the track off the race
    drawBackground.frame = view.frame;
    drawBackground(ctx, view.camera, Track);
    drawTrack(ctx, view.camera, Track);
    drawTyreMarks(ctx, view.camera, race.cars);
    for (var i = 0; i < race.cars.length; i++) drawCar(ctx, view.camera, race.cars[i]);
    drawSparks(ctx, view.camera, race.cars, view.frame, view.frozen);
    if (race.state === 'racing' || race.state === 'finished') {
      drawSpeedLines(ctx, race.cars[0], view.frame);
    }
    if (race.state === 'menu') {
      drawMenu(ctx, view.selectedModel, Track);
    } else {
      drawHud(ctx, race);
      if (race.state === 'countdown') drawCountdown(ctx, race);
      if (race.state === 'finished') drawFinished(ctx, race);
    }
    // Film grain over the whole frame, last: dusk light is grainy, and
    // the seeded tile is identical on every load.
    var tile = getGrainTile();
    var pattern = ctx.createPattern(tile, 'repeat');
    ctx.save();
    ctx.globalAlpha = 0.05;
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  var Render = {
    W: W,
    H: H,
    draw: draw,
    fmtTime: Race_fmtTime
  };

  if (typeof globalThis !== 'undefined') {
    globalThis.Saltwind = globalThis.Saltwind || {};
    globalThis.Saltwind.Render = Render;
  }
})();
