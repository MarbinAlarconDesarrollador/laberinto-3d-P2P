(function (global) {
  'use strict';

  var STORAGE_KEY = 'astray_arena_records_v1';
  var THEME_KEY = 'astray_arena_theme_v1';

  function loadTheme() {
    try {
      var saved = localStorage.getItem(THEME_KEY);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch (e) {}
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
    return 'dark';
  }

  function loadRecords() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return { bestSectors: 0, bestScore: 0, totalBeacons: 0, lastSeed: '—' };
  }

  function saveRecords(rec) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(rec));
    } catch (e) {}
  }

  function formatSec(sec) {
    var s = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  document.addEventListener('DOMContentLoaded', function () {
    var overlay = document.getElementById('shell-overlay');
    var gameHud = document.getElementById('game-hud');
    var roundModal = document.getElementById('round-modal');

    var tabs = document.querySelectorAll('.mode-tab');
    var panels = {
      solo: document.getElementById('panel-solo'),
      join: document.getElementById('panel-join'),
      admin: document.getElementById('panel-admin'),
      rules: document.getElementById('panel-rules')
    };

    var records = loadRecords();
    var currentTheme = loadTheme();
    var selectedJoinTeam = 'red';
    var toastTimer = null;
    var hudLoopId = null;

    function applyTheme(theme) {
      currentTheme = theme === 'light' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', currentTheme);
      try {
        localStorage.setItem(THEME_KEY, currentTheme);
      } catch (e) {}

      var headerBtn = document.getElementById('btn-theme-toggle');
      var hudBtn = document.getElementById('btn-hud-theme');
      if (headerBtn) {
        headerBtn.textContent = currentTheme === 'light' ? 'Modo Oscuro' : 'Modo Claro';
      }
      if (hudBtn) {
        hudBtn.textContent = currentTheme === 'light' ? 'Oscuro' : 'Claro';
      }
      if (global.AstrayEngine && typeof global.AstrayEngine.setTheme === 'function') {
        global.AstrayEngine.setTheme(currentTheme);
      }
      if (global.AstrayPeer && global.AstrayPeer.role === 'admin' && global.AstrayAdminUI) {
        global.AstrayAdminUI.render(global.AstrayPeer.state);
      }
    }
    applyTheme(currentTheme);

    function toggleTheme() {
      applyTheme(currentTheme === 'light' ? 'dark' : 'light');
    }

    var btnThemeHeader = document.getElementById('btn-theme-toggle');
    if (btnThemeHeader) btnThemeHeader.addEventListener('click', toggleTheme);
    var btnThemeHud = document.getElementById('btn-hud-theme');
    if (btnThemeHud) btnThemeHud.addEventListener('click', toggleTheme);

    function refreshSoloRecordsUI() {
      document.getElementById('solo-best-sectors').textContent = String(records.bestSectors || 0);
      document.getElementById('solo-best-score').textContent = String(records.bestScore || 0);
      document.getElementById('solo-total-beacons').textContent = String(records.totalBeacons || 0);
      document.getElementById('solo-last-seed').textContent = records.lastSeed || '—';
    }
    refreshSoloRecordsUI();

    function showToast(text) {
      var el = document.getElementById('hud-toast');
      if (!el) return;
      el.textContent = text;
      el.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () {
        el.hidden = true;
      }, 2800);
    }

    function setNotice(id, msg, tone) {
      var box = document.getElementById(id);
      if (!box) return;
      if (!msg) {
        box.hidden = true;
        return;
      }
      box.className = 'notice-bar' + (tone ? ' is-' + tone : '');
      box.textContent = msg;
      box.hidden = false;
    }

    function switchTab(target) {
      tabs.forEach(function (btn) {
        var active = btn.getAttribute('data-tab') === target;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      for (var k in panels) {
        if (Object.prototype.hasOwnProperty.call(panels, k) && panels[k]) {
          panels[k].hidden = k !== target;
        }
      }
    }

    tabs.forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchTab(btn.getAttribute('data-tab'));
      });
    });

    var btnRulesSolo = document.getElementById('btn-rules-go-solo');
    var btnRulesJoin = document.getElementById('btn-rules-go-join');
    var btnRulesAdmin = document.getElementById('btn-rules-go-admin');
    if (btnRulesSolo) btnRulesSolo.addEventListener('click', function () { switchTab('solo'); });
    if (btnRulesJoin) btnRulesJoin.addEventListener('click', function () { switchTab('join'); });
    if (btnRulesAdmin) btnRulesAdmin.addEventListener('click', function () { switchTab('admin'); });

    // Auto-read ?room=CODE invite link
    try {
      var params = new URLSearchParams(window.location.search);
      var roomParam = params.get('room');
      if (roomParam) {
        document.getElementById('join-room-input').value = roomParam.trim().toUpperCase();
        switchTab('join');
      }
    } catch (e) {}

    // ---------------- SOLO LIBRE ----------------

    document.getElementById('btn-solo-random-seed').addEventListener('click', function () {
      document.getElementById('solo-seed-input').value = global.AstrayRNG.randomSeedCode();
    });

    function launchSoloRun(overrideSeed) {
      var seedInput = document.getElementById('solo-seed-input');
      var seed = overrideSeed || seedInput.value.trim() || global.AstrayRNG.randomSeedCode();
      seedInput.value = seed;
      var style = document.getElementById('solo-style-select').value;
      var lighting = document.getElementById('solo-lighting-select').value;
      var camera = document.getElementById('solo-camera-select').value;

      records.lastSeed = seed;
      saveRecords(records);
      refreshSoloRecordsUI();

      overlay.hidden = true;
      gameHud.hidden = false;
      roundModal.hidden = true;

      document.getElementById('hud-mode-tag').textContent = 'MODO LIBRE INFINITO';
      document.getElementById('hud-seed-tag').textContent = 'Semilla: ' + seed;
      document.getElementById('hud-score-block').hidden = false;
      document.getElementById('hud-team-block').hidden = true;
      document.getElementById('btn-hud-new-maze').hidden = false;
      document.getElementById('btn-hud-admin-back').hidden = true;

      global.AstrayEngine.startSoloInfinite({
        seed: seed,
        style: style,
        lighting: lighting,
        camera: camera
      });
      startHudTimer();
      showToast('Laberinto infinito generado · ¡Explora en cualquier dirección!');
    }

    document.getElementById('btn-start-solo').addEventListener('click', function () {
      launchSoloRun();
    });

    document.getElementById('btn-hud-new-maze').addEventListener('click', function () {
      if (global.AstrayEngine.mode === 'solo') {
        var fresh = global.AstrayRNG.randomSeedCode();
        launchSoloRun(fresh);
      }
    });

    global.AstrayEngine.on('solo_beacon', function (stats) {
      records.totalBeacons = (records.totalBeacons || 0) + 1;
      if (stats.sectors > (records.bestSectors || 0)) records.bestSectors = stats.sectors;
      if (stats.score > (records.bestScore || 0)) records.bestScore = stats.score;
      saveRecords(records);
      refreshSoloRecordsUI();
      showToast('¡Baliza de sector activada! +' + (100 + Math.min(200, (stats.sectors - 1) * 15)) + ' pts');
    });

    // ---------------- HUD CONTROLS ----------------

    function updateAudioBtnLabel() {
      var btn = document.getElementById('btn-hud-audio');
      if (btn) btn.textContent = global.AstrayAudio.isMuted() ? 'Audio: Off' : 'Audio: On';
    }
    updateAudioBtnLabel();

    document.getElementById('btn-hud-camera').addEventListener('click', function () {
      var m = global.AstrayEngine.toggleCameraMode();
      showToast(m === 'tactical' ? 'Vista táctica elevada' : 'Vista de seguimiento');
    });

    document.getElementById('btn-hud-audio').addEventListener('click', function () {
      global.AstrayAudio.toggleMute();
      updateAudioBtnLabel();
    });

    global.AstrayEngine.on('toggle_audio', function () {
      global.AstrayAudio.toggleMute();
      updateAudioBtnLabel();
    });

    function returnToShell() {
      stopHudTimer();
      gameHud.hidden = true;
      roundModal.hidden = true;
      overlay.hidden = false;
      if (global.AstrayPeer.role === 'admin') {
        switchTab('admin');
        global.AstrayEngine.setPaused(true);
      } else if (global.AstrayPeer.role === 'player') {
        switchTab('join');
      } else {
        global.AstrayEngine.startPreviewScene();
      }
    }

    document.getElementById('btn-hud-menu').addEventListener('click', returnToShell);
    document.getElementById('btn-hud-admin-back').addEventListener('click', returnToShell);
    global.AstrayEngine.on('escape_pressed', function () {
      if (!overlay.hidden) return;
      returnToShell();
    });

    function startHudTimer() {
      stopHudTimer();
      hudLoopId = setInterval(function () {
        if (global.AstrayEngine.mode === 'solo') {
          var st = global.AstrayEngine.soloStats;
          document.getElementById('hud-sectors').textContent = String(st.sectors);
          document.getElementById('hud-score').textContent = String(st.score);
          document.getElementById('hud-timer').textContent = formatSec(st.elapsedSec);
        } else if (global.AstrayPeer.state) {
          var snap = global.AstrayPeer.state;
          document.getElementById('hud-red-score').textContent = String(snap.redScore || 0);
          document.getElementById('hud-blue-score').textContent = String(snap.blueScore || 0);
          document.getElementById('hud-match-timer').textContent = snap.duration > 0 ? formatSec(snap.remainingSec) : 'INF';
        }
      }, 200);
    }

    function stopHudTimer() {
      if (hudLoopId) {
        clearInterval(hudLoopId);
        hudLoopId = null;
      }
    }

    // ---------------- PLAYER P2P JOIN ----------------

    document.querySelectorAll('.team-choice').forEach(function (btn) {
      btn.addEventListener('click', function () {
        selectedJoinTeam = btn.getAttribute('data-team');
        document.querySelectorAll('.team-choice').forEach(function (b) {
          b.classList.toggle('is-selected', b === btn);
        });
      });
    });

    document.getElementById('btn-connect-room').addEventListener('click', function () {
      var code = document.getElementById('join-room-input').value.trim().toUpperCase();
      var name = document.getElementById('join-name-input').value.trim() || 'Piloto';
      setNotice('join-status-box', 'Conectando con la sala…', '');
      global.AstrayPeer.joinRoom({
        roomCode: code,
        playerName: name,
        preferredTeam: selectedJoinTeam
      });
    });

    document.getElementById('btn-disconnect-room').addEventListener('click', function () {
      global.AstrayPeer.destroy();
      document.getElementById('player-lobby-empty').hidden = false;
      document.getElementById('player-lobby-info').hidden = true;
      document.getElementById('btn-connect-room').hidden = false;
      document.getElementById('btn-disconnect-room').hidden = true;
      setNotice('join-status-box', '');
    });

    document.getElementById('btn-player-switch-team').addEventListener('click', function () {
      global.AstrayPeer.sendPlayerTeamSwitch();
    });

    document.getElementById('btn-player-ready').addEventListener('click', function () {
      var snap = global.AstrayPeer.state;
      var me = snap && snap.players ? snap.players[global.AstrayPeer.localId] : null;
      var nextReady = !(me && me.ready);
      global.AstrayPeer.sendPlayerReady(nextReady);
      document.getElementById('btn-player-ready').textContent = nextReady ? 'Cancelar Listo' : 'Marcar Listo';
    });

    function renderPlayerLobby(snap) {
      if (!snap || global.AstrayPeer.role !== 'player') return;
      document.getElementById('player-lobby-empty').hidden = true;
      document.getElementById('player-lobby-info').hidden = false;
      document.getElementById('btn-connect-room').hidden = true;
      document.getElementById('btn-disconnect-room').hidden = false;

      document.getElementById('pl-room-code').textContent = snap.roomCode;
      document.getElementById('pl-mode-label').textContent = snap.mode === 'race' ? 'Carrera' : 'Conquista Infinita';

      var redList = document.getElementById('pl-red-list');
      var blueList = document.getElementById('pl-blue-list');
      redList.innerHTML = '';
      blueList.innerHTML = '';
      var rc = 0;
      var bc = 0;

      for (var id in snap.players) {
        if (!Object.prototype.hasOwnProperty.call(snap.players, id)) continue;
        var p = snap.players[id];
        if (!p.connected) continue;
        var li = document.createElement('li');
        var nameSpan = document.createElement('span');
        nameSpan.textContent = p.name + (id === global.AstrayPeer.localId ? ' (Tú)' : '');
        var readySpan = document.createElement('span');
        readySpan.textContent = p.ready ? 'Listo' : '—';
        li.appendChild(nameSpan);
        li.appendChild(readySpan);
        if (p.team === 'red') {
          rc++;
          redList.appendChild(li);
        } else {
          bc++;
          blueList.appendChild(li);
        }
      }
      document.getElementById('pl-red-count').textContent = rc + '/8';
      document.getElementById('pl-blue-count').textContent = bc + '/8';
    }

    // ---------------- ADMIN ROOM ----------------

    document.getElementById('btn-admin-random-seed').addEventListener('click', function () {
      document.getElementById('admin-seed-input').value = global.AstrayRNG.randomSeedCode();
    });

    document.getElementById('btn-create-room').addEventListener('click', function () {
      setNotice('admin-status-box', 'Abriendo sala P2P con PeerJS…', '');
      global.AstrayPeer.createAdminRoom({
        adminName: document.getElementById('admin-name-input').value,
        roomCode: document.getElementById('admin-room-input').value,
        mode: document.getElementById('admin-mode-select').value,
        size: document.getElementById('admin-size-select').value,
        duration: document.getElementById('admin-duration-select').value,
        seed: document.getElementById('admin-seed-input').value
      });
    });

    document.getElementById('btn-copy-code').addEventListener('click', function () {
      if (!global.AstrayPeer.roomCode) return;
      navigator.clipboard && navigator.clipboard.writeText(global.AstrayPeer.roomCode);
      var btn = document.getElementById('btn-copy-code');
      btn.textContent = '¡Copiado!';
      setTimeout(function () { btn.textContent = 'Copiar código'; }, 1400);
    });

    document.getElementById('btn-copy-link').addEventListener('click', function () {
      if (!global.AstrayPeer.roomCode) return;
      var url = window.location.origin + window.location.pathname + '?room=' + encodeURIComponent(global.AstrayPeer.roomCode);
      navigator.clipboard && navigator.clipboard.writeText(url);
      var btn = document.getElementById('btn-copy-link');
      btn.textContent = '¡Enlace copiado!';
      setTimeout(function () { btn.textContent = 'Copiar enlace'; }, 1400);
    });

    document.getElementById('btn-adm-start').addEventListener('click', function () {
      global.AstrayPeer.adminStartMatch();
    });

    document.getElementById('btn-adm-pause').addEventListener('click', function () {
      global.AstrayPeer.adminTogglePause();
    });

    document.getElementById('btn-adm-new-maze').addEventListener('click', function () {
      global.AstrayPeer.adminNewMaze();
    });

    document.getElementById('btn-adm-balance').addEventListener('click', function () {
      global.AstrayPeer.adminBalanceTeams();
    });

    document.getElementById('btn-adm-export-csv').addEventListener('click', function () {
      global.AstrayAdminUI.exportCsv(global.AstrayPeer.state);
    });

    document.getElementById('btn-adm-spectate').addEventListener('click', function () {
      var snap = global.AstrayPeer.state;
      overlay.hidden = true;
      gameHud.hidden = false;
      roundModal.hidden = true;
      document.getElementById('hud-mode-tag').textContent = 'ÁRBITRO · VISTA 3D';
      document.getElementById('hud-seed-tag').textContent = 'Sala ' + snap.roomCode;
      document.getElementById('hud-score-block').hidden = true;
      document.getElementById('hud-team-block').hidden = false;
      document.getElementById('btn-hud-new-maze').hidden = true;
      document.getElementById('btn-hud-admin-back').hidden = false;

      global.AstrayEngine.startMultiplayerArena(snap, '__admin__', true);
      startHudTimer();
      showToast('Modo espectador 3D · Usa Flechas/WASD para mover la cámara libremente');
    });

    document.getElementById('btn-adm-close-room').addEventListener('click', function () {
      global.AstrayPeer.destroy();
      document.getElementById('admin-console-view').hidden = true;
      document.getElementById('admin-setup-view').hidden = false;
      setNotice('admin-status-box', '');
    });

    ['adm-live-mode', 'adm-live-size', 'adm-live-duration'].forEach(function (id) {
      document.getElementById(id).addEventListener('change', function () {
        global.AstrayPeer.adminUpdateSettings({
          mode: document.getElementById('adm-live-mode').value,
          size: document.getElementById('adm-live-size').value,
          duration: document.getElementById('adm-live-duration').value
        });
      });
    });

    document.getElementById('adm-players-tbody').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var act = btn.getAttribute('data-action');
      var pid = btn.getAttribute('data-pid');
      if (act === 'swap') {
        global.AstrayPeer.adminMovePlayer(pid, btn.getAttribute('data-target'));
      } else if (act === 'kick') {
        global.AstrayPeer.adminKickPlayer(pid);
      }
    });

    // ---------------- PEER EVENTS ----------------

    global.AstrayPeer.on('status', function (msg) {
      if (global.AstrayPeer.role === 'admin') setNotice('admin-status-box', msg, '');
      else setNotice('join-status-box', msg, '');
    });

    global.AstrayPeer.on('error', function (msg) {
      if (global.AstrayPeer.role === 'admin') setNotice('admin-status-box', msg, 'error');
      else setNotice('join-status-box', msg, 'error');
    });

    global.AstrayPeer.on('admin_ready', function (snap) {
      setNotice('admin-status-box', '');
      document.getElementById('admin-setup-view').hidden = true;
      document.getElementById('admin-console-view').hidden = false;
      global.AstrayAdminUI.render(snap);
    });

    global.AstrayPeer.on('joined', function (snap) {
      setNotice('join-status-box', 'Conectado a la sala ' + snap.roomCode + '. Esperando al administrador…', 'success');
      renderPlayerLobby(snap);
      if (snap.phase === 'playing') {
        enterMultiplayerGame(snap);
      }
    });

    global.AstrayPeer.on('host_closed', function (reason) {
      setNotice('join-status-box', reason, 'error');
      document.getElementById('player-lobby-empty').hidden = false;
      document.getElementById('player-lobby-info').hidden = true;
      document.getElementById('btn-connect-room').hidden = false;
      document.getElementById('btn-disconnect-room').hidden = true;
      if (overlay.hidden) returnToShell();
    });

    function enterMultiplayerGame(snap) {
      overlay.hidden = true;
      gameHud.hidden = false;
      roundModal.hidden = true;

      var me = snap.players[global.AstrayPeer.localId];
      var teamLabel = me && me.team === 'blue' ? 'EQUIPO AZUL' : 'EQUIPO ROJO';
      document.getElementById('hud-mode-tag').textContent = teamLabel + ' · RONDA ' + snap.roundNumber;
      document.getElementById('hud-seed-tag').textContent = 'Semilla: ' + snap.seed;
      document.getElementById('hud-score-block').hidden = true;
      document.getElementById('hud-team-block').hidden = false;
      document.getElementById('btn-hud-new-maze').hidden = true;
      document.getElementById('btn-hud-admin-back').hidden = true;

      global.AstrayEngine.startMultiplayerArena(snap, global.AstrayPeer.localId, false);
      startHudTimer();
      showToast('¡Partida iniciada! ' + (snap.mode === 'race' ? 'Llega al portal verde' : 'Captura balizas para tu equipo'));
    }

    global.AstrayPeer.on('match_started', function (snap) {
      if (global.AstrayPeer.role === 'player') {
        enterMultiplayerGame(snap);
      } else if (global.AstrayPeer.role === 'admin') {
        global.AstrayAdminUI.render(snap);
        if (overlay.hidden && global.AstrayEngine.mode === 'spectate') {
          global.AstrayEngine.startMultiplayerArena(snap, '__admin__', true);
        }
      }
    });

    global.AstrayPeer.on('state_changed', function (snap) {
      if (global.AstrayPeer.role === 'admin') {
        global.AstrayAdminUI.render(snap);
        if (global.AstrayEngine.mode === 'spectate') {
          global.AstrayEngine.setPaused(snap.phase === 'paused');
          global.AstrayEngine.syncRemotePlayers(snap, '__admin__');
          global.AstrayEngine.syncClaimedBeacons(snap.claimedBeacons || {});
        }
      } else if (global.AstrayPeer.role === 'player') {
        renderPlayerLobby(snap);
        if (global.AstrayEngine.mode === 'multiplayer') {
          global.AstrayEngine.setPaused(snap.phase === 'paused');
          global.AstrayEngine.syncRemotePlayers(snap, global.AstrayPeer.localId);
          global.AstrayEngine.syncClaimedBeacons(snap.claimedBeacons || {});
        }
      }
    });

    global.AstrayPeer.on('positions_tick', function (snap) {
      if (global.AstrayPeer.role === 'admin') {
        global.AstrayAdminUI.render(snap);
        if (global.AstrayEngine.mode === 'spectate') {
          global.AstrayEngine.syncRemotePlayers(snap, '__admin__');
        }
      } else if (global.AstrayPeer.role === 'player' && global.AstrayEngine.mode === 'multiplayer') {
        global.AstrayEngine.syncRemotePlayers(snap, global.AstrayPeer.localId);
      }
    });

    global.AstrayPeer.on('beacon_claimed', function (msg) {
      if (global.AstrayEngine.mode === 'multiplayer') {
        global.AstrayEngine.syncClaimedBeacons(global.AstrayPeer.state.claimedBeacons || {});
        if (msg.playerId === global.AstrayPeer.localId) {
          global.AstrayAudio.playBeacon();
          showToast('¡Baliza capturada para tu equipo! +100 pts');
        } else {
          showToast(msg.playerName + ' capturó una baliza (' + (msg.team === 'red' ? 'Rojo' : 'Azul') + ')');
        }
      }
    });

    global.AstrayPeer.on('match_ended', function (info) {
      global.AstrayAudio.playVictory();
      global.AstrayEngine.setPaused(true);

      if (global.AstrayPeer.role === 'player' || global.AstrayEngine.mode === 'spectate') {
        var snap = info.snapshot;
        document.getElementById('round-kicker').textContent = 'RONDA ' + snap.roundNumber + ' COMPLETADA';
        document.getElementById('round-winner-title').textContent = 'Ganador: ' + info.winner;
        document.getElementById('round-summary-text').textContent =
          (info.reason || '') + ' · Rojo ' + snap.redScore + ' vs ' + snap.blueScore + ' Azul';

        var podiumEl = document.getElementById('round-podium');
        podiumEl.innerHTML = '';
        var list = [];
        for (var id in snap.players) {
          if (Object.prototype.hasOwnProperty.call(snap.players, id)) {
            list.push(snap.players[id]);
          }
        }
        list.sort(function (a, b) { return b.score - a.score; });
        for (var i = 0; i < Math.min(6, list.length); i++) {
          var row = document.createElement('div');
          row.className = 'podium-row';
          var left = document.createElement('span');
          left.textContent = (i + 1) + '. ' + list[i].name + ' (' + (list[i].team === 'red' ? 'Rojo' : 'Azul') + ')';
          var right = document.createElement('span');
          right.className = 'num';
          right.textContent = list[i].score + ' pts';
          row.appendChild(left);
          row.appendChild(right);
          podiumEl.appendChild(row);
        }
        roundModal.hidden = false;
      }
    });

    document.getElementById('btn-round-continue').addEventListener('click', function () {
      roundModal.hidden = true;
      returnToShell();
    });
  });
})(window);
