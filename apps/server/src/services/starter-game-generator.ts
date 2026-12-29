import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ServiceError } from "./json-helpers.js";
import { GAMESTUDIO_GIT_EXCLUDE_ENTRIES } from "./gamestudio-paths.js";
import { applyProjectStandardization } from "./project-standardization-service.js";

export const StarterGameGenreSchema = z.enum([
  "tower_defense",
  "roguelike",
  "card",
  "puzzle",
  "adventure",
  "custom",
]);
export type StarterGameGenre = z.infer<typeof StarterGameGenreSchema>;

export interface StarterGenreMeta {
  id: StarterGameGenre;
  label: string;
  shortLabel: string;
  coverPalette: string;
  defaultMechanicSummary: string;
}

export const STARTER_GAME_GENRES: Readonly<
  Record<StarterGameGenre, StarterGenreMeta>
> = {
  tower_defense: {
    id: "tower_defense",
    label: "🏰 策略塔防",
    shortLabel: "塔防",
    coverPalette: "indigo-cyan",
    defaultMechanicSummary: "放置冰冻/火焰防御塔，抵御波次怪物进攻核心基地",
  },
  roguelike: {
    id: "roguelike",
    label: "⚔️ 肉鸽割草",
    shortLabel: "肉鸽",
    coverPalette: "violet-rose",
    defaultMechanicSummary: "移动躲避并自动射击，拾取经验宝石升级三选一强化",
  },
  card: {
    id: "card",
    label: "🃏 卡牌对战",
    shortLabel: "卡牌",
    coverPalette: "amber-rose",
    defaultMechanicSummary: "合理分配每回合能量打出攻击、护盾与控制手牌击败强敌",
  },
  puzzle: {
    id: "puzzle",
    label: "🧩 休闲消除",
    shortLabel: "消除",
    coverPalette: "emerald-cyan",
    defaultMechanicSummary: "点击连通色块触发连锁消除与高分连击",
  },
  adventure: {
    id: "adventure",
    label: "🗺️ 剧情冒险",
    shortLabel: "冒险",
    coverPalette: "sky-indigo",
    defaultMechanicSummary: "探索未知分支剧情，权衡生命与金币触发多结局",
  },
  custom: {
    id: "custom",
    label: "✨ 创意沙盒",
    shortLabel: "创意",
    coverPalette: "fuchsia-indigo",
    defaultMechanicSummary: "可移动角色与互动目标的轻量 Canvas 沙盒底座",
  },
};

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolveSafeSubdir(gamesRoot: string, slug: string): string {
  if (!SLUG_RE.test(slug)) {
    throw new ServiceError(
      `Invalid game directory slug '${slug}'`,
      400,
      "INVALID_GAME_SLUG",
    );
  }
  const rootAbs = path.resolve(gamesRoot);
  fs.mkdirSync(rootAbs, { recursive: true });
  const rootReal = fs.realpathSync(rootAbs);
  const targetAbs = path.resolve(rootReal, slug);
  const rootPrefix = rootReal.endsWith(path.sep) ? rootReal : `${rootReal}${path.sep}`;
  const cmpRoot =
    process.platform === "darwin" || process.platform === "win32"
      ? rootReal.toLowerCase()
      : rootReal;
  const cmpPrefix =
    process.platform === "darwin" || process.platform === "win32"
      ? rootPrefix.toLowerCase()
      : rootPrefix;
  const cmpTarget =
    process.platform === "darwin" || process.platform === "win32"
      ? targetAbs.toLowerCase()
      : targetAbs;
  if (cmpTarget !== cmpRoot && !cmpTarget.startsWith(cmpPrefix)) {
    throw new ServiceError(
      "Starter game directory escapes gamesRoot",
      400,
      "INVALID_PATH",
    );
  }
  return targetAbs;
}

function resolvePaletteAccent(artStyle: string): {
  bg: string;
  accent: string;
  accent2: string;
} {
  const s = artStyle.toLowerCase();
  if (/赛博|霓虹|cyber|neon/.test(s)) {
    return { bg: "#090b16", accent: "#22d3ee", accent2: "#f43f5e" };
  }
  if (/水彩|治愈|手绘|warm/.test(s)) {
    return { bg: "#1c1917", accent: "#fbbf24", accent2: "#34d399" };
  }
  if (/像素|复古|pixel/.test(s)) {
    return { bg: "#141824", accent: "#a855f7", accent2: "#38bdf8" };
  }
  return { bg: "#0f172a", accent: "#6366f1", accent2: "#22c55e" };
}

