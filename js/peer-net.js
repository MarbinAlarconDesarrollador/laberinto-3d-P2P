(function (global) {
  'use strict';

  var MAX_PER_TEAM = 8;

  function PeerManager() {
    this.role = null; // 'admin' | 'player'
    this.peer = null;
    this.roomCode = null;
    this.localId = null;
    this.hostConn = null;
    this.conns = new Map(); // admin only: peerId -> DataConnection
    this.tickTimer = null;
    this.clockTimer = null;
    this.posSendTimer = null;

    this.state = this.createEmptyState();
    this.callbacks = {};
  }

  PeerManager.MAX_PER_TEAM = MAX_PER_TEAM;

  PeerManager.prototype.createEmptyState = function () {
    return {
      roomCode: '',
      adminName: 'Admin',
      mode: 'conquest',
      size: 'infinite',
      duration: 300,
      seed: global.AstrayRNG.randomSeedCode(),
      roundNumber: 1,
      phase: 'lobby', // lobby | playing | paused | finished
      remainingSec: 300,
      redScore: 0,
      blueScore: 0,
      players: {},
      claimedBeacons: {},
      roundHistory: []
    };
  };

  PeerManager.prototype.on = function (eventName, fn) {
    this.callbacks[eventName] = fn;
  };

  PeerManager.prototype.emit = function (eventName, payload) {
    if (typeof this.callbacks[eventName] === 'function') {
      this.callbacks[eventName](payload);
    }
  };

  PeerManager.prototype.teamCount = function (team) {
    var count = 0;
    var players = this.state.players;
    for (var id in players) {
      if (Object.prototype.hasOwnProperty.call(players, id)) {
        if (players[id].connected && players[id].team === team) {
          count++;
        }
      }
    }
    return count;
  };

  PeerManager.prototype.pickAvailableTeam = function (preferred) {
    var red = this.teamCount('red');
    var blue = this.teamCount('blue');
    if (red >= MAX_PER_TEAM && blue >= MAX_PER_TEAM) return null;
    if (preferred === 'red' && red < MAX_PER_TEAM) return 'red';
    if (preferred === 'blue' && blue < MAX_PER_TEAM) return 'blue';
    return red <= blue && red < MAX_PER_TEAM ? 'red' : 'blue';
  };

  PeerManager.prototype.assignSpawnCoords = function (index) {
    // Spread up to 16 players cleanly across open spawn pad (1..3, 1..3)
    var offsets = [
      [1.0, 1.0], [2.6, 1.0], [1.0, 2.6], [2.6, 2.6],
      [1.8, 1.0], [1.0, 1.8], [2.6, 1.8], [1.8, 2.6],
      [1.8, 1.8], [1.3, 1.3], [2.3, 1.3], [1.3, 2.3],
      [2.3, 2.3], [1.5, 2.0], [2.1, 1.5], [2.0, 2.2]
    ];
    var pt = offsets[index % offsets.length];
    return { x: pt[0], y: pt[1] };
  };

  // ---------------- ADMIN HOST ----------------

  PeerManager.prototype.createAdminRoom = function (opts) {
    var self = this;
    this.destroy();

    if (typeof global.Peer === 'undefined') {
      this.emit('error', 'La librería PeerJS no pudo cargarse. Verifica tu conexión a internet.');
      return;
    }

    this.role = 'admin';
    var desiredId = (opts.roomCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!desiredId) desiredId = global.AstrayRNG.randomRoomCode();

    this.state = this.createEmptyState();
    this.state.roomCode = desiredId;
    this.state.adminName = (opts.adminName || 'Admin').trim() || 'Admin';
    this.state.mode = opts.mode || 'conquest';
    this.state.size = opts.size || 'infinite';
    this.state.duration = parseInt(opts.duration, 10);
    if (isNaN(this.state.duration)) this.state.duration = 300;
    this.state.remainingSec = this.state.duration;
    this.state.seed = (opts.seed || '').trim() || global.AstrayRNG.randomSeedCode();

    this.emit('status', 'Conectando sala P2P con PeerJS…');

    try {
      this.peer = new global.Peer(desiredId, { debug: 1 });
    } catch (err) {
      this.emit('error', 'Error al inicializar PeerJS: ' + err.message);
      return;
    }

    this.peer.on('open', function (id) {
      self.localId = id;
      self.roomCode = id;
      self.state.roomCode = id;
      self.emit('admin_ready', self.getPublicSnapshot());
    });

    this.peer.on('connection', function (conn) {
      self.handleIncomingPlayer(conn);
    });

    this.peer.on('error', function (err) {
      var msg = err && err.type === 'unavailable-id'
        ? 'Ese código de sala ya está en uso. Prueba otro o déjalo automático.'
        : 'Error de red PeerJS: ' + (err && err.message ? err.message : 'desconocido');
      self.emit('error', msg);
    });

    this.peer.on('disconnected', function () {
      self.emit('status', 'Señalización P2P desconectada. Intentando reconectar…');
      if (self.peer && !self.peer.destroyed) {
        try {
          self.peer.reconnect();
        } catch (e) {}
      }
    });
  };

  PeerManager.prototype.handleIncomingPlayer = function (conn) {
    var self = this;
    var pid = conn.peer;

    conn.on('open', function () {
      self.conns.set(pid, conn);
    });

    conn.on('data', function (msg) {
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'hello') {
        var assignedTeam = self.pickAvailableTeam(msg.preferredTeam);
        if (!assignedTeam) {
          conn.send({ type: 'rejected', reason: 'La sala está llena (8 jugadores por equipo).' });
          setTimeout(function () { try { conn.close(); } catch (e) {} }, 300);
          return;
        }
        var existingCount = Object.keys(self.state.players).length;
        var spawn = self.assignSpawnCoords(existingCount);
        var cleanName = String(msg.name || 'Piloto').trim().slice(0, 18) || 'Piloto';

        self.state.players[pid] = {
          id: pid,
          name: cleanName,
          team: assignedTeam,
          ready: false,
          connected: true,
          x: spawn.x,
          y: spawn.y,
          vx: 0,
          vy: 0,
          score: 0,
          beacons: 0,
          finished: false,
          finishTimeSec: null,
          progress: 0
        };

        conn.send({
          type: 'welcome',
          yourId: pid,
          snapshot: self.getPublicSnapshot()
        });
        self.broadcastState();
        self.emit('state_changed', self.getPublicSnapshot());
      } else if (msg.type === 'switch_team') {
        var pl = self.state.players[pid];
        if (!pl || self.state.phase === 'playing') return;
        var nextTeam = msg.team === 'blue' ? 'blue' : 'red';
        if (pl.team !== nextTeam && self.teamCount(nextTeam) < MAX_PER_TEAM) {
          pl.team = nextTeam;
          pl.ready = false;
          self.broadcastState();
          self.emit('state_changed', self.getPublicSnapshot());
        }
      } else if (msg.type === 'set_ready') {
        var pReady = self.state.players[pid];
        if (!pReady) return;
        pReady.ready = !!msg.ready;
        self.broadcastState();
        self.emit('state_changed', self.getPublicSnapshot());
      } else if (msg.type === 'pos_update') {
        var pMove = self.state.players[pid];
        if (!pMove || !pMove.connected) return;
        if (typeof msg.x === 'number' && typeof msg.y === 'number') {
          pMove.x = msg.x;
          pMove.y = msg.y;
          pMove.vx = msg.vx || 0;
          pMove.vy = msg.vy || 0;
          if (typeof msg.progress === 'number') {
            pMove.progress = msg.progress;
          }
          self.evaluatePlayerObjectives(pMove, msg);
        }
      }
    });

    conn.on('close', function () {
      self.conns.delete(pid);
      if (self.state.players[pid]) {
        self.state.players[pid].connected = false;
        self.broadcastState();
        self.emit('state_changed', self.getPublicSnapshot());
      }
    });
  };

  PeerManager.prototype.evaluatePlayerObjectives = function (player, msg) {
    if (this.state.phase !== 'playing') return;

    if (this.state.mode === 'conquest' && msg.claimBeacon) {
      var bid = String(msg.claimBeacon);
      if (!this.state.claimedBeacons[bid]) {
        this.state.claimedBeacons[bid] = player.team;
        player.beacons += 1;
        player.score += 100;
        if (player.team === 'red') this.state.redScore += 100;
        else this.state.blueScore += 100;

        this.broadcast({
          type: 'beacon_claimed',
          beaconId: bid,
          team: player.team,
          playerId: player.id,
          playerName: player.name,
          redScore: this.state.redScore,
          blueScore: this.state.blueScore
        });
        this.emit('state_changed', this.getPublicSnapshot());
      }
    } else if (this.state.mode === 'race' && msg.reachedExit && !player.finished) {
      player.finished = true;
      var finishRank = 1;
      for (var id in this.state.players) {
        if (Object.prototype.hasOwnProperty.call(this.state.players, id)) {
          if (id !== player.id && this.state.players[id].finished) finishRank++;
        }
      }
      var pts = Math.max(25, 160 - (finishRank - 1) * 15);
      player.beacons += 1;
      player.score += pts;
      player.progress = 100;
      player.finishTimeSec = this.state.duration > 0
        ? Math.max(1, this.state.duration - this.state.remainingSec)
        : Math.round((Date.now() - (this.state.startTimeMs || Date.now())) / 1000);

      if (player.team === 'red') this.state.redScore += pts;
      else this.state.blueScore += pts;

      this.broadcastState();
      this.emit('state_changed', this.getPublicSnapshot());

      // Check if everyone connected finished
      var allDone = true;
      var activeCount = 0;
      for (var pid in this.state.players) {
        if (Object.prototype.hasOwnProperty.call(this.state.players, pid)) {
          var p = this.state.players[pid];
          if (p.connected) {
            activeCount++;
            if (!p.finished) allDone = false;
          }
        }
      }
      if (activeCount > 0 && allDone) {
        this.finishMatch('Todos los jugadores completaron el laberinto');
      }
    }
  };

  PeerManager.prototype.adminUpdateSettings = function (patch) {
    if (this.role !== 'admin') return;
    if (patch.mode) this.state.mode = patch.mode;
    if (patch.size) this.state.size = patch.size;
    if (patch.duration !== undefined) {
      this.state.duration = parseInt(patch.duration, 10) || 0;
      if (this.state.phase === 'lobby') {
        this.state.remainingSec = this.state.duration;
      }
    }
    if (patch.seed) this.state.seed = patch.seed;
    this.broadcastState();
    this.emit('state_changed', this.getPublicSnapshot());
  };

  PeerManager.prototype.adminMovePlayer = function (pid, targetTeam) {
    if (this.role !== 'admin') return;
    var p = this.state.players[pid];
    if (!p || p.team === targetTeam) return;
    if (this.teamCount(targetTeam) >= MAX_PER_TEAM) {
      this.emit('error', 'El equipo destino ya alcanzó el límite de 8 jugadores.');
      return;
    }
    p.team = targetTeam;
    this.broadcastState();
    this.emit('state_changed', this.getPublicSnapshot());
  };

  PeerManager.prototype.adminKickPlayer = function (pid) {
    if (this.role !== 'admin') return;
    var conn = this.conns.get(pid);
    if (conn) {
      try {
        conn.send({ type: 'kicked', reason: 'El administrador te ha retirado de la sala.' });
        conn.close();
      } catch (e) {}
      this.conns.delete(pid);
    }
    delete this.state.players[pid];
    this.broadcastState();
    this.emit('state_changed', this.getPublicSnapshot());
  };

  PeerManager.prototype.adminBalanceTeams = function () {
    if (this.role !== 'admin') return;
    var active = [];
    for (var id in this.state.players) {
      if (Object.prototype.hasOwnProperty.call(this.state.players, id) && this.state.players[id].connected) {
        active.push(this.state.players[id]);
      }
    }
    active.sort(function (a, b) { return b.score - a.score; });
    for (var i = 0; i < active.length; i++) {
      active[i].team = i % 2 === 0 ? 'red' : 'blue';
    }
    this.broadcastState();
    this.emit('state_changed', this.getPublicSnapshot());
  };

  PeerManager.prototype.adminStartMatch = function (newSeed) {
    if (this.role !== 'admin') return;
    if (newSeed) {
      this.state.seed = newSeed;
    }
    this.state.redScore = 0;
    this.state.blueScore = 0;
    this.state.claimedBeacons = {};
    this.state.remainingSec = this.state.duration;
    this.state.startTimeMs = Date.now();
    this.state.phase = 'playing';

    var idx = 0;
    for (var id in this.state.players) {
      if (Object.prototype.hasOwnProperty.call(this.state.players, id)) {
        var p = this.state.players[id];
        if (!p.connected) {
          delete this.state.players[id];
          continue;
        }
        var spawn = this.assignSpawnCoords(idx++);
        p.x = spawn.x;
        p.y = spawn.y;
        p.vx = 0;
        p.vy = 0;
        p.score = 0;
        p.beacons = 0;
        p.finished = false;
        p.finishTimeSec = null;
        p.progress = 0;
      }
    }

    this.startHostLoops();
    this.broadcast({
      type: 'match_start',
      snapshot: this.getPublicSnapshot()
    });
    this.emit('match_started', this.getPublicSnapshot());
    this.emit('state_changed', this.getPublicSnapshot());
  };

  PeerManager.prototype.adminNewMaze = function () {
    if (this.role !== 'admin') return;
    this.state.roundNumber += 1;
    var freshSeed = global.AstrayRNG.randomSeedCode();
    this.adminStartMatch(freshSeed);
  };

  PeerManager.prototype.adminTogglePause = function () {
    if (this.role !== 'admin') return;
    if (this.state.phase === 'playing') {
      this.state.phase = 'paused';
      this.stopHostLoops();
      this.broadcastState();
      this.emit('state_changed', this.getPublicSnapshot());
    } else if (this.state.phase === 'paused') {
      this.state.phase = 'playing';
      this.startHostLoops();
      this.broadcastState();
      this.emit('state_changed', this.getPublicSnapshot());
    }
  };

  PeerManager.prototype.finishMatch = function (reason) {
    if (this.role !== 'admin' || this.state.phase === 'finished') return;
    this.state.phase = 'finished';
    this.stopHostLoops();

    var winner = 'Empate';
    if (this.state.redScore > this.state.blueScore) winner = 'Equipo Rojo';
    else if (this.state.blueScore > this.state.redScore) winner = 'Equipo Azul';

    this.state.roundHistory.unshift({
      round: this.state.roundNumber,
      mode: this.state.mode,
      seed: this.state.seed,
      redScore: this.state.redScore,
      blueScore: this.state.blueScore,
      winner: winner,
      reason: reason || 'Fin del tiempo',
      timestamp: new Date().toLocaleTimeString()
    });

    this.broadcast({
      type: 'match_end',
      reason: reason || 'Fin de la ronda',
      winner: winner,
      snapshot: this.getPublicSnapshot()
    });
    this.emit('match_ended', { winner: winner, reason: reason, snapshot: this.getPublicSnapshot() });
    this.emit('state_changed', this.getPublicSnapshot());
  };

  PeerManager.prototype.startHostLoops = function () {
    var self = this;
    this.stopHostLoops();

    this.tickTimer = setInterval(function () {
      if (self.state.phase !== 'playing') return;
      var compactPlayers = [];
      for (var id in self.state.players) {
        if (Object.prototype.hasOwnProperty.call(self.state.players, id)) {
          var p = self.state.players[id];
          if (!p.connected) continue;
          compactPlayers.push({
            id: p.id,
            name: p.name,
            team: p.team,
            x: p.x,
            y: p.y,
            vx: p.vx,
            vy: p.vy,
            score: p.score,
            beacons: p.beacons,
            finished: p.finished,
            progress: p.progress
          });
        }
      }
      self.broadcast({
        type: 'tick_positions',
        remainingSec: self.state.remainingSec,
        redScore: self.state.redScore,
        blueScore: self.state.blueScore,
        players: compactPlayers
      });
      self.emit('positions_tick', self.getPublicSnapshot());
    }, 55);

    this.clockTimer = setInterval(function () {
      if (self.state.phase !== 'playing') return;
      if (self.state.duration > 0) {
        self.state.remainingSec = Math.max(0, self.state.remainingSec - 1);
        if (self.state.remainingSec === 0) {
          self.finishMatch('Tiempo reglamentario completado');
          return;
        }
      } else {
        self.state.remainingSec += 1;
      }
      self.emit('state_changed', self.getPublicSnapshot());
    }, 1000);
  };

  PeerManager.prototype.stopHostLoops = function () {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.clockTimer) {
      clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
  };

  PeerManager.prototype.broadcast = function (msg) {
    this.conns.forEach(function (conn) {
      if (conn && conn.open) {
        try {
          conn.send(msg);
        } catch (e) {}
      }
    });
  };

  PeerManager.prototype.broadcastState = function () {
    this.broadcast({
      type: 'state_snapshot',
      snapshot: this.getPublicSnapshot()
    });
  };

  PeerManager.prototype.getPublicSnapshot = function () {
    return JSON.parse(JSON.stringify(this.state));
  };

  // ---------------- PLAYER CLIENT ----------------

  PeerManager.prototype.joinRoom = function (opts) {
    var self = this;
    this.destroy();

    if (typeof global.Peer === 'undefined') {
      this.emit('error', 'La librería PeerJS no pudo cargarse. Verifica tu conexión a internet.');
      return;
    }

    var targetCode = (opts.roomCode || '').trim().toUpperCase();
    if (!targetCode) {
      this.emit('error', 'Ingresa un código de sala válido.');
      return;
    }

    this.role = 'player';
    this.roomCode = targetCode;
    this.emit('status', 'Iniciando nodo PeerJS…');

    try {
      this.peer = new global.Peer(undefined, { debug: 1 });
    } catch (err) {
      this.emit('error', 'No se pudo iniciar PeerJS: ' + err.message);
      return;
    }

    this.peer.on('open', function (myId) {
      self.localId = myId;
      self.emit('status', 'Conectando con la sala ' + targetCode + '…');
      var conn = self.peer.connect(targetCode, { reliable: true });
      self.hostConn = conn;

      var connectTimeout = setTimeout(function () {
        if (conn && !conn.open) {
          self.emit('error', 'No se encontró la sala "' + targetCode + '" o el administrador no responde.');
        }
      }, 9000);

      conn.on('open', function () {
        clearTimeout(connectTimeout);
        conn.send({
          type: 'hello',
          name: opts.playerName || 'Piloto',
          preferredTeam: opts.preferredTeam || 'red'
        });
      });

      conn.on('data', function (msg) {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'rejected' || msg.type === 'kicked') {
          self.emit('error', msg.reason || 'Desconectado de la sala.');
          self.destroy();
          return;
        }
        if (msg.type === 'welcome') {
          self.localId = msg.yourId;
          self.state = msg.snapshot;
          self.emit('joined', self.getPublicSnapshot());
          self.emit('state_changed', self.getPublicSnapshot());
        } else if (msg.type === 'state_snapshot') {
          self.state = msg.snapshot;
          self.emit('state_changed', self.getPublicSnapshot());
        } else if (msg.type === 'match_start') {
          self.state = msg.snapshot;
          self.emit('match_started', self.getPublicSnapshot());
          self.emit('state_changed', self.getPublicSnapshot());
        } else if (msg.type === 'match_end') {
          self.state = msg.snapshot;
          self.emit('match_ended', { winner: msg.winner, reason: msg.reason, snapshot: self.getPublicSnapshot() });
          self.emit('state_changed', self.getPublicSnapshot());
        } else if (msg.type === 'beacon_claimed') {
          self.state.claimedBeacons[msg.beaconId] = msg.team;
          self.state.redScore = msg.redScore;
          self.state.blueScore = msg.blueScore;
          self.emit('beacon_claimed', msg);
        } else if (msg.type === 'tick_positions') {
          self.state.remainingSec = msg.remainingSec;
          self.state.redScore = msg.redScore;
          self.state.blueScore = msg.blueScore;
          if (Array.isArray(msg.players)) {
            for (var i = 0; i < msg.players.length; i++) {
              var rp = msg.players[i];
              if (self.state.players[rp.id]) {
                Object.assign(self.state.players[rp.id], rp);
              } else {
                self.state.players[rp.id] = rp;
              }
            }
          }
          self.emit('positions_tick', self.getPublicSnapshot());
        }
      });

      conn.on('close', function () {
        clearTimeout(connectTimeout);
        self.emit('host_closed', 'El administrador cerró la sala o se perdió la conexión.');
        self.destroy();
      });

      conn.on('error', function () {
        clearTimeout(connectTimeout);
        self.emit('error', 'Error en el canal P2P con la sala.');
      });
    });

    this.peer.on('error', function (err) {
      self.emit('error', 'Error PeerJS: ' + (err && err.message ? err.message : 'No disponible'));
    });
  };

  PeerManager.prototype.sendPlayerTeamSwitch = function () {
    if (this.role !== 'player' || !this.hostConn || !this.hostConn.open) return;
    var me = this.state.players[this.localId];
    if (!me) return;
    this.hostConn.send({ type: 'switch_team', team: me.team === 'red' ? 'blue' : 'red' });
  };

  PeerManager.prototype.sendPlayerReady = function (ready) {
    if (this.role !== 'player' || !this.hostConn || !this.hostConn.open) return;
    this.hostConn.send({ type: 'set_ready', ready: !!ready });
  };

  PeerManager.prototype.sendPlayerPosition = function (payload) {
    if (this.role !== 'player' || !this.hostConn || !this.hostConn.open) return;
    this.hostConn.send(Object.assign({ type: 'pos_update' }, payload));
  };

  PeerManager.prototype.destroy = function () {
    this.stopHostLoops();
    if (this.posSendTimer) {
      clearInterval(this.posSendTimer);
      this.posSendTimer = null;
    }
    this.conns.forEach(function (c) {
      try { c.close(); } catch (e) {}
    });
    this.conns.clear();
    if (this.hostConn) {
      try { this.hostConn.close(); } catch (e) {}
      this.hostConn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch (e) {}
      this.peer = null;
    }
    this.role = null;
    this.roomCode = null;
  };

  global.AstrayPeer = new PeerManager();
})(window);
