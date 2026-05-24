import React, { useEffect, useReducer, useRef, useState } from 'react';

// ─── Field & entity constants (logical SVG units) ─────────────────────────────
const FIELD_W = 800;
const FIELD_H = 600;

const PLAYER_W = 54;
const PLAYER_H = 30;
const PLAYER_TOP = FIELD_H - 58;
const PLAYER_SPEED = 400;            // px / sec

const LASER_W = 4;
const LASER_H = 18;
const LASER_SPEED = 700;             // px / sec (upward)
const FIRE_COOLDOWN = 0.24;          // sec — strict debounced fire rate

const COLS = 5;
const ROWS = 4;
const TOTAL = COLS * ROWS;
const INV_W = 46;
const INV_H = 30;
const GAP_X = 30;
const GAP_Y = 24;
const GRID_W = COLS * INV_W + (COLS - 1) * GAP_X;
const GRID_START_X = (FIELD_W - GRID_W) / 2;
const GRID_START_Y = 70;
const INV_MARGIN = 22;
const INV_DROP = 22;
const INV_BASE_SPEED = 28;
const INV_SPEED_RANGE = 140;
const BASELINE_Y = 500;              // invader bottom past this → game over

const INV_COLORS = ['#ff3df0', '#e14dff', '#b14dff', '#9d6bff'];
const PLAYER_CYAN = '#22e7ff';

const KILL_POINTS = 100;
const TIME_BONUS_BASE = 4000;        // victory time bonus awarded at t = 0s
const TIME_BONUS_DECAY = 80;         // points shed per second elapsed

// ─── Types ────────────────────────────────────────────────────────────────────
type Status = 'start' | 'playing' | 'won' | 'lost';
type Laser = { id: number; x: number; y: number; dead?: boolean };
type Invader = { id: number; col: number; row: number; alive: boolean; x: number; y: number; type: number };
type Particle = { id: number; x: number; y: number; vx: number; vy: number; life: number; maxLife: number; size: number; color: string };
type Star = { x: number; y: number; r: number; o: number; vy: number };
type Game = {
  player: { x: number };
  lasers: Laser[];
  invaders: Invader[];
  particles: Particle[];
  stars: Star[];
  dir: number;
  lastFire: number;
};