function buildTowerDefenseScript(): string {
  return `
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const hud = document.getElementById('hud');
const btnWave = document.getElementById('primaryAction');
const btnModeFrost = document.getElementById('modeA');
const btnModeFlame = document.getElementById('modeB');

const COLS = 10, ROWS = 6, TILE = 64;
canvas.width = COLS * TILE;
canvas.height = ROWS * TILE;

const PATH = [
  {x:0,y:2},{x:1,y:2},{x:2,y:2},{x:2,y:1},{x:3,y:1},{x:4,y:1},
  {x:4,y:2},{x:4,y:3},{x:4,y:4},{x:5,y:4},{x:6,y:4},{x:6,y:3},
  {x:6,y:2},{x:7,y:2},{x:8,y:2},{x:9,y:2}
];
const pathSet = new Set(PATH.map(p => p.x + ',' + p.y));

let gold = 140, lives = 10, wave = 0, score = 0;
let buildType = 'frost';
let towers = [], enemies = [], bullets = [], spawnLeft = 0, spawnTimer = 0;
let gameOver = false;

btnModeFrost.textContent = '❄️ 冰霜塔 (50金)';
btnModeFlame.textContent = '🔥 火焰塔 (70金)';
btnModeFrost.onclick = () => { buildType = 'frost'; updateButtons(); };
btnModeFlame.onclick = () => { buildType = 'flame'; updateButtons(); };
btnWave.textContent = '▶️ 派出第 1 波怪物';
btnWave.onclick = () => {
  if (gameOver) { resetGame(); return; }
  if (spawnLeft === 0 && enemies.length === 0) {
    wave++;
    spawnLeft = 5 + wave * 3;
    spawnTimer = 0;
  }
};

function resetGame() {
  gold = 140; lives = 10; wave = 0; score = 0;
  towers = []; enemies = []; bullets = []; spawnLeft = 0; gameOver = false;
  btnWave.textContent = '▶️ 派出第 1 波怪物';
}

function updateButtons() {
  btnModeFrost.style.outline = buildType === 'frost' ? '2px solid #38bdf8' : 'none';
  btnModeFlame.style.outline = buildType === 'flame' ? '2px solid #fb7185' : 'none';
}
updateButtons();

canvas.addEventListener('click', (e) => {
  if (gameOver) return;
  const rect = canvas.getBoundingClientRect();
  const gx = Math.floor(((e.clientX - rect.left) / rect.width) * COLS);
  const gy = Math.floor(((e.clientY - rect.top) / rect.height) * ROWS);
  if (gx < 0 || gx >= COLS || gy < 0 || gy >= ROWS) return;
  if (pathSet.has(gx + ',' + gy)) return;
  if (towers.some(t => t.gx === gx && t.gy === gy)) return;
  const cost = buildType === 'frost' ? 50 : 70;
  if (gold < cost) return;
  gold -= cost;
  towers.push({ gx, gy, type: buildType, cd: 0 });
});

function tick() {
  if (!gameOver) {
    if (spawnLeft > 0) {
      spawnTimer--;
      if (spawnTimer <= 0) {
        const start = PATH[0];
        enemies.push({
          x: start.x * TILE + TILE / 2,
          y: start.y * TILE + TILE / 2,
          wp: 1,
          hp: 35 + wave * 18,
          maxHp: 35 + wave * 18,
          speed: 1.15 + Math.min(0.8, wave * 0.08),
          slow: 0,
          freeze: 0,
          stacks: 0
        });
        spawnLeft--;
        spawnTimer = 38;
      }
    }
    for (let i = enemies.length - 1; i >= 0; i--) {
      const en = enemies[i];
      if (en.freeze > 0) { en.freeze--; continue; }
      const targetWp = PATH[en.wp];
      if (!targetWp) {
        enemies.splice(i, 1);
        lives--;
        if (lives <= 0) { gameOver = true; btnWave.textContent = '🔄 重新开始'; }
        continue;
      }
      const tx = targetWp.x * TILE + TILE / 2;
      const ty = targetWp.y * TILE + TILE / 2;
      const dx = tx - en.x, dy = ty - en.y;
      const dist = Math.hypot(dx, dy);
      const spd = en.speed * (en.slow > 0 ? 0.55 : 1);
      if (en.slow > 0) en.slow--;
      if (dist <= spd) { en.x = tx; en.y = ty; en.wp++; }
      else { en.x += (dx / dist) * spd; en.y += (dy / dist) * spd; }
    }
    for (const tw of towers) {
      if (tw.cd > 0) { tw.cd--; continue; }
      const tx = tw.gx * TILE + TILE / 2, ty = tw.gy * TILE + TILE / 2;
      const range = tw.type === 'frost' ? 145 : 125;
      const target = enemies.find(en => Math.hypot(en.x - tx, en.y - ty) <= range);
      if (target) {
        bullets.push({ x: tx, y: ty, target, type: tw.type });
        tw.cd = tw.type === 'frost' ? 28 : 42;
      }
    }
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      if (!enemies.includes(b.target)) { bullets.splice(i, 1); continue; }
      const dx = b.target.x - b.x, dy = b.target.y - b.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 10) {
        if (b.type === 'frost') {
          b.target.hp -= 12;
          b.target.slow = 90;
          b.target.stacks++;
          if (b.target.stacks >= 3) { b.target.freeze = 75; b.target.stacks = 0; }
        } else {
          for (const en of enemies) {
            if (Math.hypot(en.x - b.target.x, en.y - b.target.y) <= 68) en.hp -= 24;
          }
        }
        bullets.splice(i, 1);
      } else {
        b.x += (dx / dist) * 6;
        b.y += (dy / dist) * 6;
      }
    }
    for (let i = enemies.length - 1; i >= 0; i--) {
      if (enemies[i].hp <= 0) { enemies.splice(i, 1); gold += 18; score += 10; }
    }
    if (!gameOver && wave > 0 && spawnLeft === 0 && enemies.length === 0) {
      btnWave.textContent = '▶️ 派出第 ' + (wave + 1) + ' 波怪物';
    }
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const onPath = pathSet.has(x + ',' + y);
      ctx.fillStyle = onPath ? '#334155' : '#1e293b';
      ctx.fillRect(x * TILE + 1, y * TILE + 1, TILE - 2, TILE - 2);
    }
  }
  for (const tw of towers) {
    const cx = tw.gx * TILE + TILE / 2, cy = tw.gy * TILE + TILE / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 18, 0, Math.PI * 2);
    ctx.fillStyle = tw.type === 'frost' ? '#38bdf8' : '#fb7185';
    ctx.fill();
  }
  for (const en of enemies) {
    ctx.fillStyle = en.freeze > 0 ? '#7dd3fc' : '#f59e0b';
    ctx.fillRect(en.x - 12, en.y - 12, 24, 24);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(en.x - 14, en.y - 20, 28, 4);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(en.x - 14, en.y - 20, 28 * Math.max(0, en.hp / en.maxHp), 4);
  }
  for (const b of bullets) {
    ctx.beginPath();
    ctx.arc(b.x, b.y, 5, 0, Math.PI * 2);
    ctx.fillStyle = b.type === 'frost' ? '#bae6fd' : '#fda4af';
    ctx.fill();
  }
  hud.textContent = '金币 ' + gold + ' · 基地生命 ' + lives + ' · 波次 ' + wave + ' · 得分 ' + score + (gameOver ? ' · 基地失守!' : '');
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
`;
}

