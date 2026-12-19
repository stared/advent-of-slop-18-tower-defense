import './style.css';

type Point = { x: number; y: number };
type Snowman = Point & { hp: number; previous: Point; moveStarted: number };
type PlaceTool = 'tree' | 'campfire' | 'firework';
type Tool = PlaceTool | 'remove';
type GameStatus = 'playing' | 'won' | 'lost';

const COLS = 11;
const ROWS = 7;
const TILE = 32;
// Sprites fit inside their tiles, so the board needs no extra side padding.
const PAD_X = 0;
const MAX_SNOWMAN_HP = 2;
const SPAWN: Point = { x: 0, y: 3 };
const GOAL: Point = { x: COLS - 1, y: 3 };
const GAME_DURATION = 60_000;
const MOVE_INTERVAL = 700;
const SPAWN_INTERVAL = 3_500;
const DIRECTIONS: Point[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
  { x: -1, y: 0 },
];
// A fixed, original maze. S and G are the entrance and North Pole.
const MAZE = [
  '...........',
  '.#####.###.',
  '.....#...#.',
  'S###.#.#..G',
  '...#.#.###.',
  '.#...#.....',
  '...........',
];
const COSTS: Record<PlaceTool, number> = { tree: 2, campfire: 4, firework: 3 };
const STARTING_GOLD = 20;

const app = document.querySelector<HTMLElement>('#app');
if (app === null) throw new Error('Missing #app in index.html');

app.innerHTML = `
  <div class="game-shell">
    <div class="hud">
      <span class="game-title">SNOWMAN MARCH</span>
      <div class="stats" aria-label="Game status">
        <span>Time <strong id="time">60</strong>s</span>
        <span>Gold <strong id="gold">20</strong></span>
        <span>Lives <strong id="lives">3</strong></span>
        <span>Snowmen <strong id="snowman-count">1</strong></span>
      </div>
      <button id="restart" class="restart" type="button">Restart</button>
    </div>
    <div class="board-frame">
      <div class="canvas-wrap">
        <canvas id="game" aria-label="Tile-based snowman tower defense game"></canvas>
        <p id="message" class="message" role="status"></p>
      </div>
    </div>
    <div class="controls" aria-label="Game controls">
      <div class="tool-grid">
        <button type="button" class="tool selected" data-tool="tree">
          <img class="tool-image" src="./icons/tree.svg" alt="" />
          <span class="tool-copy">
            <span class="tool-heading"><strong>Tree</strong><span class="price">2 gold</span></span>
            <span class="tool-description">Blocks a tile and reroutes snowmen.</span>
          </span>
        </button>
        <button type="button" class="tool" data-tool="campfire">
          <img class="tool-image" src="./icons/campfire.svg" alt="" />
          <span class="tool-copy">
            <span class="tool-heading"><strong>Campfire</strong><span class="price">4 gold</span></span>
            <span class="tool-description">Hurts snowmen on nearby tiles.</span>
          </span>
        </button>
        <button type="button" class="tool" data-tool="firework">
          <img class="tool-image" src="./icons/firework.svg" alt="" />
          <span class="tool-copy">
            <span class="tool-heading"><strong>Firework</strong><span class="price">3 gold</span></span>
            <span class="tool-description">Explodes for damage when stepped on.</span>
          </span>
        </button>
        <button type="button" class="tool" data-tool="remove">
          <img class="tool-image" src="./icons/remove.svg" alt="" />
          <span class="tool-copy">
            <span class="tool-heading"><strong>Remove</strong><span class="price">Refund</span></span>
            <span class="tool-description">Takes back an item for its gold.</span>
          </span>
        </button>
      </div>
    </div>
  </div>
`;

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (element === null) throw new Error(`Missing ${selector}`);
  return element;
}

const canvas = required<HTMLCanvasElement>('#game');
const boardFrame = required<HTMLElement>('.board-frame');
const canvasWrap = required<HTMLElement>('.canvas-wrap');
const messageElement = required<HTMLElement>('#message');
const timeElement = required<HTMLElement>('#time');
const goldElement = required<HTMLElement>('#gold');
const livesElement = required<HTMLElement>('#lives');
const snowmanCountElement = required<HTMLElement>('#snowman-count');
const restartButton = required<HTMLButtonElement>('#restart');
const toolButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tool]'));
const context = canvas.getContext('2d');
if (context === null) throw new Error('Canvas 2D is not available');
const ctx: CanvasRenderingContext2D = context;
ctx.imageSmoothingEnabled = false;

