(function (global) {
  'use strict';

  var b2World = Box2D.Dynamics.b2World;
  var b2FixtureDef = Box2D.Dynamics.b2FixtureDef;
  var b2BodyDef = Box2D.Dynamics.b2BodyDef;
  var b2Body = Box2D.Dynamics.b2Body;
  var b2CircleShape = Box2D.Collision.Shapes.b2CircleShape;
  var b2PolygonShape = Box2D.Collision.Shapes.b2PolygonShape;
  var b2ContactListener = Box2D.Dynamics.b2ContactListener;
  var b2Vec2 = Box2D.Common.Math.b2Vec2;

  var BALL_RADIUS = 0.26;
  var CHUNK_SPAN = global.AstrayMaze.CHUNK_SPAN;

  function makeSphereSkinTexture(baseHex, stripeHex) {
    var c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    var ctx = c.getContext('2d');
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 256, 128);

    // Metallic longitudinal bands so ball rolling rotation is clearly visible
    ctx.fillStyle = stripeHex;
    ctx.fillRect(0, 50, 256, 28);
    ctx.fillRect(114, 0, 28, 128);
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(0, 18, 256, 8);
    ctx.fillRect(0, 102, 256, 8);

    var tex = new THREE.Texture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function makeNameplateTexture(name, team) {
    var c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    var ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 256, 64);

    ctx.save();
    ctx.translate(0, 64);
    ctx.scale(1, -1);
    ctx.fillStyle = 'rgba(7, 10, 17, 0.86)';
    ctx.fillRect(10, 10, 236, 44);
    ctx.strokeStyle = team === 'red' ? '#f43f5e' : (team === 'blue' ? '#06b6d4' : '#f59e0b');
    ctx.lineWidth = 3;
    ctx.strokeRect(10, 10, 236, 44);

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(name || 'Piloto').slice(0, 14), 128, 33);
    ctx.restore();

    var tex = new THREE.Texture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function detectSoftwareRenderer(renderer) {
    try {
      var gl = renderer.getContext();
      if (!gl) return true;
      var ext = gl.getExtension('WEBGL_debug_renderer_info');
      var rName = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
      return /SwiftShader|llvmpipe|Software|Microsoft Basic Render/i.test(rName);
    } catch (e) {
      return false;
    }
  }

  function GameEngine() {
    this.stageEl = document.getElementById('webgl-stage');
    this.minimapCanvas = document.getElementById('hud-minimap');
    this.minimapCtx = this.minimapCanvas ? this.minimapCanvas.getContext('2d') : null;

    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.keyLight = null;
    this.playerLight = null;
    this.isSoftware = false;

    this.world = null;
    this.maze = null; // InfiniteMazeWorld or FiniteMazeArena
    this.isInfinite = true;

    this.ballBody = null;
    this.ballMesh = null;
    this.ballRingMesh = null;
    this.exitMesh = null;

    this.loadedChunks = new Map(); // key -> { meshGroup, bodies[], beaconMesh }
    this.visitedCells = new Set(); // "wx,wy" for fog-of-war minimap
    this.remoteMeshes = new Map(); // peerId -> { group, sphere, ring, label, targetX, targetY, team }

    this.active = false;
    this.paused = false;
    this.mode = 'menu'; // 'menu' | 'solo' | 'multiplayer' | 'spectate'
    this.multiMode = 'conquest'; // 'conquest' | 'race'
    this.lightingPreset = 'torch';
    this.theme = 'dark';
    this.cameraMode = 'chase'; // 'chase' | 'tactical'
    this.spectateTargetId = null;

    this.keysDown = {};
    this.touchVec = { x: 0, y: 0 };
    this.rafId = null;
    this.lastFrameMs = performance.now();
    this.lastNetSyncMs = 0;

    // Solo run stats
    this.soloStats = {
      seed: '',
      style: 'infinite-braid',
      sectors: 0,
      score: 0,
      streak: 0,
      elapsedSec: 0,
      claimedBeacons: {}
    };

    // Shared textures
    this.brickTex = THREE.ImageUtils.loadTexture('./assets/aistudio/brick_15c52269.png');
    this.concreteTex = THREE.ImageUtils.loadTexture('./assets/aistudio/concrete_acbd25ec.png');
    this.ballSoloTex = THREE.ImageUtils.loadTexture('./assets/aistudio/ball_15a2d7c2.png');
    this.ballRedTex = makeSphereSkinTexture('#be123c', '#fda4af');
    this.ballBlueTex = makeSphereSkinTexture('#0e7490', '#67e8f9');

    this.concreteTex.wrapS = THREE.RepeatWrapping;
    this.concreteTex.wrapT = THREE.RepeatWrapping;

    this.callbacks = {};
    this.initRenderer();
    this.bindInputs();
    this.startPreviewScene();
    this.startLoop();
  }

  GameEngine.prototype.on = function (name, fn) {
    this.callbacks[name] = fn;
  };

  GameEngine.prototype.emit = function (name, payload) {
    if (typeof this.callbacks[name] === 'function') {
      this.callbacks[name](payload);
    }
  };

  GameEngine.prototype.initRenderer = function () {
    var self = this;
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true });
      this.isSoftware = detectSoftwareRenderer(this.renderer);
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.stageEl.innerHTML = '';
      this.stageEl.appendChild(this.renderer.domElement);

      this.renderer.domElement.addEventListener('webglcontextlost', function (e) {
        e.preventDefault();
        var errBanner = document.getElementById('webgl-error-banner');
        if (errBanner) errBanner.hidden = false;
      });
      this.renderer.domElement.addEventListener('webglcontextrestored', function () {
        var errBanner = document.getElementById('webgl-error-banner');
        if (errBanner) errBanner.hidden = true;
      });
    } catch (err) {
      var errBanner = document.getElementById('webgl-error-banner');
      if (errBanner) errBanner.hidden = false;
    }

    window.addEventListener('resize', function () {
      if (!self.renderer || !self.camera) return;
      self.renderer.setSize(window.innerWidth, window.innerHeight);
      self.camera.aspect = window.innerWidth / window.innerHeight;
      self.camera.updateProjectionMatrix();
      self.updateTouchVisibility();
    });
  };

  GameEngine.prototype.bindInputs = function () {
    var self = this;
    window.addEventListener('keydown', function (e) {
      var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      var code = e.code || e.key;
      self.keysDown[code] = true;

      if (self.active) {
        if (code === 'KeyC' || code === 'c') {
          self.toggleCameraMode();
        } else if (code === 'KeyM' || code === 'm') {
          self.emit('toggle_audio');
        } else if (code === 'Escape') {
          self.emit('escape_pressed');
        }
      }
    });

    window.addEventListener('keyup', function (e) {
      var code = e.code || e.key;
      self.keysDown[code] = false;
    });

    // Touch Virtual Stick
    var touchBase = document.getElementById('touch-stick-base');
    var touchKnob = document.getElementById('touch-stick-knob');
    if (touchBase && touchKnob) {
      var dragging = false;
      var maxDist = 38;
      var updateStick = function (clientX, clientY) {
        var rect = touchBase.getBoundingClientRect();
        var cx = rect.left + rect.width / 2;
        var cy = rect.top + rect.height / 2;
        var dx = clientX - cx;
        var dy = clientY - cy;
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > maxDist) {
          dx = (dx / dist) * maxDist;
          dy = (dy / dist) * maxDist;
        }
        touchKnob.style.transform = 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px))';
        self.touchVec.x = dx / maxDist;
        self.touchVec.y = -dy / maxDist; // Screen Y down -> world Y down (negative +Y)
      };
      var resetStick = function () {
        dragging = false;
        touchKnob.style.transform = 'translate(-50%, -50%)';
        self.touchVec.x = 0;
        self.touchVec.y = 0;
      };
      touchBase.addEventListener('pointerdown', function (e) {
        dragging = true;
        touchBase.setPointerCapture(e.pointerId);
        updateStick(e.clientX, e.clientY);
      });
      touchBase.addEventListener('pointermove', function (e) {
        if (dragging) updateStick(e.clientX, e.clientY);
      });
      touchBase.addEventListener('pointerup', resetStick);
      touchBase.addEventListener('pointercancel', resetStick);
    }
  };

  GameEngine.prototype.getMoveAxis = function () {
    var x = 0;
    var y = 0;
    if (this.keysDown['ArrowLeft'] || this.keysDown['KeyA'] || this.keysDown['KeyH']) x -= 1;
    if (this.keysDown['ArrowRight'] || this.keysDown['KeyD'] || this.keysDown['KeyL']) x += 1;
    if (this.keysDown['ArrowUp'] || this.keysDown['KeyW'] || this.keysDown['KeyK']) y += 1;
    if (this.keysDown['ArrowDown'] || this.keysDown['KeyS'] || this.keysDown['KeyJ']) y -= 1;

    x += this.touchVec.x;
    y += this.touchVec.y;

    var len = Math.sqrt(x * x + y * y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return [x, y];
  };

  GameEngine.prototype.toggleCameraMode = function () {
    this.cameraMode = this.cameraMode === 'chase' ? 'tactical' : 'chase';
    return this.cameraMode;
  };

  GameEngine.prototype.setupScene = function (lightingPreset) {
    this.lightingPreset = lightingPreset || 'torch';
    this.scene = new THREE.Scene();

    var isLight = this.theme === 'light';
    var fogColor = isLight ? 0xdbe5f3 : 0x070a11;
    var fogDensity = 0.045;
    var ambColor = isLight ? 0x94a3b8 : 0x334155;
    var dirIntensity = isLight ? 0.85 : 0.55;
    var pointIntensity = 1.45;
    var pointDist = 18;

    if (this.lightingPreset === 'bright') {
      fogDensity = isLight ? 0.01 : 0.014;
      ambColor = isLight ? 0xcbd5e1 : 0x64748b;
      dirIntensity = isLight ? 1.15 : 1.0;
      pointIntensity = 0.9;
      pointDist = 26;
    } else if (this.lightingPreset === 'abyss') {
      fogDensity = 0.085;
      ambColor = isLight ? 0x64748b : 0x161e2e;
      dirIntensity = isLight ? 0.45 : 0.25;
      pointIntensity = 1.8;
      pointDist = 12;
    }

    this.scene.fog = new THREE.FogExp2(fogColor, fogDensity);
    if (this.renderer) {
      this.renderer.setClearColorHex(fogColor, 1);
    }

    var amb = new THREE.AmbientLight(ambColor);
    this.ambLight = amb;
    this.scene.add(amb);

    this.keyLight = new THREE.DirectionalLight(0xffe6c2, dirIntensity);
    this.keyLight.position.set(16, -22, 30);
    this.scene.add(this.keyLight);

    this.playerLight = new THREE.PointLight(0xfff1d6, pointIntensity, pointDist);
    this.playerLight.position.set(1, 1, 2.6);
    this.scene.add(this.playerLight);

    var aspect = window.innerWidth / window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(58, aspect, 0.3, 160);
    this.camera.position.set(1, -2.2, 6.2);
    this.camera.lookAt(new THREE.Vector3(1, 1, 0));
    this.scene.add(this.camera);

    this.loadedChunks.clear();
    this.remoteMeshes.clear();
    this.visitedCells.clear();
    this.exitMesh = null;
  };

  GameEngine.prototype.setupPhysics = function () {
    this.world = new b2World(new b2Vec2(0, 0), true);
    var listener = new b2ContactListener();
    listener.PostSolve = function (contact, impulse) {
      if (!impulse || !impulse.normalImpulses) return;
      var imp = impulse.normalImpulses[0];
      if (imp > 0.14) {
        global.AstrayAudio.playBump(imp);
      }
    };
    this.world.SetContactListener(listener);
  };

  GameEngine.prototype.createLocalBall = function (x, y, team) {
    var bodyDef = new b2BodyDef();
    bodyDef.type = b2Body.b2_dynamicBody;
    bodyDef.position.Set(x, y);
    bodyDef.linearDamping = 0.0;
    this.ballBody = this.world.CreateBody(bodyDef);

    var fixDef = new b2FixtureDef();
    fixDef.density = 1.0;
    fixDef.friction = 0.0;
    fixDef.restitution = 0.28;
    fixDef.shape = new b2CircleShape(BALL_RADIUS);
    this.ballBody.CreateFixture(fixDef);

    var tex = team === 'red' ? this.ballRedTex : (team === 'blue' ? this.ballBlueTex : this.ballSoloTex);
    var geo = new THREE.SphereGeometry(BALL_RADIUS, 24, 16);
    var mat = new THREE.MeshPhongMaterial({
      map: tex,
      shininess: 65,
      specular: 0x64748b
    });
    this.ballMesh = new THREE.Mesh(geo, mat);
    this.ballMesh.position.set(x, y, BALL_RADIUS);
    this.scene.add(this.ballMesh);

    // Subtle ground indicator ring beneath player's sphere
    var ringColor = team === 'red' ? 0xf43f5e : (team === 'blue' ? 0x06b6d4 : 0xf59e0b);
    var ringGeo = new THREE.TorusGeometry(BALL_RADIUS * 1.45, 0.03, 8, 24);
    var ringMat = new THREE.MeshBasicMaterial({ color: ringColor });
    this.ballRingMesh = new THREE.Mesh(ringGeo, ringMat);
    this.ballRingMesh.position.set(x, y, 0.03);
    this.scene.add(this.ballRingMesh);
  };

  // ---------------- MENU LIVE 3D PREVIEW ----------------

  GameEngine.prototype.startPreviewScene = function () {
    this.active = false;
    this.mode = 'menu';
    this.isInfinite = true;
    this.maze = new global.AstrayMaze.InfiniteMazeWorld('PREVIEW-ARENA', 'infinite-chambers');
    this.setupScene('bright');
    this.world = null;
    this.ballBody = null;
    this.ballMesh = null;
    this.ballRingMesh = null;

    for (var cx = -1; cx <= 1; cx++) {
      for (var cy = -1; cy <= 1; cy++) {
        this.mountInfiniteChunk(cx, cy, false);
      }
    }
    this.camera.position.set(6, -6, 13);
    this.camera.lookAt(new THREE.Vector3(6, 6, 0));
  };

  // ---------------- SOLO INFINITE MODE ----------------

  GameEngine.prototype.startSoloInfinite = function (opts) {
    var seed = (opts.seed || '').trim() || global.AstrayRNG.randomSeedCode();
    var style = opts.style || 'infinite-braid';
    var lighting = opts.lighting || 'torch';
    this.cameraMode = opts.camera || 'chase';

    this.mode = 'solo';
    this.isInfinite = true;
    this.paused = false;
    this.active = true;
    this.maze = new global.AstrayMaze.InfiniteMazeWorld(seed, style);

    this.soloStats = {
      seed: seed,
      style: style,
      sectors: 0,
      score: 0,
      streak: 0,
      elapsedSec: 0,
      claimedBeacons: {}
    };

    this.setupScene(lighting);
    this.setupPhysics();
    this.createLocalBall(1, 1, 'solo');
    this.syncInfiniteChunksAround(1, 1);

    this.camera.position.set(1, -2.5, 6.5);
    this.playerLight.position.set(1, 1, 2.5);
    this.updateTouchVisibility();
  };

  // ---------------- MULTIPLAYER / SPECTATE ----------------

  GameEngine.prototype.startMultiplayerArena = function (snapshot, localPeerId, isSpectator) {
    this.mode = isSpectator ? 'spectate' : 'multiplayer';
    this.multiMode = snapshot.mode || 'conquest';
    this.paused = snapshot.phase === 'paused';
    this.active = true;
    this.cameraMode = isSpectator ? 'tactical' : 'chase';

    this.setupScene('bright');
    this.setupPhysics();

    if (snapshot.size === 'infinite') {
      this.isInfinite = true;
      this.maze = new global.AstrayMaze.InfiniteMazeWorld(snapshot.seed, 'infinite-braid');
    } else {
      this.isInfinite = false;
      var dim = parseInt(snapshot.size, 10) || 23;
      this.maze = new global.AstrayMaze.FiniteMazeArena(dim, snapshot.seed);
      this.mountFiniteArena(this.maze);
    }

    if (!isSpectator) {
      var me = snapshot.players[localPeerId];
      var sx = me ? me.x : 1;
      var sy = me ? me.y : 1;
      var team = me ? me.team : 'red';
      this.createLocalBall(sx, sy, team);
      if (this.isInfinite) {
        this.syncInfiniteChunksAround(sx, sy);
      }
      this.camera.position.set(sx, sy - 3, 6.5);
    } else {
      this.ballBody = null;
      this.ballMesh = null;
      this.ballRingMesh = null;
      if (this.isInfinite) {
        this.syncInfiniteChunksAround(6, 6);
      }
      this.camera.position.set(6, -4, 15);
    }

    this.syncRemotePlayers(snapshot, localPeerId);
    this.syncClaimedBeacons(snapshot.claimedBeacons || {});
    this.updateTouchVisibility();
  };

  GameEngine.prototype.updateTouchVisibility = function () {
    var pad = document.getElementById('touch-pad');
    if (!pad) return;
    var isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0 || window.innerWidth < 768;
    pad.hidden = !(this.active && this.mode !== 'spectate' && isTouch);
  };

  // ---------------- CHUNK MOUNT / UNMOUNT ----------------

  GameEngine.prototype.mountInfiniteChunk = function (cx, cy, withPhysics) {
    var key = cx + ',' + cy;
    if (this.loadedChunks.has(key)) return;

    var chunk = this.maze.getChunk(cx, cy);
    var group = new THREE.Object3D();
    var mergedWalls = new THREE.Geometry();
    var boxGeo = new THREE.CubeGeometry(1, 1, 1, 1, 1, 1);
    var bodies = [];

    var fixDef = null;
    var bodyDef = null;
    if (withPhysics && this.world) {
      bodyDef = new b2BodyDef();
      bodyDef.type = b2Body.b2_staticBody;
      fixDef = new b2FixtureDef();
      fixDef.shape = new b2PolygonShape();
      fixDef.shape.SetAsBox(0.5, 0.5);
    }

    for (var lx = 0; lx < CHUNK_SPAN; lx++) {
      for (var ly = 0; ly < CHUNK_SPAN; ly++) {
        if (chunk.grid[lx][ly] === 1) {
          var wx = cx * CHUNK_SPAN + lx;
          var wy = cy * CHUNK_SPAN + ly;
          var m = new THREE.Mesh(boxGeo);
          m.position.set(wx, wy, 0.5);
          THREE.GeometryUtils.merge(mergedWalls, m);

          if (withPhysics && this.world) {
            bodyDef.position.x = wx;
            bodyDef.position.y = wy;
            var b = this.world.CreateBody(bodyDef);
            b.CreateFixture(fixDef);
            bodies.push(b);
          }
        }
      }
    }

    var wallMat = new THREE.MeshPhongMaterial({ map: this.brickTex, shininess: 18 });
    var wallMesh = new THREE.Mesh(mergedWalls, wallMat);
    group.add(wallMesh);

    // Chunk floor
    var floorGeo = new THREE.PlaneGeometry(CHUNK_SPAN, CHUNK_SPAN, 1, 1);
    var floorTex = this.concreteTex;
    floorTex.repeat.set(CHUNK_SPAN / 2, CHUNK_SPAN / 2);
    var floorMat = new THREE.MeshPhongMaterial({ map: floorTex, shininess: 10 });
    var floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.set(cx * CHUNK_SPAN + (CHUNK_SPAN - 1) / 2, cy * CHUNK_SPAN + (CHUNK_SPAN - 1) / 2, 0);
    floorMesh.rotation.x = Math.PI / 2;
    group.add(floorMesh);

    // Sector Beacon
    var beaconMesh = null;
    if (this.mode !== 'menu' && (this.mode === 'solo' || this.multiMode === 'conquest')) {
      var bObj = new THREE.Object3D();
      var baseMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
      var ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.05, 8, 20), baseMat);
      var core = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), new THREE.MeshPhongMaterial({
        color: 0xfbbf24,
        emissive: 0x78350f,
        shininess: 80
      }));
      core.position.z = 0.45;
      ring.position.z = 0.06;
      bObj.add(ring);
      bObj.add(core);
      bObj.position.set(chunk.beacon.wx, chunk.beacon.wy, 0);
      group.add(bObj);
      beaconMesh = { root: bObj, core: core, ring: ring, ringMat: baseMat, coreMat: core.material, data: chunk.beacon };
    }

    this.scene.add(group);
    this.loadedChunks.set(key, {
      cx: cx,
      cy: cy,
      group: group,
      bodies: bodies,
      beaconMesh: beaconMesh
    });
  };

  GameEngine.prototype.syncInfiniteChunksAround = function (wx, wy) {
    var pcx = Math.floor(wx / CHUNK_SPAN);
    var pcy = Math.floor(wy / CHUNK_SPAN);
    var radius = this.isSoftware ? 1 : 2;

    for (var dx = -radius; dx <= radius; dx++) {
      for (var dy = -radius; dy <= radius; dy++) {
        this.mountInfiniteChunk(pcx + dx, pcy + dy, true);
      }
    }

    // Unload distant chunks to keep memory & draw calls constant forever
    var toRemove = [];
    this.loadedChunks.forEach(function (entry, key) {
      if (Math.max(Math.abs(entry.cx - pcx), Math.abs(entry.cy - pcy)) > radius + 1) {
        toRemove.push(key);
      }
    });

    for (var i = 0; i < toRemove.length; i++) {
      var k = toRemove[i];
      var cEntry = this.loadedChunks.get(k);
      this.scene.remove(cEntry.group);
      if (this.world && cEntry.bodies) {
        for (var j = 0; j < cEntry.bodies.length; j++) {
          this.world.DestroyBody(cEntry.bodies[j]);
        }
      }
      this.loadedChunks.delete(k);
    }

    // Apply existing claimed beacon colors on newly mounted chunks
    if (this.mode === 'solo') {
      this.syncClaimedBeacons(this.soloStats.claimedBeacons);
    } else if (global.AstrayPeer && global.AstrayPeer.state) {
      this.syncClaimedBeacons(global.AstrayPeer.state.claimedBeacons || {});
    }
  };

  GameEngine.prototype.mountFiniteArena = function (arena) {
    var dim = arena.dimension;
    var merged = new THREE.Geometry();
    var boxGeo = new THREE.CubeGeometry(1, 1, 1, 1, 1, 1);

    var bodyDef = new b2BodyDef();
    bodyDef.type = b2Body.b2_staticBody;
    var fixDef = new b2FixtureDef();
    fixDef.shape = new b2PolygonShape();
    fixDef.shape.SetAsBox(0.5, 0.5);

    for (var x = 0; x < dim; x++) {
      for (var y = 0; y < dim; y++) {
        if (arena.grid[x][y] === 1) {
          var m = new THREE.Mesh(boxGeo);
          m.position.set(x, y, 0.5);
          THREE.GeometryUtils.merge(merged, m);

          bodyDef.position.x = x;
          bodyDef.position.y = y;
          this.world.CreateBody(bodyDef).CreateFixture(fixDef);
        }
      }
    }

    var wallMesh = new THREE.Mesh(merged, new THREE.MeshPhongMaterial({ map: this.brickTex, shininess: 20 }));
    this.scene.add(wallMesh);

    var floorGeo = new THREE.PlaneGeometry(dim + 4, dim + 4, 1, 1);
    this.concreteTex.repeat.set(dim / 2, dim / 2);
    var floorMesh = new THREE.Mesh(floorGeo, new THREE.MeshPhongMaterial({ map: this.concreteTex, shininess: 10 }));
    floorMesh.position.set((dim - 1) / 2, (dim - 1) / 2, 0);
    floorMesh.rotation.x = Math.PI / 2;
    this.scene.add(floorMesh);

    // Exit portal at arena.exit
    var ex = arena.exit.wx;
    var ey = arena.exit.wy;
    var portal = new THREE.Object3D();
    var ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.07, 10, 28),
      new THREE.MeshBasicMaterial({ color: 0x10b981 })
    );
    ring.position.z = 0.08;
    var gem = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.28, 0),
      new THREE.MeshPhongMaterial({ color: 0x34d399, emissive: 0x065f46, shininess: 90 })
    );
    gem.position.z = 0.58;
    portal.add(ring);
    portal.add(gem);
    portal.position.set(ex, ey, 0);
    this.scene.add(portal);
    this.exitMesh = { root: portal, gem: gem };
  };

  GameEngine.prototype.syncClaimedBeacons = function (claimedMap) {
    this.loadedChunks.forEach(function (entry) {
      if (!entry.beaconMesh) return;
      var bid = entry.beaconMesh.data.id;
      var owner = claimedMap[bid];
      if (owner) {
        var hex = owner === 'red' ? 0xf43f5e : (owner === 'blue' ? 0x06b6d4 : 0x10b981);
        entry.beaconMesh.ringMat.color.setHex(hex);
        entry.beaconMesh.coreMat.color.setHex(hex);
        entry.beaconMesh.coreMat.emissive.setHex(hex);
      }
    });
  };

  GameEngine.prototype.syncRemotePlayers = function (snapshot, localPeerId) {
    if (!this.scene || !snapshot || !snapshot.players) return;
    var activeIds = {};
    var players = snapshot.players;

    for (var id in players) {
      if (!Object.prototype.hasOwnProperty.call(players, id)) continue;
      var p = players[id];
      if (!p.connected || id === localPeerId) continue;
      activeIds[id] = true;

      var entry = this.remoteMeshes.get(id);
      if (!entry || entry.team !== p.team) {
        if (entry) {
          this.scene.remove(entry.group);
        }
        var group = new THREE.Object3D();
        var tex = p.team === 'red' ? this.ballRedTex : this.ballBlueTex;
        var sphere = new THREE.Mesh(
          new THREE.SphereGeometry(BALL_RADIUS, 18, 12),
          new THREE.MeshPhongMaterial({ map: tex, shininess: 60 })
        );
        sphere.position.z = BALL_RADIUS;

        var ringColor = p.team === 'red' ? 0xf43f5e : 0x06b6d4;
        var ring = new THREE.Mesh(
          new THREE.TorusGeometry(BALL_RADIUS * 1.4, 0.03, 6, 20),
          new THREE.MeshBasicMaterial({ color: ringColor })
        );
        ring.position.z = 0.03;

        var labelTex = makeNameplateTexture(p.name, p.team);
        var label = new THREE.Mesh(
          new THREE.PlaneGeometry(1.45, 0.38, 1, 1),
          new THREE.MeshBasicMaterial({ map: labelTex, transparent: true, depthWrite: false })
        );
        label.position.set(0, 0.45, 0.85);
        label.rotation.x = Math.PI * 0.68;

        group.add(sphere);
        group.add(ring);
        group.add(label);
        group.position.set(p.x, p.y, 0);
        this.scene.add(group);

        entry = {
          group: group,
          sphere: sphere,
          targetX: p.x,
          targetY: p.y,
          team: p.team
        };
        this.remoteMeshes.set(id, entry);
      } else {
        entry.targetX = p.x;
        entry.targetY = p.y;
      }
    }

    // Remove disconnected players
    var toDelete = [];
    this.remoteMeshes.forEach(function (val, key) {
      if (!activeIds[key]) toDelete.push(key);
    });
    for (var i = 0; i < toDelete.length; i++) {
      var deadId = toDelete[i];
      this.scene.remove(this.remoteMeshes.get(deadId).group);
      this.remoteMeshes.delete(deadId);
    }
  };

  // ---------------- GAME LOOP ----------------

  GameEngine.prototype.startLoop = function () {
    var self = this;
    function frame(nowMs) {
      var dt = Math.min(0.05, Math.max(0.001, (nowMs - self.lastFrameMs) / 1000));
      self.lastFrameMs = nowMs;
      self.step(dt, nowMs);
      self.rafId = requestAnimationFrame(frame);
    }
    this.rafId = requestAnimationFrame(frame);
  };

  GameEngine.prototype.step = function (dt, nowMs) {
    if (!this.renderer || !this.scene || !this.camera) return;

    if (this.mode === 'menu') {
      var t = nowMs * 0.00018;
      this.camera.position.set(6 + Math.cos(t) * 10, 6 + Math.sin(t) * 10, 12);
      this.camera.lookAt(new THREE.Vector3(6, 6, 0));
      this.renderer.render(this.scene, this.camera);
      return;
    }

    // Animate beacon / exit crystals
    this.loadedChunks.forEach(function (c) {
      if (c.beaconMesh) {
        c.beaconMesh.core.rotation.z += dt * 1.9;
        c.beaconMesh.core.rotation.x += dt * 0.9;
      }
    });
    if (this.exitMesh) {
      this.exitMesh.gem.rotation.z += dt * 2.2;
      this.exitMesh.gem.rotation.y += dt * 1.3;
    }

    // Interpolate remote multiplayer balls
    this.remoteMeshes.forEach(function (rm) {
      var dx = rm.targetX - rm.group.position.x;
      var dy = rm.targetY - rm.group.position.y;
      rm.group.position.x += dx * Math.min(1, dt * 14);
      rm.group.position.y += dy * Math.min(1, dt * 14);
      rm.sphere.rotation.y += dx * 2.2;
      rm.sphere.rotation.x -= dy * 2.2;
    });

    if (this.active && !this.paused && this.ballBody && this.world) {
      // Physics step with subtle damping + responsive impulse
      var lv = this.ballBody.GetLinearVelocity();
      var damp = Math.pow(0.95, dt * 60);
      lv.Multiply(damp);
      this.ballBody.SetLinearVelocity(lv);

      var axis = this.getMoveAxis();
      if (axis[0] !== 0 || axis[1] !== 0) {
        var impulseScale = this.ballBody.GetMass() * 0.28 * (dt * 60);
        this.ballBody.ApplyImpulse(new b2Vec2(axis[0] * impulseScale, axis[1] * impulseScale), this.ballBody.GetPosition());
      }

      this.world.Step(1 / 60, 8, 3);

      var pos = this.ballBody.GetPosition();
      var stepX = pos.x - this.ballMesh.position.x;
      var stepY = pos.y - this.ballMesh.position.y;
      this.ballMesh.position.x = pos.x;
      this.ballMesh.position.y = pos.y;
      this.ballRingMesh.position.x = pos.x;
      this.ballRingMesh.position.y = pos.y;

      // Realistic rolling matrix rotation (like Astray original)
      var tempMat = new THREE.Matrix4();
      tempMat.makeRotationAxis(new THREE.Vector3(0, 1, 0), stepX / BALL_RADIUS);
      tempMat.multiplySelf(this.ballMesh.matrix);
      this.ballMesh.matrix = tempMat;
      tempMat = new THREE.Matrix4();
      tempMat.makeRotationAxis(new THREE.Vector3(1, 0, 0), -stepY / BALL_RADIUS);
      tempMat.multiplySelf(this.ballMesh.matrix);
      this.ballMesh.matrix = tempMat;
      this.ballMesh.rotation.getRotationFromMatrix(this.ballMesh.matrix);

      // Mark fog-of-war visited cell
      var cellX = Math.round(pos.x);
      var cellY = Math.round(pos.y);
      this.visitedCells.add(cellX + ',' + cellY);

      if (this.isInfinite) {
        this.syncInfiniteChunksAround(pos.x, pos.y);
      }

      // Check objectives
      if (this.mode === 'solo') {
        this.soloStats.elapsedSec += dt;
        this.checkSoloBeaconPickup(pos.x, pos.y);
      } else if (this.mode === 'multiplayer') {
        this.sendMultiplayerTick(pos.x, pos.y, lv.x, lv.y, nowMs);
      }

      this.updateFollowCamera(pos.x, pos.y, dt);
      this.drawMinimap(pos.x, pos.y);
    } else if (this.mode === 'spectate') {
      this.updateSpectateCamera(dt);
      var focusX = this.camera.position.x;
      var focusY = this.camera.position.y + 4;
      if (this.isInfinite) this.syncInfiniteChunksAround(focusX, focusY);
      this.drawMinimap(focusX, focusY);
    }

    this.renderer.render(this.scene, this.camera);
  };

  GameEngine.prototype.updateFollowCamera = function (px, py, dt) {
    var targetYOff = this.cameraMode === 'tactical' ? -4.2 : -2.6;
    var targetZ = this.cameraMode === 'tactical' ? 12.2 : 5.4;
    var lerp = Math.min(1, dt * 6.5);

    this.camera.position.x += (px - this.camera.position.x) * lerp;
    this.camera.position.y += (py + targetYOff - this.camera.position.y) * lerp;
    this.camera.position.z += (targetZ - this.camera.position.z) * lerp;
    this.camera.lookAt(new THREE.Vector3(this.camera.position.x, this.camera.position.y - targetYOff * 0.72, 0.2));

    this.playerLight.position.set(px, py, 2.3);
  };

  GameEngine.prototype.updateSpectateCamera = function (dt) {
    var tx = 6;
    var ty = 6;
    var targetObj = null;
    if (this.spectateTargetId && this.remoteMeshes.has(this.spectateTargetId)) {
      targetObj = this.remoteMeshes.get(this.spectateTargetId);
    } else {
      this.remoteMeshes.forEach(function (v) {
        if (!targetObj) targetObj = v;
      });
    }
    if (targetObj) {
      tx = targetObj.group.position.x;
      ty = targetObj.group.position.y;
    } else if (!this.isInfinite && this.maze) {
      tx = (this.maze.dimension - 1) / 2;
      ty = (this.maze.dimension - 1) / 2;
    }

    var axis = this.getMoveAxis();
    var lerp = Math.min(1, dt * 4);
    if (axis[0] !== 0 || axis[1] !== 0) {
      this.spectateTargetId = null;
      this.camera.position.x += axis[0] * dt * 14;
      this.camera.position.y += axis[1] * dt * 14;
    } else {
      this.camera.position.x += (tx - this.camera.position.x) * lerp;
      this.camera.position.y += (ty - 5 - this.camera.position.y) * lerp;
    }
    this.camera.position.z += (15 - this.camera.position.z) * lerp;
    this.camera.lookAt(new THREE.Vector3(this.camera.position.x, this.camera.position.y + 4.5, 0));
    this.playerLight.position.set(this.camera.position.x, this.camera.position.y + 4.5, 7);
  };

  GameEngine.prototype.checkSoloBeaconPickup = function (px, py) {
    var self = this;
    this.loadedChunks.forEach(function (entry) {
      if (!entry.beaconMesh) return;
      var b = entry.beaconMesh.data;
      if (self.soloStats.claimedBeacons[b.id]) return;
      var dx = px - b.wx;
      var dy = py - b.wy;
      if (dx * dx + dy * dy < 0.42) {
        self.soloStats.claimedBeacons[b.id] = 'solo';
        self.soloStats.sectors += 1;
        self.soloStats.streak += 1;
        self.soloStats.score += 100 + Math.min(200, (self.soloStats.sectors - 1) * 15);
        self.syncClaimedBeacons(self.soloStats.claimedBeacons);
        global.AstrayAudio.playBeacon();
        self.emit('solo_beacon', Object.assign({}, self.soloStats));
      }
    });
  };

  GameEngine.prototype.sendMultiplayerTick = function (px, py, vx, vy, nowMs) {
    if (nowMs - this.lastNetSyncMs < 55) return;
    this.lastNetSyncMs = nowMs;

    var claimBeacon = null;
    var reachedExit = false;
    var progress = 0;

    if (this.multiMode === 'conquest') {
      var claimed = (global.AstrayPeer.state && global.AstrayPeer.state.claimedBeacons) || {};
      this.loadedChunks.forEach(function (entry) {
        if (!entry.beaconMesh || claimBeacon) return;
        var b = entry.beaconMesh.data;
        if (claimed[b.id]) return;
        var dx = px - b.wx;
        var dy = py - b.wy;
        if (dx * dx + dy * dy < 0.45) {
          claimBeacon = b.id;
        }
      });
    } else if (this.multiMode === 'race' && this.maze && this.maze.exit) {
      var ex = this.maze.exit.wx;
      var ey = this.maze.exit.wy;
      var dist = Math.sqrt((px - ex) * (px - ex) + (py - ey) * (py - ey));
      var maxDist = Math.sqrt((ex - 1) * (ex - 1) + (ey - 1) * (ey - 1));
      progress = Math.max(0, Math.min(99, Math.round((1 - dist / Math.max(1, maxDist)) * 100)));
      if (dist < 0.72) {
        reachedExit = true;
        progress = 100;
      }
    }

    global.AstrayPeer.sendPlayerPosition({
      x: Number(px.toFixed(2)),
      y: Number(py.toFixed(2)),
      vx: Number(vx.toFixed(2)),
      vy: Number(vy.toFixed(2)),
      progress: progress,
      claimBeacon: claimBeacon,
      reachedExit: reachedExit
    });
  };

  GameEngine.prototype.drawMinimap = function (cxWorld, cyWorld) {
    var ctx = this.minimapCtx;
    if (!ctx || !this.maze) return;
    var w = this.minimapCanvas.width;
    var h = this.minimapCanvas.height;
    var isLight = this.theme === 'light';
    ctx.fillStyle = isLight ? '#f8fafc' : '#05080e';
    ctx.fillRect(0, 0, w, h);

    var span = 23;
    var cellPx = w / span;
    var half = Math.floor(span / 2);
    var centerX = Math.round(cxWorld);
    var centerY = Math.round(cyWorld);

    for (var dx = -half; dx <= half; dx++) {
      for (var dy = -half; dy <= half; dy++) {
        var wx = centerX + dx;
        var wy = centerY + dy;
        var px = (dx + half) * cellPx;
        var py = h - (dy + half + 1) * cellPx;

        var isWall = this.maze.isWallAt(wx, wy);
        if (isWall) {
          ctx.fillStyle = isLight ? '#94a3b8' : '#273449';
          ctx.fillRect(px, py, cellPx + 0.5, cellPx + 0.5);
        } else if (this.mode === 'solo' && this.visitedCells.has(wx + ',' + wy)) {
          ctx.fillStyle = isLight ? 'rgba(217, 119, 6, 0.22)' : 'rgba(245, 158, 11, 0.14)';
          ctx.fillRect(px, py, cellPx, cellPx);
        }
      }
    }

    // Draw beacons or exit inside window
    var nearestDist = Infinity;
    var nearestDx = 0;
    var nearestDy = 0;

    if (this.mode === 'solo' || (this.mode !== 'solo' && this.multiMode === 'conquest')) {
      var claimed = this.mode === 'solo'
        ? this.soloStats.claimedBeacons
        : ((global.AstrayPeer.state && global.AstrayPeer.state.claimedBeacons) || {});

      this.loadedChunks.forEach(function (entry) {
        if (!entry.beaconMesh) return;
        var b = entry.beaconMesh.data;
        var owner = claimed[b.id];
        if (!owner) {
          var d = Math.hypot(b.wx - cxWorld, b.wy - cyWorld);
          if (d < nearestDist) {
            nearestDist = d;
            nearestDx = b.wx - cxWorld;
            nearestDy = b.wy - cyWorld;
          }
        }
        var relX = b.wx - centerX;
        var relY = b.wy - centerY;
        if (Math.abs(relX) <= half && Math.abs(relY) <= half) {
          var bx = (relX + half + 0.5) * cellPx;
          var by = h - (relY + half + 0.5) * cellPx;
          ctx.fillStyle = owner === 'red' ? '#f43f5e' : (owner === 'blue' ? '#06b6d4' : (owner ? '#10b981' : '#f59e0b'));
          ctx.beginPath();
          ctx.arc(bx, by, Math.max(3, cellPx * 0.42), 0, Math.PI * 2);
          ctx.fill();
        }
      });
    } else if (this.maze && this.maze.exit) {
      var ex = this.maze.exit.wx;
      var ey = this.maze.exit.wy;
      nearestDist = Math.hypot(ex - cxWorld, ey - cyWorld);
      nearestDx = ex - cxWorld;
      nearestDy = ey - cyWorld;
      var rx = ex - centerX;
      var ry = ey - centerY;
      if (Math.abs(rx) <= half && Math.abs(ry) <= half) {
        ctx.fillStyle = '#10b981';
        ctx.beginPath();
        ctx.arc((rx + half + 0.5) * cellPx, h - (ry + half + 0.5) * cellPx, Math.max(3.5, cellPx * 0.48), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Draw remote players on minimap
    this.remoteMeshes.forEach(function (rm) {
      var rx = rm.group.position.x - centerX;
      var ry = rm.group.position.y - centerY;
      if (Math.abs(rx) <= half && Math.abs(ry) <= half) {
        ctx.fillStyle = rm.team === 'red' ? '#fb7185' : '#22d3ee';
        ctx.beginPath();
        ctx.arc((rx + half + 0.5) * cellPx, h - (ry + half + 0.5) * cellPx, Math.max(2.5, cellPx * 0.36), 0, Math.PI * 2);
        ctx.fill();
      }
    });

    // Local player dot
    if (this.mode !== 'spectate') {
      ctx.fillStyle = isLight ? '#0f172a' : '#ffffff';
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, Math.max(3, cellPx * 0.4), 0, Math.PI * 2);
      ctx.fill();
    }

    // Update coords & beacon compass readout
    var coordsEl = document.getElementById('hud-coords');
    var compEl = document.getElementById('hud-compass');
    if (coordsEl) coordsEl.textContent = 'X: ' + centerX + ' · Y: ' + centerY;
    if (compEl) {
      if (isFinite(nearestDist)) {
        var dirLabel = '';
        if (Math.abs(nearestDy) > Math.abs(nearestDx) * 0.4) dirLabel += nearestDy > 0 ? 'N' : 'S';
        if (Math.abs(nearestDx) > Math.abs(nearestDy) * 0.4) dirLabel += nearestDx > 0 ? 'E' : 'O';
        compEl.textContent = (this.multiMode === 'race' && this.mode !== 'solo' ? 'Meta: ' : 'Baliza: ') + Math.round(nearestDist) + 'm ' + dirLabel;
      } else {
        compEl.textContent = 'Baliza: —';
      }
    }
  };

  GameEngine.prototype.setTheme = function (theme) {
    this.theme = theme === 'light' ? 'light' : 'dark';
    var isLight = this.theme === 'light';
    var fogColor = isLight ? 0xdbe5f3 : 0x070a11;
    if (this.scene && this.scene.fog) {
      this.scene.fog.color.setHex(fogColor);
    }
    if (this.ambLight) {
      var ambColor = isLight ? 0x94a3b8 : 0x334155;
      if (this.lightingPreset === 'bright') ambColor = isLight ? 0xcbd5e1 : 0x64748b;
      else if (this.lightingPreset === 'abyss') ambColor = isLight ? 0x64748b : 0x161e2e;
      this.ambLight.color.setHex(ambColor);
    }
    if (this.renderer) {
      this.renderer.setClearColorHex(fogColor, 1);
    }
  };

  GameEngine.prototype.setPaused = function (paused) {
    this.paused = !!paused;
  };

  global.AstrayEngine = new GameEngine();
})(window);