function buildRoguelikeScript(): string {
  return `
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const hud = document.getElementById('hud');
const btnAction = document.getElementById('primaryAction');
const modeA = document.getElementById('modeA');
const modeB = document.getElementById('modeB');
canvas.width = 640; canvas.height = 384;
modeA.style.display = 'none';
modeB.style.display = 'none';
btnAction.textContent = '🔄 重新挑战';

const keys = {};
let player = { x: 320, y: 192, hp: 100, lv: 1, xp: 0, rate: 26, cd: 0, dmg: 18 };
let monsters = [], shots = [], gems = [], score = 0, frame = 0, over = false;
function reset() {
  player = { x: 320, y: 192, hp: 100, lv: 1, xp: 0, rate: 26, cd: 0, dmg: 18 };
  monsters = []; shots = []; gems = []; score = 0; frame = 0; over = false;
}
btnAction.onclick = reset;
window.addEventListener('keydown', e => keys[e.key.toLowerCase()] = true);
window.addEventListener('keyup', e => keys[e.key.toLowerCase()] = false);
canvas.addEventListener('mousemove', e => {
  if (over) return;
  const r = canvas.getBoundingClientRect();
  const tx = ((e.clientX - r.left) / r.width) * canvas.width;
  const ty = ((e.clientY - r.top) / r.height) * canvas.height;
  player.x += (tx - player.x) * 0.14;
  player.y += (ty - player.y) * 0.14;
});

function tick() {
  if (!over) {
    frame++;
    if (keys['w'] || keys['arrowup']) player.y -= 3;
    if (keys['s'] || keys['arrowdown']) player.y += 3;
    if (keys['a'] || keys['arrowleft']) player.x -= 3;
    if (keys['d'] || keys['arrowright']) player.x += 3;
    player.x = Math.max(16, Math.min(624, player.x));
    player.y = Math.max(16, Math.min(368, player.y));
    if (frame % Math.max(18, 46 - player.lv * 3) === 0) {
      const edge = Math.floor(Math.random() * 4);
      const sx = edge === 0 ? 0 : edge === 1 ? 640 : Math.random() * 640;
      const sy = edge === 2 ? 0 : edge === 3 ? 384 : Math.random() * 384;
      monsters.push({ x: sx, y: sy, hp: 20 + player.lv * 8 });
    }
    if (player.cd > 0) player.cd--;
    else if (monsters.length > 0) {
      let best = monsters[0], bd = Infinity;
      for (const m of monsters) { const d = Math.hypot(m.x - player.x, m.y - player.y); if (d < bd) { bd = d; best = m; } }
      const dx = best.x - player.x, dy = best.y - player.y, d = Math.max(1, Math.hypot(dx, dy));
      shots.push({ x: player.x, y: player.y, vx: (dx / d) * 6.5, vy: (dy / d) * 6.5 });
      player.cd = player.rate;
    }
    for (let i = shots.length - 1; i >= 0; i--) {
      const s = shots[i]; s.x += s.vx; s.y += s.vy;
      if (s.x < 0 || s.x > 640 || s.y < 0 || s.y > 384) { shots.splice(i, 1); continue; }
      for (let j = monsters.length - 1; j >= 0; j--) {
        if (Math.hypot(s.x - monsters[j].x, s.y - monsters[j].y) < 16) {
          monsters[j].hp -= player.dmg; shots.splice(i, 1);
          if (monsters[j].hp <= 0) {
            gems.push({ x: monsters[j].x, y: monsters[j].y });
            monsters.splice(j, 1); score += 10;
          }
          break;
        }
      }
    }
    for (const m of monsters) {
      const dx = player.x - m.x, dy = player.y - m.y, d = Math.max(1, Math.hypot(dx, dy));
      m.x += (dx / d) * 1.4; m.y += (dy / d) * 1.4;
      if (d < 18) { player.hp -= 0.4; if (player.hp <= 0) over = true; }
    }
    for (let i = gems.length - 1; i >= 0; i--) {
      if (Math.hypot(gems[i].x - player.x, gems[i].y - player.y) < 28) {
        gems.splice(i, 1); player.xp += 1;
        if (player.xp >= player.lv * 4) { player.lv++; player.xp = 0; player.dmg += 6; player.rate = Math.max(10, player.rate - 2); }
      }
    }
  }
  ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, 640, 384);
  ctx.fillStyle = '#22c55e'; for (const g of gems) ctx.fillRect(g.x - 4, g.y - 4, 8, 8);
  ctx.fillStyle = '#f43f5e'; for (const m of monsters) { ctx.beginPath(); ctx.arc(m.x, m.y, 11, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = '#fef08a'; for (const s of shots) { ctx.beginPath(); ctx.arc(s.x, s.y, 4, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.arc(player.x, player.y, 13, 0, Math.PI * 2); ctx.fill();
  hud.textContent = 'HP ' + Math.max(0, Math.ceil(player.hp)) + ' · Lv ' + player.lv + ' · 击杀分 ' + score + ' （移动鼠标/WASD控制）' + (over ? ' · 挑战结束' : '');
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
`;
}