canvas.width = COLS * TILE + PAD_X * 2;
canvas.height = ROWS * TILE;

function resizeCanvas(): void {
  const style = getComputedStyle(canvasWrap);
  const borderWidth = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
  const availableWidth = boardFrame.clientWidth - borderWidth;
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return;
  // Fill the board frame; the compact shell caps the desktop scale at 2×.
  const scale = Math.min(2, availableWidth / canvas.width);
  const width = `${Math.max(1, Math.floor(canvas.width * scale))}px`;
  const height = `${Math.max(1, Math.floor(canvas.height * scale))}px`;
  if (canvas.style.width !== width) canvas.style.width = width;
  if (canvas.style.height !== height) canvas.style.height = height;
}

let resizeQueued = false;
function scheduleResize(): void {
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => {
    resizeQueued = false;
    resizeCanvas();
  });
}

new ResizeObserver(scheduleResize).observe(boardFrame);
window.addEventListener('resize', scheduleResize);
resizeCanvas();
void document.fonts.ready.then(scheduleResize);

let trees = new Set<string>();
let campfires = new Set<string>();
let fireworks = new Set<string>();
let snowmen: Snowman[] = [];
let gold = STARTING_GOLD;
let selectedTool: Tool = 'tree';
let lives = 3;
let elapsed = 0;
let spawnClock = 0;
let moveClock = 0;
let status: GameStatus = 'playing';
let hover: Point | null = null;
let flashes: Array<Point & { born: number }> = [];
let previousFrame = performance.now();
let messageTimer: number | undefined;

function key(point: Point): string {
  return `${point.x},${point.y}`;
}

function pointFromKey(value: string): Point {
  const [x, y] = value.split(',').map(Number);
  return { x: x ?? 0, y: y ?? 0 };
}

function isInside(point: Point): boolean {
  return point.x >= 0 && point.x < COLS && point.y >= 0 && point.y < ROWS;
}

function isMazeWall(point: Point): boolean {
  return MAZE[point.y]?.[point.x] === '#';
}

function isEndpoint(point: Point): boolean {
  return (point.x === SPAWN.x && point.y === SPAWN.y) || (point.x === GOAL.x && point.y === GOAL.y);
}

function center(point: Point): Point {
  return { x: point.x * TILE + TILE / 2, y: point.y * TILE + TILE / 2 };
}

function findPath(start: Point, blocked: Set<string>, occupied: Set<string> = new Set<string>()): Point[] | null {
  const queue: Point[] = [start];
  const visited = new Set<string>([key(start)]);
  const previous = new Map<string, Point>();

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    if (current.x === GOAL.x && current.y === GOAL.y) {
      const path: Point[] = [];
      let cursor: Point | undefined = current;
      while (cursor !== undefined) {
        path.unshift(cursor);
        cursor = previous.get(key(cursor));
      }
      return path;
    }

    for (const direction of DIRECTIONS) {
      const next = { x: current.x + direction.x, y: current.y + direction.y };
      const nextKey = key(next);
      if (!isInside(next) || isMazeWall(next) || visited.has(nextKey) || blocked.has(nextKey) || occupied.has(nextKey)) continue;
      visited.add(nextKey);
      previous.set(nextKey, current);
      queue.push(next);
    }
  }
  return null;
}

function routeRemains(blocked: Set<string>): boolean {
  if (findPath(SPAWN, blocked) === null) return false;
  return snowmen.every((snowman) => findPath(snowman, blocked) !== null);
}

function spawnSnowman(): void {
  if (trees.has(key(SPAWN)) || snowmen.some((snowman) => key(snowman) === key(SPAWN))) return;
  snowmen.push({ ...SPAWN, hp: MAX_SNOWMAN_HP, previous: { ...SPAWN }, moveStarted: performance.now() });
}

function nearCampfire(point: Point): boolean {
  for (const fireKey of campfires) {
    const fire = pointFromKey(fireKey);
    if (Math.max(Math.abs(fire.x - point.x), Math.abs(fire.y - point.y)) <= 1) return true;
  }
  return false;
}