// ─── Helpers ───────────────────────────────────────────────────────────────────
function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const d = Math.floor((sec * 10) % 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${d}`;
}

// ─── Factories ─────────────────────────────────────────────────────────────────
function buildStars(): Star[] {
  return Array.from({ length: 70 }, () => ({
    x: Math.random() * FIELD_W,
    y: Math.random() * FIELD_H,
    r: Math.random() * 1.4 + 0.3,
    o: Math.random() * 0.5 + 0.2,
    vy: Math.random() * 14 + 5,
  }));
}

function buildInvaders(idRef: { current: number }): Invader[] {
  const arr: Invader[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      arr.push({
        id: idRef.current++,
        col: c, row: r, type: r, alive: true,
        x: GRID_START_X + c * (INV_W + GAP_X),
        y: GRID_START_Y + r * (INV_H + GAP_Y),
      });
    }
  }
  return arr;
}

// ─── Component ──────────────────────────────────────────────────────────────────
export default function SpaceInvaders() {
  const [, force] = useReducer((n: number) => (n + 1) % 1e9, 0);

  const [status, setStatus] = useState<Status>('start');
  const [score, setScore]   = useState(0);
  const [remaining, setRemaining] = useState(TOTAL);
  const [timeBonus, setTimeBonus] = useState(0);

  const idRef     = useRef(1);
  const game      = useRef<Game>({
    player: { x: (FIELD_W - PLAYER_W) / 2 },
    lasers: [], invaders: [], particles: [], stars: buildStars(),
    dir: 1, lastFire: 0,
  });
  const keys      = useRef({ left: false, right: false, fire: false });
  const statusRef = useRef<Status>('start');
  const scoreRef  = useRef(0);
  const scoreShownRef = useRef(0);
  const remShownRef   = useRef(TOTAL);
  const startTimeRef  = useRef(0);
  const elapsedRef    = useRef(0);
  const lastRef   = useRef(0);
  const nowRef    = useRef(0);
  const rafRef    = useRef(0);
  const startRef  = useRef<() => void>(() => {});

  const setGameStatus = (s: Status) => { statusRef.current = s; setStatus(s); };

  const spawnBurst = (x: number, y: number, color: string) => {
    const g = game.current;
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 50 + Math.random() * 190;
      const life = 0.45 + Math.random() * 0.5;
      g.particles.push({
        id: idRef.current++, x, y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40,
        life, maxLife: life,
        size: 1.6 + Math.random() * 2.6,
        color: Math.random() < 0.25 ? PLAYER_CYAN : color,
      });
    }
  };

  const start = () => {
    const g = game.current;
    g.player.x = (FIELD_W - PLAYER_W) / 2;
    g.lasers = [];
    g.particles = [];
    g.invaders = buildInvaders(idRef);
    g.dir = 1;
    g.lastFire = 0;
    scoreRef.current = 0;
    scoreShownRef.current = 0;
    remShownRef.current = TOTAL;
    startTimeRef.current = performance.now();
    elapsedRef.current = 0;
    setScore(0);
    setRemaining(TOTAL);
    setTimeBonus(0);
    keys.current.fire = false;
    setGameStatus('playing');
  };
  startRef.current = start;

  // ── Input ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const k = e.key;
      if (k === ' ' || k === 'Spacebar' || k === 'Enter') {
        e.preventDefault();
        if (statusRef.current === 'playing') keys.current.fire = true;
        else startRef.current();
        return;
      }
      if (k === 'ArrowLeft'  || k === 'a' || k === 'A') { keys.current.left = true;  e.preventDefault(); }
      if (k === 'ArrowRight' || k === 'd' || k === 'D') { keys.current.right = true; e.preventDefault(); }
      if (k === 'ArrowUp' || k === 'ArrowDown') e.preventDefault();
    };
    const up = (e: KeyboardEvent) => {
      const k = e.key;
      if (k === ' ' || k === 'Spacebar') keys.current.fire = false;
      if (k === 'ArrowLeft'  || k === 'a' || k === 'A') keys.current.left = false;
      if (k === 'ArrowRight' || k === 'd' || k === 'D') keys.current.right = false;
    };
    const blur = () => { keys.current.left = keys.current.right = keys.current.fire = false; };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  // ── Game loop (requestAnimationFrame, delta-time) ───────────────────────────
  useEffect(() => {
    const step = (now: number) => {
      nowRef.current = now;
      let dt = (now - (lastRef.current || now)) / 1000;
      lastRef.current = now;
      if (dt > 0.05) dt = 0.05;          // clamp after tab-switch / hitch

      const g = game.current;

      // Starfield drift (always animates, even on menus)
      for (const s of g.stars) {
        s.y += s.vy * dt;
        if (s.y > FIELD_H) { s.y = 0; s.x = Math.random() * FIELD_W; }
      }

      if (statusRef.current === 'playing') {
        elapsedRef.current = (now - startTimeRef.current) / 1000;

        // Player movement
        const k = keys.current;
        const vx = (k.right ? 1 : 0) - (k.left ? 1 : 0);
        g.player.x = Math.max(0, Math.min(FIELD_W - PLAYER_W, g.player.x + vx * PLAYER_SPEED * dt));

        // Firing (debounced by cooldown)
        if (k.fire && now - g.lastFire >= FIRE_COOLDOWN * 1000) {
          g.lasers.push({ id: idRef.current++, x: g.player.x + PLAYER_W / 2 - LASER_W / 2, y: PLAYER_TOP - LASER_H });
          g.lastFire = now;
        }

        // Lasers
        for (const l of g.lasers) l.y -= LASER_SPEED * dt;
        g.lasers = g.lasers.filter(l => l.y + LASER_H > 0);

        // Invader formation movement
        const alive = g.invaders.filter(i => i.alive);
        const speed = INV_BASE_SPEED + (1 - alive.length / TOTAL) * INV_SPEED_RANGE;
        const move = g.dir * speed * dt;
        for (const i of alive) i.x += move;

        let minX = Infinity, maxX = -Infinity;
        for (const i of alive) { if (i.x < minX) minX = i.x; if (i.x + INV_W > maxX) maxX = i.x + INV_W; }
        if (g.dir > 0 && maxX > FIELD_W - INV_MARGIN) { g.dir = -1; for (const i of alive) i.y += INV_DROP; }
        else if (g.dir < 0 && minX < INV_MARGIN)      { g.dir = 1;  for (const i of alive) i.y += INV_DROP; }

        // Collisions — AABB laser × invader
        for (const l of g.lasers) {
          if (l.dead) continue;
          for (const i of alive) {
            if (!i.alive) continue;
            if (l.x < i.x + INV_W && l.x + LASER_W > i.x && l.y < i.y + INV_H && l.y + LASER_H > i.y) {
              i.alive = false;
              l.dead = true;
              scoreRef.current += KILL_POINTS;
              spawnBurst(i.x + INV_W / 2, i.y + INV_H / 2, INV_COLORS[i.type]);
              break;
            }
          }
        }
        if (g.lasers.some(l => l.dead)) g.lasers = g.lasers.filter(l => !l.dead);

        // Sync HUD state only on change
        if (scoreRef.current !== scoreShownRef.current) { scoreShownRef.current = scoreRef.current; setScore(scoreRef.current); }
        const rem = g.invaders.reduce((n, i) => n + (i.alive ? 1 : 0), 0);
        if (rem !== remShownRef.current) { remShownRef.current = rem; setRemaining(rem); }

        // Win / lose
        if (rem === 0) {
          const bonus = Math.max(0, Math.round(TIME_BONUS_BASE - elapsedRef.current * TIME_BONUS_DECAY));
          setTimeBonus(bonus);
          setGameStatus('won');
        } else {
          for (const i of g.invaders) {
            if (i.alive && i.y + INV_H >= BASELINE_Y) { setGameStatus('lost'); break; }
          }
        }
      }

      // Particles always integrate (so bursts finish on end screens)
      for (const p of g.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 150 * dt; p.life -= dt; }
      if (g.particles.length) g.particles = g.particles.filter(p => p.life > 0);

      force();
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(rafRef.current); lastRef.current = 0; };
  }, []);

  // ── Render ───────────────────────────────────────────────────────────────────
  const g = game.current;
  const flame = 0.65 + 0.35 * Math.abs(Math.sin(nowRef.current / 55));

  return (
    <div style={S.page}>
      <style>{CSS}</style>

      <div style={S.frame}>
        {/* HUD top bar */}
        <div style={S.hud}>
          <div style={S.hudBlock}>
            <span style={S.hudLabel}>SCORE</span>
            <span style={{ ...S.hudValue, color: PLAYER_CYAN, textShadow: `0 0 10px ${PLAYER_CYAN}` }}>
              {String(score).padStart(5, '0')}
            </span>
          </div>
          <div style={S.hudCenter}>
            <div style={S.hudTitle}>SPACE&nbsp;INVADERS</div>
            <div style={S.hudTimer}>{fmtTime(elapsedRef.current)}</div>
          </div>
          <div style={{ ...S.hudBlock, alignItems: 'flex-end' }}>
            <span style={S.hudLabel}>INVADERS</span>
            <span style={{ ...S.hudValue, color: '#ff5cf0', textShadow: '0 0 10px #ff5cf0' }}>
              {String(remaining).padStart(2, '0')}
            </span>
          </div>
        </div>

        {/* Playing field */}
        <svg viewBox={`0 0 ${FIELD_W} ${FIELD_H}`} style={S.svg} preserveAspectRatio="xMidYMid meet">
          <defs>
            <radialGradient id="bg" cx="50%" cy="32%" r="85%">
              <stop offset="0%"  stopColor="#0b1030" />
              <stop offset="55%" stopColor="#060818" />
              <stop offset="100%" stopColor="#02030a" />
            </radialGradient>
            <linearGradient id="shipGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#9bf6ff" />
              <stop offset="55%" stopColor={PLAYER_CYAN} />
              <stop offset="100%" stopColor="#0a7fa8" />
            </linearGradient>
            <linearGradient id="laserGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="100%" stopColor={PLAYER_CYAN} />
            </linearGradient>
            <filter id="glow" x="-70%" y="-70%" width="240%" height="240%">
              <feGaussianBlur stdDeviation="2.4" result="b" />
              <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>

          {/* Background + starfield */}
          <rect x={0} y={0} width={FIELD_W} height={FIELD_H} fill="url(#bg)" />
          {g.stars.map((s, i) => (
            <circle key={`s${i}`} cx={s.x} cy={s.y} r={s.r} fill="#bcd8ff" opacity={s.o} />
          ))}

          {/* Danger baseline */}
          <line x1={0} y1={BASELINE_Y} x2={FIELD_W} y2={BASELINE_Y}
            stroke="#ff2d6b" strokeWidth={1} strokeDasharray="10 10" opacity={0.35} />

          {/* Invaders */}
          <g>
            {g.invaders.filter(i => i.alive).map(i => (
              <Invader key={i.id} x={i.x} y={i.y} color={INV_COLORS[i.type]} t={nowRef.current} />
            ))}
          </g>

          {/* Lasers */}
          <g filter="url(#glow)">
            {g.lasers.map(l => (
              <rect key={l.id} x={l.x} y={l.y} width={LASER_W} height={LASER_H} rx={2}
                fill="url(#laserGrad)" />
            ))}
          </g>

          {/* Particles */}
          {g.particles.map(p => (
            <circle key={p.id} cx={p.x} cy={p.y} r={p.size} fill={p.color}
              opacity={Math.max(0, p.life / p.maxLife)} />
          ))}

          {/* Player ship */}
          {status !== 'lost' && (
            <g transform={`translate(${g.player.x}, ${PLAYER_TOP})`} filter="url(#glow)">
              {/* engine flame */}
              <polygon
                points={`${PLAYER_W / 2 - 6},${PLAYER_H} ${PLAYER_W / 2},${PLAYER_H + 8 + flame * 10} ${PLAYER_W / 2 + 6},${PLAYER_H}`}
                fill="#ffd27a" opacity={flame} />
              <polygon
                points={`${PLAYER_W / 2 - 3},${PLAYER_H} ${PLAYER_W / 2},${PLAYER_H + 4 + flame * 6} ${PLAYER_W / 2 + 3},${PLAYER_H}`}
                fill="#fff3c4" opacity={flame} />
              {/* hull */}
              <polygon
                points={`27,0 54,24 40,20 33,30 27,25 21,30 14,20 0,24`}
                fill="url(#shipGrad)" stroke="#d6fbff" strokeWidth={1} />
              {/* cockpit */}
              <ellipse cx={27} cy={13} rx={4} ry={6.5} fill="#eafdff" opacity={0.95} />
            </g>
          )}
        </svg>

        {/* Controls hint */}
        <div style={S.hint}>
          <span><b style={{ color: PLAYER_CYAN }}>← →</b> / <b style={{ color: PLAYER_CYAN }}>A D</b> MOVE</span>
          <span style={{ opacity: 0.4 }}>·</span>
          <span><b style={{ color: PLAYER_CYAN }}>SPACE</b> FIRE</span>
        </div>

        {/* State screens */}
        {status !== 'playing' && (
          <div style={S.overlay}>
            <div style={S.card} className="si-card">
              {status === 'start' && (
                <>
                  <h1 style={{ ...S.bigTitle, color: PLAYER_CYAN, textShadow: `0 0 24px ${PLAYER_CYAN}` }} className="si-pulse">
                    SPACE<br />INVADERS
                  </h1>
                  <p style={S.sub}>Neo-Arcade Edition · clear the swarm before it reaches the line.</p>
                </>
              )}
              {status === 'won' && (
                <>
                  <h1 style={{ ...S.bigTitle, color: '#5dffb0', textShadow: '0 0 24px #5dffb0' }}>SECTOR CLEARED</h1>
                  <p style={S.sub}>All invaders eliminated.</p>
                  <div style={S.breakdown}>
                    <div style={S.bRow}><span>CLEAR TIME</span><b>{fmtTime(elapsedRef.current)}</b></div>
                    <div style={S.bRow}><span>KILLS</span><b>{String(score).padStart(5, '0')}</b></div>
                    <div style={S.bRow}>
                      <span style={{ color: '#5dffb0' }}>TIME BONUS</span>
                      <b style={{ color: '#5dffb0' }}>+{String(timeBonus).padStart(5, '0')}</b>
                    </div>
                    <div style={{ ...S.bRow, ...S.bTotal }}>
                      <span>FINAL SCORE</span>
                      <b style={{ color: PLAYER_CYAN, textShadow: `0 0 12px ${PLAYER_CYAN}` }}>
                        {String(score + timeBonus).padStart(5, '0')}
                      </b>
                    </div>
                  </div>
                </>
              )}
              {status === 'lost' && (
                <>
                  <h1 style={{ ...S.bigTitle, color: '#ff4d7d', textShadow: '0 0 24px #ff4d7d' }}>GAME OVER</h1>
                  <p style={S.sub}>The swarm breached the line.</p>
                  <div style={S.breakdown}>
                    <div style={S.bRow}><span>TIME SURVIVED</span><b>{fmtTime(elapsedRef.current)}</b></div>
                    <div style={{ ...S.bRow, ...S.bTotal }}>
                      <span>SCORE</span>
                      <b style={{ color: PLAYER_CYAN, textShadow: `0 0 12px ${PLAYER_CYAN}` }}>
                        {String(score).padStart(5, '0')}
                      </b>
                    </div>
                  </div>
                </>
              )}
              <button style={S.btn} className="si-btn" onClick={start}>
                {status === 'start' ? 'LAUNCH' : 'PLAY AGAIN'}
              </button>
              <p style={S.kbd}>press <b>SPACE</b> to {status === 'start' ? 'start' : 'retry'}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Invader SVG (stylized, no per-element blur for perf; layered glow) ─────────
function Invader({ x, y, color, t }: { x: number; y: number; color: string; t: number }) {
  const bob = Math.sin(t / 220 + x) * 1.2;
  return (
    <g transform={`translate(${x}, ${y + bob})`}>
      {/* soft glow halo */}
      <ellipse cx={INV_W / 2} cy={INV_H / 2} rx={INV_W * 0.62} ry={INV_H * 0.62} fill={color} opacity={0.18} />
      {/* body */}
      <rect x={7} y={6} width={32} height={16} rx={8} fill={color} stroke="#ffffff" strokeOpacity={0.35} strokeWidth={1} />
      {/* head dome */}
      <rect x={14} y={1} width={18} height={12} rx={6} fill={color} />
      {/* eyes */}
      <circle cx={18} cy={13} r={3.4} fill="#0a0420" />
      <circle cx={28} cy={13} r={3.4} fill="#0a0420" />
      <circle cx={18.7} cy={12.3} r={1.5} fill={PLAYER_CYAN} />
      <circle cx={28.7} cy={12.3} r={1.5} fill={PLAYER_CYAN} />
      {/* legs */}
      <rect x={9}  y={22} width={4} height={6} rx={1.5} fill={color} />
      <rect x={21} y={23} width={4} height={6} rx={1.5} fill={color} />
      <rect x={33} y={22} width={4} height={6} rx={1.5} fill={color} />
    </g>
  );
}

// ─── Inline styles ──────────────────────────────────────────────────────────────
const MONO = "'SF Mono','Fira Code','Cascadia Code',ui-monospace,monospace";
const S: Record<string, React.CSSProperties> = {
  page: {
    width: '100%', minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'radial-gradient(circle at 50% 20%, #0a0e24 0%, #03040b 70%)',
    fontFamily: MONO, padding: 16, boxSizing: 'border-box',
  },
  frame: {
    position: 'relative', width: 'min(94vw, 860px)', aspectRatio: `${FIELD_W} / ${FIELD_H}`,
    borderRadius: 16, overflow: 'hidden',
    border: '1px solid rgba(80,140,255,0.22)',
    boxShadow: '0 0 0 1px rgba(0,0,0,0.6), 0 24px 80px rgba(0,40,120,0.35), inset 0 0 80px rgba(0,30,90,0.3)',
    background: '#03040b',
  },
  svg: { position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' },
  hud: {
    position: 'absolute', top: 0, left: 0, right: 0, zIndex: 3,
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '12px 18px', pointerEvents: 'none',
    background: 'linear-gradient(180deg, rgba(3,5,16,0.85), rgba(3,5,16,0))',
  },
  hudBlock: { display: 'flex', flexDirection: 'column', gap: 2 },
  hudLabel: { fontSize: 9, letterSpacing: 2.5, color: '#4a6396' },
  hudValue: { fontSize: 22, fontWeight: 700, fontVariantNumeric: 'tabular-nums', lineHeight: 1 },
  hudCenter: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 },
  hudTitle: { fontSize: 12, letterSpacing: 5, color: '#6f86c8', textShadow: '0 0 12px rgba(90,120,220,0.5)' },
  hudTimer: { fontSize: 15, fontWeight: 700, letterSpacing: 2, fontVariantNumeric: 'tabular-nums', color: '#cfe0ff', textShadow: '0 0 10px rgba(120,170,255,0.45)' },
  hint: {
    position: 'absolute', bottom: 10, left: 0, right: 0, zIndex: 3,
    display: 'flex', gap: 14, justifyContent: 'center', alignItems: 'center',
    fontSize: 10, letterSpacing: 1.5, color: '#54688f', pointerEvents: 'none',
  },
  overlay: {
    position: 'absolute', inset: 0, zIndex: 5, display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'radial-gradient(circle at 50% 50%, rgba(4,6,18,0.72), rgba(2,3,9,0.92))',
    backdropFilter: 'blur(4px)',
  },
  card: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14,
    padding: '40px 46px', borderRadius: 18, textAlign: 'center',
    background: 'rgba(8,12,30,0.72)', border: '1px solid rgba(90,150,255,0.25)',
    boxShadow: '0 0 60px rgba(0,60,160,0.25), inset 0 0 40px rgba(0,40,120,0.18)',
  },
  bigTitle: { margin: 0, fontSize: 46, fontWeight: 800, letterSpacing: 4, lineHeight: 1.05 },
  sub: { margin: 0, fontSize: 12, letterSpacing: 1, color: '#8aa0cc', maxWidth: 320, lineHeight: 1.6 },
  breakdown: { width: 260, display: 'flex', flexDirection: 'column', gap: 8, margin: '6px 0 2px' },
  bRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 12, letterSpacing: 1.5, color: '#9fb4dd', fontVariantNumeric: 'tabular-nums' },
  bTotal: { marginTop: 4, paddingTop: 10, borderTop: '1px solid rgba(120,160,255,0.2)', fontSize: 16, fontWeight: 700, color: '#cfe0ff' },
  btn: {
    marginTop: 8, padding: '13px 40px', borderRadius: 10, cursor: 'pointer',
    fontFamily: MONO, fontSize: 14, fontWeight: 700, letterSpacing: 3,
    color: PLAYER_CYAN, background: 'rgba(34,231,255,0.08)',
    border: `1.5px solid ${PLAYER_CYAN}`, textTransform: 'uppercase',
    boxShadow: `0 0 18px rgba(34,231,255,0.35), inset 0 0 18px rgba(34,231,255,0.12)`,
    transition: 'all 0.2s ease',
  },
  kbd: { margin: 0, fontSize: 10, letterSpacing: 1, color: '#4f6390' },
};

const CSS = `
  @keyframes siPulse { 0%,100% { filter: brightness(1); } 50% { filter: brightness(1.35); } }
  .si-pulse { animation: siPulse 2.4s ease-in-out infinite; }
  @keyframes siCardIn { from { opacity: 0; transform: translateY(12px) scale(0.98); } to { opacity: 1; transform: none; } }
  .si-card { animation: siCardIn 0.35s ease-out; }
  .si-btn:hover {
    background: rgba(34,231,255,0.18) !important;
    box-shadow: 0 0 28px rgba(34,231,255,0.6), inset 0 0 24px rgba(34,231,255,0.22) !important;
    transform: translateY(-1px);
  }
  .si-btn:active { transform: translateY(0); }
`;