function buildGenericInteractiveScript(genre: StarterGameGenre): string {
  const hint = genre === "card" ? "点击下方按钮出牌：重击 / 护盾 / 结束回合" : "点击或移动画布互动收集能量点";
  if (genre === "card") {
    return `
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const hud = document.getElementById('hud');
const btnTurn = document.getElementById('primaryAction');
const btnAtk = document.getElementById('modeA');
const btnBlk = document.getElementById('modeB');
canvas.width = 640; canvas.height = 360;
let hp = 40, block = 0, energy = 3, enemyHp = 55, enemyIntent = 9, turn = 1, won = false, lost = false;
btnAtk.textContent = '⚔️ 猛击 (1费 · 10伤害)';
btnBlk.textContent = '🛡️ 格挡 (1费 · +8护盾)';
btnTurn.textContent = '⏭️ 结束回合';
btnAtk.onclick = () => { if (!won && !lost && energy >= 1) { energy--; enemyHp = Math.max(0, enemyHp - 10); if (enemyHp === 0) won = true; } };
btnBlk.onclick = () => { if (!won && !lost && energy >= 1) { energy--; block += 8; } };
btnTurn.onclick = () => {
  if (won || lost) { hp=40; block=0; energy=3; enemyHp=55; enemyIntent=9; turn=1; won=false; lost=false; btnTurn.textContent='⏭️ 结束回合'; return; }
  const dmg = Math.max(0, enemyIntent - block);
  hp = Math.max(0, hp - dmg);
  block = 0; energy = 3; turn++; enemyIntent = 7 + ((turn * 3) % 7);
  if (hp <= 0) { lost = true; btnTurn.textContent = '🔄 重新开局'; }
};
function draw() {
  ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, 640, 360);
  ctx.fillStyle = '#38bdf8'; ctx.fillRect(90, 140, 90, 110);
  ctx.fillStyle = '#f8fafc'; ctx.font = 'bold 16px sans-serif'; ctx.fillText('英雄 HP:' + hp + ' 盾:' + block, 68, 125);
  ctx.fillStyle = '#f43f5e'; ctx.fillRect(450, 110, 100, 140);
  ctx.fillStyle = '#fecdd3'; ctx.fillText('BOSS HP:' + enemyHp, 450, 95);
  ctx.fillText('下回合意图: ⚔️ ' + enemyIntent, 438, 275);
  if (won) { ctx.fillStyle = '#4ade80'; ctx.font = 'bold 26px sans-serif'; ctx.fillText('🎉 胜利！击败守护者', 200, 56); btnTurn.textContent='🔄 再来一局'; }
  if (lost) { ctx.fillStyle = '#fb7185'; ctx.font = 'bold 26px sans-serif'; ctx.fillText('💥 挑战失败', 240, 56); }
  hud.textContent = '第 ' + turn + ' 回合 · 剩余能量 ' + energy + '/3 · ' + '${hint}';
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
`;
  }
  return `
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const hud = document.getElementById('hud');
const btnAction = document.getElementById('primaryAction');
document.getElementById('modeA').style.display = 'none';
document.getElementById('modeB').style.display = 'none';
canvas.width = 640; canvas.height = 360;
let px = 320, py = 180, tx = 320, ty = 180, score = 0;
let stars = Array.from({length: 6}, () => ({x: 60 + Math.random() * 520, y: 50 + Math.random() * 260}));
btnAction.textContent = '✨ 刷新目标点';
btnAction.onclick = () => { stars = Array.from({length: 6}, () => ({x: 60 + Math.random() * 520, y: 50 + Math.random() * 260})); };
canvas.addEventListener('click', (e) => {
  const r = canvas.getBoundingClientRect();
  tx = ((e.clientX - r.left) / r.width) * 640;
  ty = ((e.clientY - r.top) / r.height) * 360;
});
function draw() {
  px += (tx - px) * 0.12; py += (ty - py) * 0.12;
  ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, 640, 360);
  for (let i = stars.length - 1; i >= 0; i--) {
    const s = stars[i];
    if (Math.hypot(s.x - px, s.y - py) < 24) {
      score += 10;
      stars[i] = { x: 60 + Math.random() * 520, y: 50 + Math.random() * 260 };
    }
    ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.arc(s.x, s.y, 10, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = '#6366f1'; ctx.beginPath(); ctx.arc(px, py, 16, 0, Math.PI * 2); ctx.fill();
  hud.textContent = '得分 ' + score + ' · 点击画布移动角色收集光点';
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
`;
}

