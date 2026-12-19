import './style.css';

type Point = { x: number; y: number };
type Snowman = Point & { hp: number; previous: Point; moveStarted: number };
type PlaceTool = 'tree' | 'campfire' | 'firework';
type Tool = PlaceTool | 'remove';
type GameStatus = 'playing' | 'won' | 'lost';

const COLS = 11;
const ROWS = 7;
const TILE = 56;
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
        <span>Lives <strong id="lives">♥♥♥</strong></span>
        <span>Snowmen <strong id="snowman-count">1</strong></span>
      </div>
      <button id="restart" class="restart" type="button">Restart</button>
    </div>
    <div class="canvas-wrap">
      <canvas id="game" aria-label="Tile-based snowman tower defense game"></canvas>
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
      <p id="message" class="message" role="status"></p>
    </div>
  </div>
`;

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (element === null) throw new Error(`Missing ${selector}`);
  return element;
}

const canvas = required<HTMLCanvasElement>('#game');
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

canvas.width = COLS * TILE;
canvas.height = ROWS * TILE;

function resizeCanvas(): void {
  const rect = canvasWrap.getBoundingClientRect();
  const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height);
  if (!Number.isFinite(scale) || scale <= 0) return;
  canvas.style.width = `${canvas.width * scale}px`;
  canvas.style.height = `${canvas.height * scale}px`;
}

new ResizeObserver(resizeCanvas).observe(canvasWrap);
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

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
  snowmen.push({ ...SPAWN, hp: 2, previous: { ...SPAWN }, moveStarted: performance.now() });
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
  livesElement.textContent = '♥'.repeat(lives) + '♡'.repeat(3 - lives);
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

function drawTree(point: Point): void {
  const c = center(point);
  ctx.fillStyle = '#6b4f3a';
  ctx.fillRect(c.x - 3, c.y + 13, 6, 10);
  ctx.fillStyle = '#2f7d5b';
  ctx.beginPath();
  ctx.moveTo(c.x, c.y - 22);
  ctx.lineTo(c.x - 11, c.y - 7);
  ctx.lineTo(c.x + 11, c.y - 7);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(c.x, c.y - 13);
  ctx.lineTo(c.x - 15, c.y + 5);
  ctx.lineTo(c.x + 15, c.y + 5);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(c.x, c.y - 2);
  ctx.lineTo(c.x - 18, c.y + 17);
  ctx.lineTo(c.x + 18, c.y + 17);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#eaf7fb';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(c.x - 7, c.y - 8);
  ctx.lineTo(c.x, c.y - 12);
  ctx.lineTo(c.x + 7, c.y - 8);
  ctx.moveTo(c.x - 11, c.y + 4);
  ctx.lineTo(c.x, c.y);
  ctx.lineTo(c.x + 11, c.y + 4);
  ctx.stroke();
  ctx.fillStyle = '#f4d57a';
  ctx.beginPath();
  ctx.arc(c.x, c.y - 24, 2.5, 0, Math.PI * 2);
  ctx.fill();
}

function drawCampfire(point: Point): void {
  const c = center(point);
  ctx.fillStyle = '#52616b';
  ctx.fillRect(c.x - 17, c.y + 14, 34, 8);
  ctx.fillStyle = '#71808c';
  ctx.fillRect(c.x - 17, c.y + 14, 10, 8);
  ctx.fillRect(c.x + 7, c.y + 14, 10, 8);
  ctx.strokeStyle = '#7b4a2d';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(c.x - 14, c.y + 13);
  ctx.lineTo(c.x + 14, c.y + 3);
  ctx.moveTo(c.x - 14, c.y + 3);
  ctx.lineTo(c.x + 14, c.y + 13);
  ctx.stroke();
  ctx.fillStyle = '#f77f00';
  ctx.beginPath();
  ctx.moveTo(c.x, c.y - 21);
  ctx.quadraticCurveTo(c.x + 18, c.y - 2, c.x, c.y + 11);
  ctx.quadraticCurveTo(c.x - 18, c.y - 2, c.x, c.y - 21);
  ctx.fill();
  ctx.fillStyle = '#ffd166';
  ctx.beginPath();
  ctx.moveTo(c.x, c.y - 10);
  ctx.quadraticCurveTo(c.x + 8, c.y, c.x, c.y + 7);
  ctx.quadraticCurveTo(c.x - 8, c.y, c.x, c.y - 10);
  ctx.fill();
}

function drawFirework(point: Point): void {
  const c = center(point);
  ctx.fillStyle = '#52616b';
  ctx.fillRect(c.x - 13, c.y + 13, 26, 7);
  ctx.fillStyle = '#71808c';
  ctx.fillRect(c.x - 13, c.y + 13, 26, 2);
  ctx.fillStyle = '#e63946';
  ctx.fillRect(c.x - 8, c.y - 12, 16, 25);
  ctx.fillStyle = '#f1faee';
  ctx.fillRect(c.x - 8, c.y - 3, 16, 5);
  ctx.strokeStyle = '#f4a261';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(c.x, c.y - 12);
  ctx.lineTo(c.x + 5, c.y - 21);
  ctx.moveTo(c.x + 5, c.y - 21);
  ctx.lineTo(c.x + 11, c.y - 18);
  ctx.moveTo(c.x + 5, c.y - 21);
  ctx.lineTo(c.x + 2, c.y - 27);
  ctx.stroke();
}

function drawSnowman(snowman: Snowman): void {
  const progress = Math.min(1, Math.max(0, (performance.now() - snowman.moveStarted) / MOVE_INTERVAL));
  const from = center(snowman.previous);
  const to = center(snowman);
  const c = {
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress,
  };
  ctx.fillStyle = 'rgba(23, 50, 77, 0.18)';
  ctx.beginPath();
  ctx.ellipse(c.x, c.y + 21, 17, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#6b4f3a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(c.x - 12, c.y + 5);
  ctx.lineTo(c.x - 23, c.y - 3);
  ctx.moveTo(c.x + 12, c.y + 5);
  ctx.lineTo(c.x + 23, c.y - 3);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#b8d4e2';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(c.x, c.y + 9, 15, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(c.x, c.y - 11, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#17324d';
  ctx.beginPath();
  ctx.arc(c.x - 3, c.y - 13, 1.5, 0, Math.PI * 2);
  ctx.arc(c.x + 3, c.y - 13, 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f28c28';
  ctx.beginPath();
  ctx.moveTo(c.x, c.y - 9);
  ctx.lineTo(c.x + 9, c.y - 6);
  ctx.lineTo(c.x, c.y - 4);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#17324d';
  ctx.beginPath();
  ctx.arc(c.x, c.y + 7, 2, 0, Math.PI * 2);
  ctx.arc(c.x, c.y + 14, 2, 0, Math.PI * 2);
  ctx.fill();

  for (let i = 0; i < 2; i += 1) {
    ctx.fillStyle = i < snowman.hp ? '#e63946' : '#c7dce8';
    ctx.beginPath();
    ctx.arc(c.x - 6 + i * 12, c.y - 29, 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawEndpoint(point: Point, label: string, color: string, symbol: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(point.x * TILE + 2, point.y * TILE + 2, TILE - 4, TILE - 4);
  const c = center(point);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#17324d';
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillText(symbol, c.x, c.y - 5);
  ctx.font = 'bold 10px system-ui, sans-serif';
  ctx.fillText(label, c.x, c.y + 17);
}

function drawWorkshop(point: Point): void {
  const c = center(point);
  ctx.fillStyle = '#f8d47a';
  ctx.fillRect(point.x * TILE + 2, point.y * TILE + 2, TILE - 4, TILE - 4);
  ctx.fillStyle = '#b8232f';
  ctx.fillRect(c.x - 16, c.y - 2, 32, 20);
  ctx.fillStyle = '#f4f8fb';
  ctx.beginPath();
  ctx.moveTo(c.x - 21, c.y - 2);
  ctx.lineTo(c.x, c.y - 20);
  ctx.lineTo(c.x + 21, c.y - 2);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#17324d';
  ctx.fillRect(c.x - 4, c.y + 7, 8, 11);
  ctx.fillStyle = '#ffd166';
  ctx.fillRect(c.x - 12, c.y + 2, 5, 5);
  ctx.fillRect(c.x + 7, c.y + 2, 5, 5);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 8px ui-monospace, monospace';
  ctx.fillText('SANTA', c.x, c.y + 23);
}

function draw(): void {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  for (let y = 0; y < ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) {
      const point = { x, y };
      if (isMazeWall(point)) {
        ctx.fillStyle = '#60788c';
        ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
        ctx.fillStyle = '#a9c0d0';
        ctx.fillRect(x * TILE + 5, y * TILE + 5, TILE - 10, 5);
      } else {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#e4f0f6' : '#d5e7f0';
        ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
      }
      ctx.strokeStyle = '#c8dce8';
      ctx.lineWidth = 1;
      ctx.strokeRect(x * TILE + 0.5, y * TILE + 0.5, TILE - 1, TILE - 1);
    }
  }

  for (const fireKey of campfires) {
    const fire = pointFromKey(fireKey);
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const point = { x: fire.x + dx, y: fire.y + dy };
        if (!isInside(point)) continue;
        ctx.fillStyle = 'rgba(255, 157, 66, 0.16)';
        ctx.fillRect(point.x * TILE + 3, point.y * TILE + 3, TILE - 6, TILE - 6);
      }
    }
  }

  drawEndpoint(SPAWN, '', '#b9e4f5', '→');
  drawWorkshop(GOAL);

  if (hover !== null && status === 'playing') {
    ctx.strokeStyle = '#e76f51';
    ctx.lineWidth = 3;
    ctx.strokeRect(hover.x * TILE + 3, hover.y * TILE + 3, TILE - 6, TILE - 6);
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
    ctx.strokeStyle = `rgba(230, 57, 70, ${1 - progress})`;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(c.x, c.y, 10 + progress * TILE, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function pointFromPointer(event: PointerEvent): Point | null {
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const point = {
    x: Math.floor(((event.clientX - rect.left) / rect.width) * COLS),
    y: Math.floor(((event.clientY - rect.top) / rect.height) * ROWS),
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
