(function (global) {
  'use strict';

  function formatSec(sec) {
    var s = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function AdminDashboard() {
    this.radarCanvas = document.getElementById('adm-radar-canvas');
    this.radarCtx = this.radarCanvas ? this.radarCanvas.getContext('2d') : null;
    this.previewMaze = null;
    this.previewSeed = null;
    this.previewSize = null;
  }

  AdminDashboard.prototype.ensureRadarMaze = function (snapshot) {
    if (!snapshot) return null;
    if (this.previewSeed === snapshot.seed && this.previewSize === snapshot.size && this.previewMaze) {
      return this.previewMaze;
    }
    this.previewSeed = snapshot.seed;
    this.previewSize = snapshot.size;
    if (snapshot.size === 'infinite') {
      this.previewMaze = new global.AstrayMaze.InfiniteMazeWorld(snapshot.seed, 'infinite-braid');
    } else {
      var dim = parseInt(snapshot.size, 10) || 23;
      this.previewMaze = new global.AstrayMaze.FiniteMazeArena(dim, snapshot.seed);
    }
    return this.previewMaze;
  };

  AdminDashboard.prototype.render = function (snapshot) {
    if (!snapshot) return;

    var codeEl = document.getElementById('adm-room-code');
    var phaseEl = document.getElementById('adm-phase-label');
    var timerEl = document.getElementById('adm-timer-display');
    var redScoreEl = document.getElementById('adm-red-score');
    var blueScoreEl = document.getElementById('adm-blue-score');
    var redSlotsEl = document.getElementById('adm-red-slots');
    var blueSlotsEl = document.getElementById('adm-blue-slots');
    var seedBadgeEl = document.getElementById('adm-seed-badge');
    var btnStart = document.getElementById('btn-adm-start');
    var btnPause = document.getElementById('btn-adm-pause');

    if (codeEl) codeEl.textContent = snapshot.roomCode || '—';
    if (seedBadgeEl) seedBadgeEl.textContent = 'Semilla: ' + snapshot.seed;
    if (timerEl) timerEl.textContent = snapshot.duration > 0 ? formatSec(snapshot.remainingSec) : 'LIBRE';

    var phaseMap = {
      lobby: 'EN ESPERA',
      playing: 'EN VIVO',
      paused: 'PAUSADA',
      finished: 'FINALIZADA'
    };
    if (phaseEl) phaseEl.textContent = phaseMap[snapshot.phase] || snapshot.phase;

    if (btnStart && btnPause) {
      if (snapshot.phase === 'playing') {
        btnStart.textContent = 'Reiniciar Ronda';
        btnPause.hidden = false;
        btnPause.textContent = 'Pausar';
      } else if (snapshot.phase === 'paused') {
        btnStart.textContent = 'Reiniciar Ronda';
        btnPause.hidden = false;
        btnPause.textContent = 'Reanudar';
      } else {
        btnStart.textContent = snapshot.phase === 'finished' ? 'Jugar Siguiente Ronda' : 'Iniciar Partida';
        btnPause.hidden = true;
      }
    }

    var playersArr = [];
    var redCount = 0;
    var blueCount = 0;
    for (var id in snapshot.players) {
      if (!Object.prototype.hasOwnProperty.call(snapshot.players, id)) continue;
      var p = snapshot.players[id];
      if (!p.connected) continue;
      playersArr.push(p);
      if (p.team === 'red') redCount++;
      else blueCount++;
    }

    if (redScoreEl) redScoreEl.textContent = String(snapshot.redScore || 0);
    if (blueScoreEl) blueScoreEl.textContent = String(snapshot.blueScore || 0);
    if (redSlotsEl) redSlotsEl.textContent = redCount + '/8';
    if (blueSlotsEl) blueSlotsEl.textContent = blueCount + '/8';

    // Keep live selects synced
    var selMode = document.getElementById('adm-live-mode');
    var selSize = document.getElementById('adm-live-size');
    var selDur = document.getElementById('adm-live-duration');
    if (selMode && selMode.value !== snapshot.mode) selMode.value = snapshot.mode;
    if (selSize && selSize.value !== snapshot.size) selSize.value = snapshot.size;
    if (selDur && String(selDur.value) !== String(snapshot.duration)) selDur.value = String(snapshot.duration);

    this.renderRosterTable(playersArr, snapshot);
    this.renderHistory(snapshot.roundHistory || []);
    this.renderRadar(snapshot, playersArr);
  };

  AdminDashboard.prototype.renderRosterTable = function (playersArr, snapshot) {
    var tbody = document.getElementById('adm-players-tbody');
    if (!tbody) return;

    if (playersArr.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">Esperando a que los jugadores se conecten usando el código de sala…</td></tr>';
      return;
    }

    playersArr.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return a.name.localeCompare(b.name);
    });

    tbody.innerHTML = '';
    for (var i = 0; i < playersArr.length; i++) {
      var p = playersArr[i];
      var tr = document.createElement('tr');

      var tdRank = document.createElement('td');
      tdRank.className = 'num';
      tdRank.textContent = String(i + 1);

      var tdName = document.createElement('td');
      tdName.textContent = p.name;

      var tdTeam = document.createElement('td');
      tdTeam.className = p.team === 'red' ? 'team-label-red' : 'team-label-blue';
      tdTeam.textContent = p.team === 'red' ? 'Rojo' : 'Azul';

      var tdStatus = document.createElement('td');
      if (snapshot.phase === 'lobby') {
        tdStatus.textContent = p.ready ? 'Listo' : 'Esperando';
      } else if (p.finished) {
        tdStatus.textContent = 'Meta (' + formatSec(p.finishTimeSec) + ')';
      } else if (snapshot.mode === 'race') {
        tdStatus.textContent = (p.progress || 0) + '%';
      } else {
        tdStatus.textContent = 'Explorando';
      }

      var tdObj = document.createElement('td');
      tdObj.className = 'align-right num';
      tdObj.textContent = String(p.beacons || 0);

      var tdScore = document.createElement('td');
      tdScore.className = 'align-right num';
      tdScore.textContent = String(p.score || 0);

      var tdAct = document.createElement('td');
      tdAct.className = 'align-right';

      var btnSwap = document.createElement('button');
      btnSwap.type = 'button';
      btnSwap.className = 'btn-ghost btn-xs';
      btnSwap.textContent = p.team === 'red' ? '→ Azul' : '→ Rojo';
      btnSwap.setAttribute('data-action', 'swap');
      btnSwap.setAttribute('data-pid', p.id);
      btnSwap.setAttribute('data-target', p.team === 'red' ? 'blue' : 'red');

      var btnKick = document.createElement('button');
      btnKick.type = 'button';
      btnKick.className = 'btn-danger btn-xs';
      btnKick.style.marginLeft = '4px';
      btnKick.textContent = 'Expulsar';
      btnKick.setAttribute('data-action', 'kick');
      btnKick.setAttribute('data-pid', p.id);

      tdAct.appendChild(btnSwap);
      tdAct.appendChild(btnKick);

      tr.appendChild(tdRank);
      tr.appendChild(tdName);
      tr.appendChild(tdTeam);
      tr.appendChild(tdStatus);
      tr.appendChild(tdObj);
      tr.appendChild(tdScore);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    }
  };

  AdminDashboard.prototype.renderHistory = function (history) {
    var list = document.getElementById('adm-history-list');
    if (!list) return;
    if (!history || history.length === 0) {
      list.innerHTML = '<li class="empty-note">Aún no hay rondas finalizadas en esta sesión.</li>';
      return;
    }
    list.innerHTML = '';
    for (var i = 0; i < history.length; i++) {
      var h = history[i];
      var li = document.createElement('li');
      li.className = 'history-item';
      var left = document.createElement('span');
      left.textContent = 'Ronda ' + h.round + ' · ' + h.winner + ' (' + h.seed + ')';
      var right = document.createElement('span');
      right.className = 'num';
      right.textContent = 'Rojo ' + h.redScore + ' - ' + h.blueScore + ' Azul';
      li.appendChild(left);
      li.appendChild(right);
      list.appendChild(li);
    }
  };

  AdminDashboard.prototype.renderRadar = function (snapshot, playersArr) {
    var ctx = this.radarCtx;
    if (!ctx) return;
    var w = this.radarCanvas.width;
    var h = this.radarCanvas.height;
    var metaEl = document.getElementById('adm-radar-meta');
    if (metaEl) metaEl.textContent = playersArr.length + ' jugadores activos';

    var isLight = document.documentElement.getAttribute('data-theme') === 'light';
    ctx.fillStyle = isLight ? '#f8fafc' : '#060910';
    ctx.fillRect(0, 0, w, h);

    var maze = this.ensureRadarMaze(snapshot);
    if (!maze) return;

    var minX = 0;
    var minY = 0;
    var span = 27;

    if (snapshot.size === 'infinite') {
      // Auto-fit bounding box around active players (minimum 36x36 view)
      if (playersArr.length > 0) {
        var cx = 0;
        var cy = 0;
        var maxDist = 16;
        for (var i = 0; i < playersArr.length; i++) {
          cx += playersArr[i].x;
          cy += playersArr[i].y;
        }
        cx /= playersArr.length;
        cy /= playersArr.length;
        for (var j = 0; j < playersArr.length; j++) {
          maxDist = Math.max(maxDist, Math.abs(playersArr[j].x - cx) + 6, Math.abs(playersArr[j].y - cy) + 6);
        }
        span = Math.min(72, Math.max(32, Math.ceil(maxDist * 2)));
        minX = Math.floor(cx - span / 2);
        minY = Math.floor(cy - span / 2);
      } else {
        span = 36;
        minX = -6;
        minY = -6;
      }
    } else {
      span = maze.dimension;
      minX = 0;
      minY = 0;
    }

    var cellPx = w / span;

    // Draw maze walls
    ctx.fillStyle = isLight ? '#94a3b8' : '#1e293b';
    for (var gx = 0; gx < span; gx++) {
      for (var gy = 0; gy < span; gy++) {
        var wx = minX + gx;
        var wy = minY + gy;
        if (maze.isWallAt(wx, wy)) {
          ctx.fillRect(gx * cellPx, h - (gy + 1) * cellPx, cellPx + 0.4, cellPx + 0.4);
        }
      }
    }

    // Draw Exit or Beacons
    if (snapshot.mode === 'race' && maze.exit) {
      var ex = (maze.exit.wx - minX + 0.5) * cellPx;
      var ey = h - (maze.exit.wy - minY + 0.5) * cellPx;
      ctx.fillStyle = '#10b981';
      ctx.beginPath();
      ctx.arc(ex, ey, Math.max(5, cellPx * 0.55), 0, Math.PI * 2);
      ctx.fill();
    } else if (snapshot.size === 'infinite') {
      var cStartX = Math.floor(minX / global.AstrayMaze.CHUNK_SPAN);
      var cEndX = Math.floor((minX + span) / global.AstrayMaze.CHUNK_SPAN);
      var cStartY = Math.floor(minY / global.AstrayMaze.CHUNK_SPAN);
      var cEndY = Math.floor((minY + span) / global.AstrayMaze.CHUNK_SPAN);
      for (var chx = cStartX; chx <= cEndX; chx++) {
        for (var chy = cStartY; chy <= cEndY; chy++) {
          var chunk = maze.getChunk(chx, chy);
          var b = chunk.beacon;
          var owner = snapshot.claimedBeacons ? snapshot.claimedBeacons[b.id] : null;
          var bx = (b.wx - minX + 0.5) * cellPx;
          var by = h - (b.wy - minY + 0.5) * cellPx;
          ctx.fillStyle = owner === 'red' ? '#f43f5e' : (owner === 'blue' ? '#06b6d4' : '#f59e0b');
          ctx.fillRect(bx - 3, by - 3, 6, 6);
        }
      }
    }

    // Draw live players
    for (var k = 0; k < playersArr.length; k++) {
      var pl = playersArr[k];
      var px = (pl.x - minX + 0.5) * cellPx;
      var py = h - (pl.y - minY + 0.5) * cellPx;
      ctx.fillStyle = pl.team === 'red' ? '#e11d48' : '#0891b2';
      ctx.beginPath();
      ctx.arc(px, py, Math.max(4.5, cellPx * 0.42), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isLight ? '#0f172a' : '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = isLight ? '#0f172a' : '#f8fafc';
      ctx.font = '600 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(pl.name, px, py - 8);
    }
  };

  AdminDashboard.prototype.exportCsv = function (snapshot) {
    if (!snapshot) return;
    var rows = [['Jugador', 'Equipo', 'Balizas_Metas', 'Puntos', 'Estado', 'Tiempo_Meta_Seg']];
    for (var id in snapshot.players) {
      if (!Object.prototype.hasOwnProperty.call(snapshot.players, id)) continue;
      var p = snapshot.players[id];
      rows.push([
        '"' + String(p.name).replace(/"/g, '""') + '"',
        p.team === 'red' ? 'Equipo Rojo' : 'Equipo Azul',
        p.beacons || 0,
        p.score || 0,
        p.finished ? 'Meta' : (p.connected ? 'Activo' : 'Desconectado'),
        p.finishTimeSec != null ? p.finishTimeSec : ''
      ]);
    }
    var csv = rows.map(function (r) { return r.join(','); }).join('\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'astray-resultados-' + (snapshot.roomCode || 'sala') + '-ronda-' + snapshot.roundNumber + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  global.AstrayAdminUI = new AdminDashboard();
})(window);