function buildStarterHtml(params: {
  name: string;
  idea: string;
  genre: StarterGameGenre;
  artStyle: string;
}): string {
  const genreMeta = STARTER_GAME_GENRES[params.genre];
  const palette = resolvePaletteAccent(params.artStyle);
  const safeName = escapeHtml(params.name);
  const safeIdea = escapeHtml(params.idea);
  const safeArt = escapeHtml(params.artStyle || "明快现代风");
  const script =
    params.genre === "tower_defense"
      ? buildTowerDefenseScript()
      : params.genre === "roguelike"
        ? buildRoguelikeScript()
        : buildGenericInteractiveScript(params.genre);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeName} · GameStudio 可玩原型</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: ${palette.bg};
      color: #f1f5f9;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      padding: 14px;
      gap: 10px;
      min-height: 100vh;
    }
    .header {
      width: 100%;
      max-width: 680px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 14px;
      border-radius: 12px;
      background: rgba(255,255,255,0.05);
      border: 1px solid rgba(255,255,255,0.1);
    }
    .title { font-size: 15px; font-weight: 700; }
    .meta { font-size: 12px; color: #94a3b8; margin-top: 2px; }
    .hud {
      width: 100%;
      max-width: 680px;
      font-size: 13px;
      font-weight: 600;
      color: ${palette.accent};
      padding: 4px 2px;
    }
    canvas {
      width: 100%;
      max-width: 680px;
      border-radius: 12px;
      border: 1px solid rgba(255,255,255,0.12);
      cursor: crosshair;
      background: #0b1120;
    }
    .controls {
      width: 100%;
      max-width: 680px;
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    button {
      border: 1px solid rgba(255,255,255,0.18);
      background: rgba(255,255,255,0.08);
      color: #f8fafc;
      padding: 8px 14px;
      border-radius: 10px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    button#primaryAction {
      background: ${palette.accent};
      border-color: ${palette.accent};
      color: #ffffff;
    }
    button:hover { opacity: 0.92; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="title">${safeName}（${escapeHtml(genreMeta.shortLabel)}原型）</div>
      <div class="meta">视觉风格：${safeArt} · 初始创意：${safeIdea.slice(0, 80)}</div>
    </div>
  </div>
  <div id="hud" class="hud">载入游戏引擎中...</div>
  <canvas id="gameCanvas"></canvas>
  <div class="controls">
    <button id="modeA" type="button"></button>
    <button id="modeB" type="button"></button>
    <button id="primaryAction" type="button">开始</button>
  </div>
  <script>${script}</script>
</body>
</html>
`;
}

export interface ScaffoldStarterGameResult {
  dirPath: string;
  indexPath: string;
  designMd: string;
  coverPalette: string;
}

/** 为零基础新游戏在安全沙箱目录创建开箱即玩的 HTML5 工程与设计文档 */
export function scaffoldStarterWebGame(params: {
  gamesRoot: string;
  slug: string;
  name: string;
  idea: string;
  genre: StarterGameGenre;
  artStyle?: string;
}): ScaffoldStarterGameResult {
  const dirPath = resolveSafeSubdir(params.gamesRoot, params.slug);
  const docsDir = path.join(dirPath, "docs");
  fs.mkdirSync(docsDir, { recursive: true });

  const genreMeta = STARTER_GAME_GENRES[params.genre];
  const artStyle = (params.artStyle ?? "").trim() || "明快现代风";
  const indexPath = path.join(dirPath, "index.html");
  const html = buildStarterHtml({
    name: params.name,
    idea: params.idea,
    genre: params.genre,
    artStyle,
  });
  fs.writeFileSync(indexPath, html, "utf8");

  const designMd = [
    `# ${params.name} · 核心设计文档`,
    "",
    `- **游戏类型**：${genreMeta.label}`,
    `- **美术风格**：${artStyle}`,
    `- **创作者原始想法**：${params.idea}`,
    "",
    "## 当前可玩底座",
    `- ${genreMeta.defaultMechanicSummary}`,
    "- 后续在创作工作台确认「总方案 -> 专项方案 -> 任务表」后，AI 会直接迭代本工程目录中的 `index.html` 与 `docs/`。",
  ].join("\n");
  fs.writeFileSync(path.join(dirPath, "GAME_DESIGN.md"), designMd, "utf8");

  const agentsMd = [
    `# ${params.name} · 创作工程指南`,
    "",
    "- 这是一个面向零基础创作者的纯前端可玩游戏工程，入口文件为根目录下的 `index.html`。",
    "- 修改玩法、画面与数值时，请尽量保持 `index.html` 自包含（内联样式与脚本，不依赖外网 CDN 或外部服务器请求），以便右侧「实时预览」沙箱立即生效。",
    "- 所有策划、技术、美术、玩法与 QA 方案会同步保存在 `docs/` 目录下。",
  ].join("\n");
  fs.writeFileSync(path.join(dirPath, "AGENTS.md"), agentsMd, "utf8");

  const gitignorePath = path.join(dirPath, ".gitignore");
  if (!fs.existsSync(gitignorePath)) {
    fs.writeFileSync(
      gitignorePath,
      [...GAMESTUDIO_GIT_EXCLUDE_ENTRIES, ""].join("\n"),
      "utf8",
    );
  }

  const hadGitRepo = fs.existsSync(path.join(dirPath, ".git"));
  if (!hadGitRepo) {
    try {
      execFileSync("git", ["init", "-q", "-b", "main"], {
        cwd: dirPath,
        windowsHide: true,
      });
    } catch {
      execFileSync("git", ["init", "-q"], { cwd: dirPath, windowsHide: true });
      execFileSync("git", ["checkout", "-B", "main"], {
        cwd: dirPath,
        windowsHide: true,
      });
    }
    execFileSync("git", ["config", "user.email", "studio@gamestudio.local"], {
      cwd: dirPath,
      windowsHide: true,
    });
    execFileSync("git", ["config", "user.name", "GameStudio"], {
      cwd: dirPath,
      windowsHide: true,
    });
  }

  applyProjectStandardization(dirPath, {
    mode: "non_destructive",
    projectName: params.name,
    engineType: "web",
    ensureAgentsMd: false,
    configureGitExclude: true,
  });

  if (!hadGitRepo) {
    execFileSync("git", ["add", "."], { cwd: dirPath, windowsHide: true });
    execFileSync("git", ["commit", "-q", "-m", "chore: init starter game"], {
      cwd: dirPath,
      windowsHide: true,
    });
  }

  return {
    dirPath,
    indexPath,
    designMd,
    coverPalette: genreMeta.coverPalette,
  };
}

/** 安全地把蓝图五份文档同步写入零配置游戏工程的 docs/ 目录 */
export function syncBlueprintDocsToWorkspace(
  starterWebDir: string,
  gamesRoot: string,
  docs: {
    conceptDocMd?: string;
    techDocMd?: string;
    artDocMd?: string;
    gameplayDocMd?: string;
    qaDocMd?: string;
  },
): void {
  const rootAbs = path.resolve(gamesRoot);
  if (!fs.existsSync(rootAbs) || !fs.existsSync(starterWebDir)) {
    return;
  }
  const rootReal = fs.realpathSync(rootAbs);
  const targetReal = fs.realpathSync(starterWebDir);
  const rootPrefix = rootReal.endsWith(path.sep) ? rootReal : `${rootReal}${path.sep}`;
  const cmpRoot =
    process.platform === "darwin" || process.platform === "win32"
      ? rootReal.toLowerCase()
      : rootReal;
  const cmpPrefix =
    process.platform === "darwin" || process.platform === "win32"
      ? rootPrefix.toLowerCase()
      : rootPrefix;
  const cmpTarget =
    process.platform === "darwin" || process.platform === "win32"
      ? targetReal.toLowerCase()
      : targetReal;
  if (cmpTarget !== cmpRoot && !cmpTarget.startsWith(cmpPrefix)) {
    return;
  }

  const docsDir = path.join(targetReal, "docs");
  fs.mkdirSync(docsDir, { recursive: true });
  const pairs: Array<[string, string | undefined]> = [
    ["CONCEPT.md", docs.conceptDocMd],
    ["TECH_PLAN.md", docs.techDocMd],
    ["ART_PLAN.md", docs.artDocMd],
    ["GAMEPLAY_PLAN.md", docs.gameplayDocMd],
    ["QA_PLAN.md", docs.qaDocMd],
  ];
  for (const [filename, content] of pairs) {
    if (typeof content === "string" && content.trim()) {
      fs.writeFileSync(path.join(docsDir, filename), content, "utf8");
    }
  }
}