function setMessage(text: string): void {
  messageElement.textContent = text;
  messageElement.hidden = false;
  if (messageTimer !== undefined) window.clearTimeout(messageTimer);
  messageTimer = undefined;
  // Game-over messages stay visible; instructions and build feedback are temporary.
  if (status === 'playing') {
    messageTimer = window.setTimeout(() => {
      messageElement.hidden = true;
      messageTimer = undefined;
    }, 5000);
  }
}

function explode(point: Point): void {
  if (!fireworks.delete(key(point))) return;
  flashes.push({ ...point, born: performance.now() });
  for (const snowman of snowmen) {
    if (Math.max(Math.abs(snowman.x - point.x), Math.abs(snowman.y - point.y)) <= 1) snowman.hp -= 2;
  }
  setMessage('Firework! Snowmen in the nearby tiles take 2 damage.');
}

function moveSnowmen(): void {
  const occupied = new Set(snowmen.map((snowman) => key(snowman)));
  const now = performance.now();

  for (const snowman of [...snowmen]) {
    if (snowman.hp <= 0) continue;
    occupied.delete(key(snowman));
    snowman.previous = { x: snowman.x, y: snowman.y };
    snowman.moveStarted = now;
    const path = findPath(snowman, trees, occupied);
    const next = path?.[1];
    if (next !== undefined) {
      snowman.x = next.x;
      snowman.y = next.y;
      occupied.add(key(snowman));
      if (fireworks.has(key(next))) explode(snowman);
    } else {
      occupied.add(key(snowman));
    }
  }

  const remaining: Snowman[] = [];
  for (const snowman of snowmen) {
    if (snowman.hp <= 0) continue;
    if (snowman.x === GOAL.x && snowman.y === GOAL.y) {
      lives = Math.max(0, lives - 1);
      setMessage("A snowman reached Santa's Workshop!");
      continue;
    }
    remaining.push(snowman);
  }
  snowmen = remaining;

  for (const snowman of snowmen) {
    if (nearCampfire(snowman)) snowman.hp -= 1;
  }
  snowmen = snowmen.filter((snowman) => snowman.hp > 0);

  if (lives === 0) {
    status = 'lost';
    setMessage('The snowmen broke through! Try a longer maze and more campfires.');
  }
  updateUI();
}

function placeAt(point: Point, tool: PlaceTool): void {
  if (status !== 'playing') return;
  if (isEndpoint(point)) {
    setMessage("Keep the entrance and Santa's Workshop clear.");
    return;
  }

  if (isMazeWall(point)) {
    setMessage('That is a fixed maze wall.');
    return;
  }

  const tileKey = key(point);
  const occupied = trees.has(tileKey) || campfires.has(tileKey) || fireworks.has(tileKey) ||
    snowmen.some((snowman) => key(snowman) === tileKey);
  if (occupied) {
    setMessage('That tile is already occupied.');
    return;
  }
  const cost = COSTS[tool];
  if (gold < cost) {
    setMessage(`Need ${cost} gold to build that.`);
    return;
  }

  if (tool === 'tree') {
    const nextTrees = new Set(trees);
    nextTrees.add(tileKey);
    if (!routeRemains(nextTrees)) {
      setMessage('That would block every route. Leave a path for the snowmen.');
      return;
    }
    trees = nextTrees;
  } else if (tool === 'campfire') {
    campfires.add(tileKey);
  } else {
    fireworks.add(tileKey);
  }

  gold -= cost;
  setMessage(`${tool === 'tree' ? 'Tree' : tool === 'campfire' ? 'Campfire' : 'Firework'} built for ${cost} gold.`);
  updateUI();
}

function removeAt(point: Point): void {
  const tileKey = key(point);
  if (trees.delete(tileKey)) {
    gold += COSTS.tree;
  } else if (campfires.delete(tileKey)) {
    gold += COSTS.campfire;
  } else if (fireworks.delete(tileKey)) {
    gold += COSTS.firework;
  } else {
    setMessage('Nothing to remove on that tile.');
    return;
  }
  setMessage('Item removed and refunded.');
  updateUI();
}

function isTool(value: string | undefined): value is Tool {
  return value === 'tree' || value === 'campfire' || value === 'firework' || value === 'remove';
}

