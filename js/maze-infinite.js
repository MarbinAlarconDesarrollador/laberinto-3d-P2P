(function (global) {
  'use strict';

  var CHUNK_SPAN = 12; // 6x6 odd-coordinate rooms per chunk; seamless N/S/E/W bridges at mod 0

  function makeGrid(w, h, fill) {
    var g = new Array(w);
    for (var x = 0; x < w; x++) {
      var col = new Uint8Array(h);
      if (fill) col.fill(fill);
      g[x] = col;
    }
    return g;
  }

  function shuffleWithRng(arr, rng) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  // Iterative depth-first carver over odd-coordinate grid [0..w-1, 0..h-1]
  function carveIterativeDFS(grid, w, h, startX, startY, rng) {
    var stack = [[startX, startY]];
    grid[startX][startY] = 0;
    var dirs = [
      [2, 0],
      [-2, 0],
      [0, 2],
      [0, -2]
    ];

    while (stack.length > 0) {
      var top = stack[stack.length - 1];
      var cx = top[0];
      var cy = top[1];
      var neighbors = [];

      for (var d = 0; d < 4; d++) {
        var nx = cx + dirs[d][0];
        var ny = cy + dirs[d][1];
        if (nx > 0 && nx < w && ny > 0 && ny < h && grid[nx][ny] === 1) {
          neighbors.push([nx, ny, cx + dirs[d][0] / 2, cy + dirs[d][1] / 2]);
        }
      }

      if (neighbors.length === 0) {
        stack.pop();
      } else {
        var pick = neighbors[Math.floor(rng() * neighbors.length)];
        grid[pick[2]][pick[3]] = 0;
        grid[pick[0]][pick[1]] = 0;
        stack.push([pick[0], pick[1]]);
      }
    }
  }

  function applyBraiding(grid, w, h, rng, chance) {
    for (var x = 1; x < w - 1; x += 2) {
      for (var y = 1; y < h - 1; y += 2) {
        if (grid[x][y] !== 0) continue;
        var openCount = 0;
        var closedWalls = [];
        var checks = [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1]
        ];
        for (var i = 0; i < 4; i++) {
          var wx = x + checks[i][0];
          var wy = y + checks[i][1];
          if (wx <= 0 || wx >= w - 1 || wy <= 0 || wy >= h - 1) continue;
          if (grid[wx][wy] === 0) {
            openCount++;
          } else {
            closedWalls.push([wx, wy]);
          }
        }
        if ((openCount === 1 || rng() < chance * 0.45) && closedWalls.length > 0 && rng() < chance) {
          var wall = closedWalls[Math.floor(rng() * closedWalls.length)];
          grid[wall[0]][wall[1]] = 0;
        }
      }
    }
  }

  // Deterministic edge doors between adjacent chunks
  function getBorderOpenings(seedInt, axis, borderCoordA, borderCoordB) {
    var salt = axis === 'W' ? 0x243f6a88 : 0x85a308d3;
    var h = global.AstrayRNG.hashCoords(seedInt, borderCoordA, borderCoordB, salt);
    var rng = global.AstrayRNG.createRng(h);
    var candidates = [1, 3, 5, 7, 9, 11];
    shuffleWithRng(candidates, rng);
    var count = 2 + (rng() > 0.45 ? 1 : 0); // 2 or 3 gates per chunk side
    return candidates.slice(0, count);
  }

  function InfiniteMazeWorld(seedText, style) {
    this.seedText = String(seedText || global.AstrayRNG.randomSeedCode());
    this.seedInt = global.AstrayRNG.hashString(this.seedText);
    this.style = style || 'infinite-braid';
    this.chunks = new Map();
  }

  InfiniteMazeWorld.CHUNK_SPAN = CHUNK_SPAN;

  InfiniteMazeWorld.prototype.chunkKey = function (cx, cy) {
    return cx + ',' + cy;
  };

  InfiniteMazeWorld.prototype.getChunk = function (cx, cy) {
    var key = this.chunkKey(cx, cy);
    if (this.chunks.has(key)) {
      return this.chunks.get(key);
    }
    var chunk = this.generateChunk(cx, cy);
    this.chunks.set(key, chunk);
    return chunk;
  };

  InfiniteMazeWorld.prototype.generateChunk = function (cx, cy) {
    var grid = makeGrid(CHUNK_SPAN, CHUNK_SPAN, 1);
    var chunkHash = global.AstrayRNG.hashCoords(this.seedInt, cx, cy, 0x517cc1b7);
    var rng = global.AstrayRNG.createRng(chunkHash);

    // Carve odd-coordinate internal rooms (1, 3, 5, 7, 9, 11)
    carveIterativeDFS(grid, CHUNK_SPAN, CHUNK_SPAN, 1, 1, rng);

    // Apply style variations
    if (this.style === 'infinite-braid') {
      applyBraiding(grid, CHUNK_SPAN, CHUNK_SPAN, rng, 0.35);
    } else if (this.style === 'infinite-chambers') {
      applyBraiding(grid, CHUNK_SPAN, CHUNK_SPAN, rng, 0.25);
      if ((cx === 0 && cy === 0) || rng() < 0.55) {
        for (var rx = 5; rx <= 7; rx++) {
          for (var ry = 5; ry <= 7; ry++) {
            grid[rx][ry] = 0;
          }
        }
      }
    } else {
      // infinite-pure: tiny braiding only on non-origin for flow without deadlocks
      applyBraiding(grid, CHUNK_SPAN, CHUNK_SPAN, rng, 0.08);
    }

    // Connect seamlessly across West (lx=0, separating cx-1 and cx) and South/Bottom (ly=0, separating cy-1 and cy)
    var westGates = getBorderOpenings(this.seedInt, 'W', cx, cy);
    for (var i = 0; i < westGates.length; i++) {
      var gy = westGates[i];
      grid[0][gy] = 0;
      grid[1][gy] = 0;
    }

    var southGates = getBorderOpenings(this.seedInt, 'S', cx, cy);
    for (var j = 0; j < southGates.length; j++) {
      var gx = southGates[j];
      grid[gx][0] = 0;
      grid[gx][1] = 0;
    }

    // Ensure spawn pad at (0,0) around (1,1) is clear
    if (cx === 0 && cy === 0) {
      grid[1][1] = 0;
      grid[2][1] = 0;
      grid[3][1] = 0;
      grid[1][2] = 0;
      grid[1][3] = 0;
    }

    // Deterministic Sector Beacon coordinate inside this chunk
    var oddChoices = [3, 5, 7, 9];
    var bx = oddChoices[Math.floor(rng() * oddChoices.length)];
    var by = oddChoices[Math.floor(rng() * oddChoices.length)];
    if (cx === 0 && cy === 0 && bx === 1 && by === 1) {
      bx = 7;
      by = 7;
    }
    grid[bx][by] = 0;

    return {
      cx: cx,
      cy: cy,
      key: this.chunkKey(cx, cy),
      grid: grid,
      beacon: {
        id: cx + ':' + cy,
        cx: cx,
        cy: cy,
        wx: cx * CHUNK_SPAN + bx,
        wy: cy * CHUNK_SPAN + by,
        claimedBy: null // null | 'solo' | 'red' | 'blue'
      }
    };
  };

  InfiniteMazeWorld.prototype.isWallAt = function (wx, wy) {
    var cx = Math.floor(wx / CHUNK_SPAN);
    var cy = Math.floor(wy / CHUNK_SPAN);
    var lx = ((wx % CHUNK_SPAN) + CHUNK_SPAN) % CHUNK_SPAN;
    var ly = ((wy % CHUNK_SPAN) + CHUNK_SPAN) % CHUNK_SPAN;
    var chunk = this.getChunk(cx, cy);
    return chunk.grid[lx][ly] === 1;
  };

  // Finite Arena Maze (for Team Race mode)
  function FiniteMazeArena(dimension, seedText) {
    this.dimension = dimension % 2 === 0 ? dimension + 1 : dimension;
    this.seedText = String(seedText || global.AstrayRNG.randomSeedCode());
    this.seedInt = global.AstrayRNG.hashString(this.seedText);
    this.rng = global.AstrayRNG.createRng(this.seedInt);
    this.grid = makeGrid(this.dimension, this.dimension, 1);

    carveIterativeDFS(this.grid, this.dimension, this.dimension, 1, 1, this.rng);
    applyBraiding(this.grid, this.dimension, this.dimension, this.rng, 0.24);

    // Clear a 3x3 starting plaza at (1..3, 1..3) so up to 16 players can spawn cleanly
    for (var sx = 1; sx <= 3; sx++) {
      for (var sy = 1; sy <= 3; sy++) {
        this.grid[sx][sy] = 0;
      }
    }

    // Clear exit plaza & outer gate at (dim-2, dim-2)
    var ex = this.dimension - 2;
    var ey = this.dimension - 2;
    this.grid[ex][ey] = 0;
    this.grid[ex - 1][ey] = 0;
    this.grid[ex][ey - 1] = 0;
    this.exit = { wx: ex, wy: ey };
  }

  FiniteMazeArena.prototype.isWallAt = function (wx, wy) {
    if (wx < 0 || wy < 0 || wx >= this.dimension || wy >= this.dimension) {
      return true;
    }
    return this.grid[wx][wy] === 1;
  };

  global.AstrayMaze = {
    CHUNK_SPAN: CHUNK_SPAN,
    InfiniteMazeWorld: InfiniteMazeWorld,
    FiniteMazeArena: FiniteMazeArena
  };
})(window);