function updateUI(): void {
  timeElement.textContent = String(Math.max(0, Math.ceil((GAME_DURATION - elapsed) / 1000)));
  goldElement.textContent = String(gold);
  livesElement.textContent = String(lives);
  snowmanCountElement.textContent = String(snowmen.length);

  for (const button of toolButtons) {
    const tool = button.dataset.tool;
    if (!isTool(tool)) continue;
    button.classList.toggle('selected', tool === selectedTool);
    const price = button.querySelector<HTMLElement>('.price');
    if (price !== null) price.textContent = tool === 'remove' ? 'Refund' : `${COSTS[tool]} gold`;
    button.disabled = status !== 'playing' || (tool !== 'remove' && gold < COSTS[tool]);
  }
}

function resetGame(): void {
  trees = new Set<string>();
  campfires = new Set<string>();
  fireworks = new Set<string>();
  snowmen = [];
  gold = STARTING_GOLD;
  selectedTool = 'tree';
  lives = 3;
  elapsed = 0;
  spawnClock = 0;
  moveClock = 0;
  status = 'playing';
  hover = null;
  flashes = [];
  spawnSnowman();
  setMessage('Build with gold: trees reroute, campfires hurt nearby tiles, fireworks explode.');
  updateUI();
}

// One small, fixed palette for the world and its effects. Light falls from the top left.
const PIXEL = {
  night: '#17324d',
  deep: '#24445c',
  blue: '#52616b',
  blueLight: '#71808c',
  iceDark: '#6f8fa3',
  ice: '#a9c0d0',
  snowShadow: '#b8d4e2',
  snow: '#e4f0f6',
  snowLight: '#f4f8fb',
  white: '#ffffff',
  trunkDark: '#4b3540',
  trunk: '#6b4f3a',
  trunkLight: '#9a6a4a',
  pineDark: '#1f5a4c',
  pine: '#2f7d5b',
  pineLight: '#3f9568',
  goldDark: '#a86f32',
  gold: '#f4d57a',
  goldLight: '#ffd166',
  orange: '#f77f00',
  redDark: '#8f2d3c',
  red: '#e63946',
  cream: '#f1faee',
  warm: '#d8c6a8',
} as const;

function rect(x: number, y: number, width: number, height: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(width), Math.round(height));
}

// Pixel discs are made from horizontal clusters, never smoothed circles.
function pixelDisc(cx: number, cy: number, radius: number, color: string): void {
  for (let dy = -radius; dy <= radius; dy += 1) {
    const half = Math.floor(Math.sqrt(radius * radius - dy * dy));
    rect(cx - half, cy + dy, half * 2 + 1, 1, color);
  }
}

function pixelTriangle(cx: number, top: number, halfBase: number, height: number, color: string): void {
  for (let row = 0; row < height; row += 1) {
    const half = Math.floor(((row + 1) * halfBase) / height);
    rect(cx - half, top + row, half * 2 + 1, 1, color);
  }
}

function drawTree(point: Point): void {
  const c = center(point);
  // Keep edge tiles inside the board while preserving the sprite's pixel grid.
  const y = Math.max(16, Math.min(ROWS * TILE - 16, c.y));
  rect(c.x - 4, y + 8, 8, 7, PIXEL.trunkDark);
  rect(c.x - 4, y + 8, 3, 6, PIXEL.trunkLight);
  pixelTriangle(c.x, y - 14, 4, 8, PIXEL.pineDark);
  pixelTriangle(c.x - 2, y - 13, 4, 8, PIXEL.pine);
  pixelTriangle(c.x, y - 8, 7, 10, PIXEL.pineDark);
  pixelTriangle(c.x - 2, y - 7, 6, 9, PIXEL.pine);
  pixelTriangle(c.x, y - 2, 10, 12, PIXEL.pineDark);
  pixelTriangle(c.x - 3, y - 1, 8, 10, PIXEL.pine);
  rect(c.x - 5, y - 12, 6, 2, PIXEL.snowLight);
  rect(c.x - 8, y - 5, 8, 2, PIXEL.snow);
  rect(c.x - 10, y + 3, 9, 2, PIXEL.snowLight);
  rect(c.x + 6, y - 2, 3, 5, PIXEL.pineDark);
  rect(c.x - 1, y - 15, 3, 2, PIXEL.goldLight);
}

function drawCampfire(point: Point): void {
  const c = center(point);
  const y = Math.max(18, Math.min(ROWS * TILE - 18, c.y));
  const flicker = Math.floor(performance.now() / 180) % 2;
  rect(c.x - 12, y + 10, 24, 6, PIXEL.blue);
  rect(c.x - 12, y + 10, 8, 2, PIXEL.blueLight);
  rect(c.x - 9, y + 7, 18, 4, PIXEL.trunkDark);
  rect(c.x - 6, y + 5, 12, 4, PIXEL.trunk);
  rect(c.x - 3, y + 8, 9, 2, PIXEL.trunkLight);
  rect(c.x - 3 + flicker * 2, y - 16, 6, 6, PIXEL.orange);
  rect(c.x - 6, y - 10, 12, 8, PIXEL.orange);
  rect(c.x - 9, y - 4, 18, 12, PIXEL.red);
  rect(c.x - 6, y + 8, 12, 3, PIXEL.redDark);
  rect(c.x - 3, y - 8, 6, 10, PIXEL.goldLight);
  rect(c.x - 6, y - 1, 6, 7, PIXEL.gold);
  rect(c.x + 3, y - 1, 3, 7, PIXEL.orange);
  rect(c.x - 9, y - 12, 3, 3, PIXEL.gold);
  rect(c.x + 7, y - 10, 3, 3, PIXEL.orange);
}

function drawFirework(point: Point): void {
  const c = center(point);
  const y = Math.max(18, Math.min(ROWS * TILE - 18, c.y));
  rect(c.x - 10, y + 10, 22, 6, PIXEL.blue);
  rect(c.x - 10, y + 10, 22, 2, PIXEL.blueLight);
  rect(c.x - 7, y - 6, 14, 16, PIXEL.redDark);
  rect(c.x - 4, y - 6, 10, 16, PIXEL.red);
  rect(c.x - 4, y, 10, 4, PIXEL.cream);
  rect(c.x - 4, y - 10, 8, 4, PIXEL.goldDark);
  rect(c.x - 1, y - 14, 4, 4, PIXEL.orange);
  rect(c.x + 3, y - 17, 3, 3, PIXEL.goldLight);
  rect(c.x + 7, y - 14, 3, 3, PIXEL.red);
  rect(c.x - 7, y - 3, 3, 8, PIXEL.redDark);
}

function drawSnowman(snowman: Snowman): void {
  const now = performance.now();
  const progress = Math.min(1, Math.max(0, (now - snowman.moveStarted) / MOVE_INTERVAL));
  const from = center(snowman.previous);
  const to = center(snowman);
  // Motion stays on whole art pixels; the sprite is never scaled or rotated.
  const c = {
    x: Math.round(from.x + (to.x - from.x) * progress),
    y: Math.round(from.y + (to.y - from.y) * progress),
  };
  const step = Math.floor(now / 180) % 2;

  // The complete sprite, including arms and feet, fits inside one 32-pixel tile.
  rect(c.x - 8, c.y + 13, 16, 2, PIXEL.deep);
  rect(c.x - 5, c.y + 15, 10, 1, PIXEL.deep);
  rect(c.x - 15, c.y + 2 - step, 6, 2, PIXEL.trunkDark);
  rect(c.x - 15, c.y - 1 - step, 3, 3, PIXEL.trunk);
  rect(c.x + 9, c.y + 2 + step, 6, 2, PIXEL.trunkDark);
  rect(c.x + 12, c.y - 1 + step, 3, 3, PIXEL.trunk);

  pixelDisc(c.x, c.y + 6, 8, PIXEL.snowShadow);
  pixelDisc(c.x - 2, c.y + 5, 6, PIXEL.snow);
  rect(c.x - 6, c.y + 13, 12, 2, PIXEL.snowShadow);
  pixelDisc(c.x, c.y - 7, 7, PIXEL.snowShadow);
  pixelDisc(c.x - 2, c.y - 8, 5, PIXEL.snowLight);

  rect(c.x - 4, c.y - 9, 2, 2, PIXEL.night);
  rect(c.x + 3, c.y - 9, 2, 2, PIXEL.night);
  rect(c.x, c.y - 6, 5, 2, PIXEL.orange);
  rect(c.x + 5, c.y - 5, 2, 2, PIXEL.goldDark);
  rect(c.x - 7, c.y - 1, 14, 2, PIXEL.redDark);
  rect(c.x - 6, c.y - 1, 12, 1, PIXEL.red);
  rect(c.x - 6, c.y - 2, 4, 1, PIXEL.gold);

  // Two coat buttons are the health display. Damage removes one completely.
  for (let i = 0; i < MAX_SNOWMAN_HP; i += 1) {
    if (i >= snowman.hp) continue;
    const x = c.x - 5 + i * 6;
    const y = c.y + 5;
    rect(x - 1, y - 1, 6, 6, PIXEL.redDark);
    rect(x, y, 4, 4, PIXEL.red);
    rect(x + 1, y + 1, 1, 1, PIXEL.cream);
    rect(x + 1, y + 2, 1, 1, PIXEL.night);
    rect(x + 3, y + 2, 1, 1, PIXEL.night);
  }
}

function drawSpawn(point: Point): void {
  const x = point.x * TILE;
  const y = point.y * TILE;
  const c = center(point);
  rect(x, y, TILE, TILE, PIXEL.ice);
  rect(x, y, TILE, 2, PIXEL.snowLight);
  rect(x, y, 2, TILE, PIXEL.snowLight);
  rect(c.x - 10, c.y - 3, 18, 6, PIXEL.night);
  rect(c.x + 5, c.y - 9, 6, 6, PIXEL.night);
  rect(c.x + 5, c.y + 3, 6, 6, PIXEL.night);
  rect(c.x + 11, c.y - 3, 3, 6, PIXEL.night);
}

function drawWorkshop(point: Point): void {
  const x = point.x * TILE;
  const y = point.y * TILE;
  const c = center(point);
  rect(x, y, TILE, TILE, PIXEL.gold);
  rect(x, y, TILE, 2, PIXEL.goldLight);
  rect(x, y, 2, TILE, PIXEL.goldLight);
  rect(c.x - 10, c.y - 2, 20, 18, PIXEL.redDark);
  rect(c.x - 7, c.y - 2, 17, 16, PIXEL.red);
  pixelTriangle(c.x, c.y - 16, 12, 14, PIXEL.redDark);
  pixelTriangle(c.x - 3, c.y - 13, 10, 12, PIXEL.red);
  rect(c.x - 4, c.y - 16, 9, 3, PIXEL.snowLight);
  rect(c.x - 11, c.y - 7, 7, 3, PIXEL.snow);
  rect(c.x + 7, c.y - 14, 4, 10, PIXEL.trunkDark);
  rect(c.x - 3, c.y + 5, 6, 11, PIXEL.night);
  rect(c.x - 8, c.y + 2, 4, 6, PIXEL.goldLight);
  rect(c.x + 5, c.y + 2, 4, 6, PIXEL.goldLight);
  rect(c.x - 7, c.y + 3, 2, 2, PIXEL.cream);
  rect(c.x + 6, c.y + 3, 2, 2, PIXEL.cream);
}

function draw(): void {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(PAD_X, 0);

  for (let y = 0; y < ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) {
      const point = { x, y };
      const px = x * TILE;
      const py = y * TILE;
      if (isMazeWall(point)) {
        rect(px, py, TILE, TILE, PIXEL.blue);
        rect(px, py, TILE, 3, PIXEL.blueLight);
        rect(px, py, 3, TILE, PIXEL.blueLight);
        rect(px, py + TILE - 3, TILE, 3, PIXEL.night);
        rect(px + TILE - 3, py, 3, TILE, PIXEL.night);
        rect(px + 5, py + 10, 22, 2, PIXEL.iceDark);
        rect(px + 5, py + 21, 22, 2, PIXEL.iceDark);
        rect(px + 14, py + 3, 2, 7, PIXEL.blueLight);
        rect(px + 7, py + 12, 2, 9, PIXEL.blueLight);
        rect(px + 23, py + 12, 2, 9, PIXEL.blueLight);
        rect(px + 15, py + 23, 2, 6, PIXEL.blueLight);
      } else {
        rect(px, py, TILE, TILE, (x + y) % 2 === 0 ? PIXEL.snow : PIXEL.snowLight);
        rect(px, py, TILE, 2, PIXEL.ice);
        rect(px, py, 2, TILE, PIXEL.ice);
        if ((x * 7 + y * 11) % 5 === 0) rect(px + 8, py + 16, 2, 2, PIXEL.snowShadow);
        if ((x * 3 + y * 5) % 7 === 0) rect(px + 23, py + 7, 2, 2, PIXEL.white);
      }
    }
  }

  // Flat palette rings show the campfire's reach without translucent gradients.
  for (const fireKey of campfires) {
    const fire = pointFromKey(fireKey);
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const point = { x: fire.x + dx, y: fire.y + dy };
        if (!isInside(point) || isMazeWall(point)) continue;
        const px = point.x * TILE;
        const py = point.y * TILE;
        rect(px + 3, py + 3, TILE - 6, TILE - 6, PIXEL.warm);
        rect(px + 3, py + 3, TILE - 6, 2, PIXEL.goldLight);
      }
    }
  }

  drawSpawn(SPAWN);
  drawWorkshop(GOAL);

  if (hover !== null && status === 'playing') {
    const x = hover.x * TILE;
    const y = hover.y * TILE;
    rect(x, y, TILE, 3, PIXEL.orange);
    rect(x, y + TILE - 3, TILE, 3, PIXEL.orange);
    rect(x, y, 3, TILE, PIXEL.orange);
    rect(x + TILE - 3, y, 3, TILE, PIXEL.orange);
  }

  for (const treeKey of trees) drawTree(pointFromKey(treeKey));
  for (const fireKey of campfires) drawCampfire(pointFromKey(fireKey));
  for (const fireworkKey of fireworks) drawFirework(pointFromKey(fireworkKey));
  for (const snowman of snowmen) drawSnowman(snowman);

  const now = performance.now();
  flashes = flashes.filter((flash) => now - flash.born < 450);
  for (const flash of flashes) {
    const c = center(flash);
    const progress = (now - flash.born) / 450;
    const radius = Math.floor(6 + progress * 24);
    const color = progress < 0.33 ? PIXEL.goldLight : progress < 0.66 ? PIXEL.orange : PIXEL.red;
    rect(c.x - radius, c.y - radius, radius * 2, 3, color);
    rect(c.x - radius, c.y + radius, radius * 2, 3, color);
    rect(c.x - radius, c.y - radius, 3, radius * 2, color);
    rect(c.x + radius, c.y - radius, 3, radius * 2, color);
  }
  ctx.restore();
}

function pointFromPointer(event: PointerEvent): Point | null {
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const artX = ((event.clientX - rect.left) / rect.width) * canvas.width - PAD_X;
  const artY = ((event.clientY - rect.top) / rect.height) * canvas.height;
  const point = {
    x: Math.floor(artX / TILE),
    y: Math.floor(artY / TILE),
  };
  return isInside(point) ? point : null;
}

canvas.addEventListener('pointerdown', (event) => {
  const point = pointFromPointer(event);
  if (point === null || status !== 'playing') return;
  event.preventDefault();
  if (selectedTool === 'remove') removeAt(point);
  else placeAt(point, selectedTool);
});

canvas.addEventListener('pointermove', (event) => {
  hover = pointFromPointer(event);
});

canvas.addEventListener('pointerleave', () => {
  hover = null;
});

for (const button of toolButtons) {
  button.addEventListener('click', () => {
    const tool = button.dataset.tool;
    if (isTool(tool)) selectedTool = tool;
    updateUI();
  });
}

restartButton.addEventListener('click', resetGame);

function frame(now: number): void {
  const delta = Math.min(now - previousFrame, 100);
  previousFrame = now;

  if (status === 'playing') {
    elapsed = Math.min(GAME_DURATION, elapsed + delta);
    if (elapsed >= GAME_DURATION) {
      status = 'won';
      setMessage('You survived 60 seconds! Restart to try a better maze.');
    } else {
      spawnClock += delta;
      if (spawnClock >= SPAWN_INTERVAL) {
        spawnClock = 0;
        spawnSnowman();
      }
      moveClock += delta;
      if (moveClock >= MOVE_INTERVAL) {
        moveClock = 0;
        moveSnowmen();
      }
    }
  }

  draw();
  updateUI();
  requestAnimationFrame(frame);
}

resetGame();
requestAnimationFrame(frame);
