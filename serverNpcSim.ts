import type {
  NpcCrowdControlPacket,
  NpcEliminatedEvent,
  NpcHealRequest,
  NpcHitRequest,
  NpcTestActionRequest,
  NpcVfxEvent,
  ServerNpcCategory,
  ServerNpcHeroId,
  ServerNpcState,
} from './src/game/multiplayerTypes.ts';
import {
  computeRampHeightAt,
  TEST_MAP_HALF_INNER,
  TEST_MAP_OBSTACLE_COLLIDERS,
  TEST_MAP_RAMPS,
  TEST_MAP_ROBOT_SPAWNS,
  type MapId,
} from './src/game/maps.ts';
import {
  ARENA_PILLAR_COLLIDERS,
  BASEPLATE_HALF_INNER,
  type AabbCollider,
} from './src/game/physics.ts';

export interface SimPlayerTarget {
  playerId: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  alive: boolean;
  inSelector: boolean;
  invisible: boolean;
  spawnProtected: boolean;
}

export interface NpcPlayerDamageCallbackArg {
  targetPlayerId: string;
  attackerNpcId: string;
  damage: number;
  kind: 'weapon' | 'punch' | 'pistol' | 'ai-ability';
  isBeam: boolean;
  hitDirX: number;
  hitDirY: number;
  hitDirZ: number;
  knockX: number;
  knockY: number;
  knockZ: number;
  ragdollSec: number;
  paralyzeSec: number;
}

interface ServerNpcRuntime {
  id: string;
  name: string;
  category: ServerNpcCategory;
  heroId?: ServerNpcHeroId;
  coinReward: number;
  healOnKill: number;
  spawnX: number;
  spawnY: number;
  spawnZ: number;
  spawnYaw: number;
  zoneX: number;
  zoneZ: number;
  zoneRadius: number;
  patrolX: number;
  patrolZ: number;
  patrolPause: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  deadElapsed: number;
  respawnTimer: number;
  autoRespawn: boolean;
  isDynamic: boolean;
  moveSpeed: number;
  attackDamage: number;
  ragdollTimer: number;
  pushSlideTimer: number;
  burningTimer: number;
  burnDps: number;
  burnTickAccum: number;
  headacheTimer: number;
  painRestricted: boolean;
  painTimer: number;
  paralyzed: boolean;
  paralyzeTimer: number;
  clonesRestricted: boolean;
  clonesTimer: number;
  agathaDrainVictim: boolean;
  agathaDrainTimer: number;
  forcefieldTrapped: boolean;
  forcefieldAbilitiesLocked: boolean;
  forcefieldExternalImmune: boolean;
  forcefieldMode: 'idle' | 'choosing' | 'protection' | 'suffocation';
  forcefieldShieldHp: number;
  forcefieldShieldMaxHp: number;
  forcefieldTimer: number;
  externalControl: boolean;
  externalTimer: number;
  externalHeadache: boolean;
  externalLimp: boolean;
  externalVampireVictim: boolean;
  externalPitchX: number;
  externalMoving: boolean;
  externalSprinting: boolean;
  externalGrounded: boolean;
  externalVerticalVel: number;
  lastAttackerPlayerId: string | null;
  aggroTargetId: string | null;
  loseInterestTimer: number;
  strafeDir: number;
  strafeTimer: number;
  attackCd: number;
  secondaryCd: number;
  specialCd: number;
  defenseCd: number;
  flying: boolean;
  flightTimer: number;
  sprinting: boolean;
  agathaAutoShieldTimer: number;
  agathaAutoShieldHp: number;
  agathaShieldActive: boolean;
  agathaDarkholdActive: boolean;
  magnetoShieldActive: boolean;
  actionKind: ServerNpcState['actionKind'];
  actionElapsed: number;
  actionDuration: number;
  actionTickAccum: number;
  stoneDetonated: boolean;
  targetPlayerId: string | null;
}

export interface ServerNpcRoomRuntime {
  mapId: MapId;
  npcs: Map<string, ServerNpcRuntime>;
  orderedIds: string[];
  testBotEnabled: boolean;
  testAiEnabled: boolean;
  nextDynamicRobotSeq: number;
}

const WORLD_MIN_DIST_RESPAWN = 2.0;

function getMapBounds(mapId: MapId): {
  colliders: ReadonlyArray<AabbCollider>;
  halfBound: number;
} {
  if (mapId === 'test') {
    return {
      colliders: TEST_MAP_OBSTACLE_COLLIDERS,
      halfBound: TEST_MAP_HALF_INNER - 0.8,
    };
  }
  return {
    colliders: ARENA_PILLAR_COLLIDERS,
    halfBound: BASEPLATE_HALF_INNER - 1.5,
  };
}

function getGroundY(mapId: MapId, x: number, z: number, refY = Infinity): number {
  const { colliders } = getMapBounds(mapId);
  let highest = 0;
  for (let i = 0; i < colliders.length; i++) {
    const box = colliders[i];
    if (
      x >= box.minX - 0.18 &&
      x <= box.maxX + 0.18 &&
      z >= box.minZ - 0.18 &&
      z <= box.maxZ + 0.18 &&
      box.maxY <= refY + 0.45 &&
      box.maxY > highest
    ) {
      highest = box.maxY;
    }
  }
  if (mapId === 'test') {
    for (let i = 0; i < TEST_MAP_RAMPS.length; i++) {
      const ramp = TEST_MAP_RAMPS[i];
      if (
        x >= ramp.minX - 0.05 &&
        x <= ramp.maxX + 0.05 &&
        z >= ramp.minZ - 0.05 &&
        z <= ramp.maxZ + 0.05
      ) {
        const ry = computeRampHeightAt(x, z, ramp);
        if (ry <= refY + 0.45 && ry > highest) {
          highest = ry;
        }
      }
    }
  }
  return highest;
}

function hasMapLineOfSight(
  mapId: MapId,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): boolean {
  const { colliders } = getMapBounds(mapId);
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;

  for (let i = 0; i < colliders.length; i++) {
    const box = colliders[i];
    let tMin = 0;
    let tMax = 1;

    if (Math.abs(dx) < 1e-6) {
      if (ax < box.minX || ax > box.maxX) continue;
    } else {
      const invD = 1 / dx;
      let t1 = (box.minX - ax) * invD;
      let t2 = (box.maxX - ax) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) continue;
    }

    if (Math.abs(dy) < 1e-6) {
      if (ay < box.minY || ay > box.maxY) continue;
    } else {
      const invD = 1 / dy;
      let t1 = (box.minY - ay) * invD;
      let t2 = (box.maxY - ay) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) continue;
    }

    if (Math.abs(dz) < 1e-6) {
      if (az < box.minZ || az > box.maxZ) continue;
    } else {
      const invD = 1 / dz;
      let t1 = (box.minZ - az) * invD;
      let t2 = (box.maxZ - az) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) continue;
    }

    if (tMin <= tMax && tMax >= 0 && tMin <= 1) {
      return false;
    }
  }
  return true;
}

function pushOutsideObstacles(mapId: MapId, npc: ServerNpcRuntime, radius = 0.45): void {
  const { colliders, halfBound } = getMapBounds(mapId);
  npc.x = Math.max(-halfBound, Math.min(halfBound, npc.x));
  npc.z = Math.max(-halfBound, Math.min(halfBound, npc.z));
  if (npc.y > 5.2) return;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i];
      if (npc.y >= box.maxY - 0.08) continue;
      const cx = Math.max(box.minX, Math.min(npc.x, box.maxX));
      const cz = Math.max(box.minZ, Math.min(npc.z, box.maxZ));
      const dx = npc.x - cx;
      const dz = npc.z - cz;
      const distSq = dx * dx + dz * dz;
      if (distSq < radius * radius) {
        if (distSq > 1e-5) {
          const dist = Math.sqrt(distSq);
          const push = radius - dist;
          npc.x += (dx / dist) * push;
          npc.z += (dz / dist) * push;
        } else {
          const dMinX = Math.abs(npc.x - box.minX);
          const dMaxX = Math.abs(box.maxX - npc.x);
          const dMinZ = Math.abs(npc.z - box.minZ);
          const dMaxZ = Math.abs(box.maxZ - npc.z);
          const m = Math.min(dMinX, dMaxX, dMinZ, dMaxZ);
          if (m === dMinX) npc.x = box.minX - radius;
          else if (m === dMaxX) npc.x = box.maxX + radius;
          else if (m === dMinZ) npc.z = box.minZ - radius;
          else npc.z = box.maxZ + radius;
        }
      }
    }
  }
  npc.x = Math.max(-halfBound, Math.min(halfBound, npc.x));
  npc.z = Math.max(-halfBound, Math.min(halfBound, npc.z));
}

function createBaseNpc(opts: {
  id: string;
  name: string;
  category: ServerNpcCategory;
  heroId?: ServerNpcHeroId;
  x: number;
  z: number;
  yaw: number;
  zoneX: number;
  zoneZ: number;
  zoneRadius: number;
  maxHp: number;
  moveSpeed: number;
  attackDamage: number;
  coinReward: number;
  healOnKill: number;
  autoRespawn: boolean;
  isDynamic?: boolean;
}): ServerNpcRuntime {
  return {
    id: opts.id,
    name: opts.name,
    category: opts.category,
    heroId: opts.heroId,
    coinReward: opts.coinReward,
    healOnKill: opts.healOnKill,
    spawnX: opts.x,
    spawnY: 0,
    spawnZ: opts.z,
    spawnYaw: opts.yaw,
    zoneX: opts.zoneX,
    zoneZ: opts.zoneZ,
    zoneRadius: opts.zoneRadius,
    patrolX: opts.x,
    patrolZ: opts.z,
    patrolPause: 0.6 + Math.random() * 1.4,
    x: opts.x,
    y: 0,
    z: opts.z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: opts.yaw,
    hp: opts.maxHp,
    maxHp: opts.maxHp,
    alive: true,
    deadElapsed: 0,
    respawnTimer: 0,
    autoRespawn: opts.autoRespawn,
    isDynamic: Boolean(opts.isDynamic),
    moveSpeed: opts.moveSpeed,
    attackDamage: opts.attackDamage,
    ragdollTimer: 0,
    pushSlideTimer: 0,
    burningTimer: 0,
    burnDps: 0,
    burnTickAccum: 0,
    headacheTimer: 0,
    painRestricted: false,
    painTimer: 0,
    paralyzed: false,
    paralyzeTimer: 0,
    clonesRestricted: false,
    clonesTimer: 0,
    agathaDrainVictim: false,
    agathaDrainTimer: 0,
    forcefieldTrapped: false,
    forcefieldAbilitiesLocked: false,
    forcefieldExternalImmune: false,
    forcefieldMode: 'idle',
    forcefieldShieldHp: 0,
    forcefieldShieldMaxHp: 0,
    forcefieldTimer: 0,
    externalControl: false,
    externalTimer: 0,
    externalHeadache: false,
    externalLimp: false,
    externalVampireVictim: false,
    externalPitchX: 0,
    externalMoving: false,
    externalSprinting: false,
    externalGrounded: true,
    externalVerticalVel: 0,
    lastAttackerPlayerId: null,
    aggroTargetId: null,
    loseInterestTimer: 0,
    strafeDir: Math.random() < 0.5 ? -1 : 1,
    strafeTimer: 1.5,
    attackCd: 0.6 + Math.random() * 0.6,
    secondaryCd: 2.2,
    specialCd: 4.5,
    defenseCd: 5.0,
    flying: false,
    flightTimer: 0,
    sprinting: false,
    agathaAutoShieldTimer: 0,
    agathaAutoShieldHp: 0,
    agathaShieldActive: false,
    agathaDarkholdActive: false,
    magnetoShieldActive: false,
    actionKind: 'none',
    actionElapsed: 0,
    actionDuration: 0,
    actionTickAccum: 0,
    stoneDetonated: false,
    targetPlayerId: null,
  };
}

export function createRoomNpcRuntime(mapId: MapId): ServerNpcRoomRuntime {
  const npcs = new Map<string, ServerNpcRuntime>();
  const orderedIds: string[] = [];

  const add = (n: ServerNpcRuntime) => {
    npcs.set(n.id, n);
    orderedIds.push(n.id);
  };

  if (mapId === 'test') {
    for (let i = 0; i < TEST_MAP_ROBOT_SPAWNS.length; i++) {
      const sp = TEST_MAP_ROBOT_SPAWNS[i];
      add(
        createBaseNpc({
          id: sp.id,
          name: `Ultron Bot ${i + 1}`,
          category: 'robot',
          x: sp.x,
          z: sp.z,
          yaw: sp.facingYaw,
          zoneX: 0,
          zoneZ: 0,
          zoneRadius: 34,
          maxHp: 200,
          moveSpeed: 4.6,
          attackDamage: 12,
          coinReward: 25,
          healOnKill: 15,
          autoRespawn: true,
        }),
      );
    }
  } else {
    // 4 Bandits (Northwest Courtyard)
    add(
      createBaseNpc({
        id: 'bandit-1',
        name: 'Bandit',
        category: 'bandit',
        x: -20.8,
        z: -11.2,
        yaw: -0.45,
        zoneX: -18,
        zoneZ: -14,
        zoneRadius: 10.5,
        maxHp: 170,
        moveSpeed: 4.1,
        attackDamage: 12,
        coinReward: 34,
        healOnKill: 15,
        autoRespawn: true,
      }),
    );
    add(
      createBaseNpc({
        id: 'bandit-2',
        name: 'Bandit',
        category: 'bandit',
        x: -14.8,
        z: -16.8,
        yaw: 0.3,
        zoneX: -18,
        zoneZ: -14,
        zoneRadius: 10.5,
        maxHp: 170,
        moveSpeed: 4.1,
        attackDamage: 12,
        coinReward: 34,
        healOnKill: 15,
        autoRespawn: true,
      }),
    );
    add(
      createBaseNpc({
        id: 'bandit-3',
        name: 'Bandit',
        category: 'bandit',
        x: -21.5,
        z: -17.6,
        yaw: -0.8,
        zoneX: -18,
        zoneZ: -14,
        zoneRadius: 10.5,
        maxHp: 185,
        moveSpeed: 3.95,
        attackDamage: 14,
        coinReward: 38,
        healOnKill: 15,
        autoRespawn: true,
      }),
    );
    add(
      createBaseNpc({
        id: 'bandit-4',
        name: 'Bandit',
        category: 'bandit',
        x: -14.4,
        z: -10.8,
        yaw: 0.55,
        zoneX: -18,
        zoneZ: -14,
        zoneRadius: 10.5,
        maxHp: 185,
        moveSpeed: 3.95,
        attackDamage: 14,
        coinReward: 38,
        healOnKill: 15,
        autoRespawn: true,
      }),
    );

    // 4 Prisoners (Northeast Yard)
    add(
      createBaseNpc({
        id: 'prisoner-1',
        name: 'Prisoner',
        category: 'prisoner',
        x: 15.2,
        z: -11.4,
        yaw: 0.45,
        zoneX: 18,
        zoneZ: -14,
        zoneRadius: 10.5,
        maxHp: 155,
        moveSpeed: 4.25,
        attackDamage: 11,
        coinReward: 30,
        healOnKill: 15,
        autoRespawn: true,
      }),
    );
    add(
      createBaseNpc({
        id: 'prisoner-2',
        name: 'Prisoner',
        category: 'prisoner',
        x: 20.8,
        z: -16.6,
        yaw: -0.35,
        zoneX: 18,
        zoneZ: -14,
        zoneRadius: 10.5,
        maxHp: 155,
        moveSpeed: 4.25,
        attackDamage: 11,
        coinReward: 30,
        healOnKill: 15,
        autoRespawn: true,
      }),
    );
    add(
      createBaseNpc({
        id: 'prisoner-3',
        name: 'Prisoner',
        category: 'prisoner',
        x: 14.6,
        z: -17.4,
        yaw: 0.75,
        zoneX: 18,
        zoneZ: -14,
        zoneRadius: 10.5,
        maxHp: 155,
        moveSpeed: 4.25,
        attackDamage: 11,
        coinReward: 30,
        healOnKill: 15,
        autoRespawn: true,
      }),
    );
    add(
      createBaseNpc({
        id: 'prisoner-4',
        name: 'Prisoner',
        category: 'prisoner',
        x: 21.4,
        z: -11.0,
        yaw: -0.5,
        zoneX: 18,
        zoneZ: -14,
        zoneRadius: 10.5,
        maxHp: 155,
        moveSpeed: 4.25,
        attackDamage: 11,
        coinReward: 30,
        healOnKill: 15,
        autoRespawn: true,
      }),
    );

    // 2 Civilians (South Plaza)
    add(
      createBaseNpc({
        id: 'basic-1',
        name: 'Civilian',
        category: 'basic',
        x: -3.2,
        z: 15.0,
        yaw: 0.25,
        zoneX: 0,
        zoneZ: 15,
        zoneRadius: 6.0,
        maxHp: 120,
        moveSpeed: 0,
        attackDamage: 0,
        coinReward: 10,
        healOnKill: 15,
        autoRespawn: true,
      }),
    );
    add(
      createBaseNpc({
        id: 'basic-2',
        name: 'Civilian',
        category: 'basic',
        x: 3.2,
        z: 15.0,
        yaw: -0.25,
        zoneX: 0,
        zoneZ: 15,
        zoneRadius: 6.0,
        maxHp: 120,
        moveSpeed: 0,
        attackDamage: 0,
        coinReward: 10,
        healOnKill: 15,
        autoRespawn: true,
      }),
    );

    // 3 Playable AI Heroes
    add(
      createBaseNpc({
        id: 'ai-wanda-1',
        name: 'Wanda Zombie',
        category: 'ai-hero',
        heroId: 'wanda-zombie',
        x: -36,
        z: 22,
        yaw: 0.4,
        zoneX: -36,
        zoneZ: 22,
        zoneRadius: 38,
        maxHp: 240,
        moveSpeed: 5.5,
        attackDamage: 14,
        coinReward: 75,
        healOnKill: 25,
        autoRespawn: true,
      }),
    );
    add(
      createBaseNpc({
        id: 'ai-agatha-1',
        name: 'Agatha Harkness',
        category: 'ai-hero',
        heroId: 'agatha-harkness',
        x: 38,
        z: 18,
        yaw: -0.5,
        zoneX: 38,
        zoneZ: 18,
        zoneRadius: 38,
        maxHp: 250,
        moveSpeed: 5.3,
        attackDamage: 15,
        coinReward: 75,
        healOnKill: 25,
        autoRespawn: true,
      }),
    );
    add(
      createBaseNpc({
        id: 'ai-magneto-1',
        name: 'Magneto',
        category: 'ai-hero',
        heroId: 'magneto',
        x: 0,
        z: 42,
        yaw: 0,
        zoneX: 0,
        zoneZ: 42,
        zoneRadius: 38,
        maxHp: 260,
        moveSpeed: 5.2,
        attackDamage: 16,
        coinReward: 80,
        healOnKill: 25,
        autoRespawn: true,
      }),
    );
  }

  return {
    mapId,
    npcs,
    orderedIds,
    testBotEnabled: false,
    testAiEnabled: false,
    nextDynamicRobotSeq: 1,
  };
}

function respawnNpc(npc: ServerNpcRuntime): void {
  npc.alive = true;
  npc.hp = npc.maxHp;
  npc.deadElapsed = 0;
  npc.respawnTimer = 0;
  npc.ragdollTimer = 0;
  npc.pushSlideTimer = 0;
  npc.burningTimer = 0;
  npc.burnDps = 0;
  npc.burnTickAccum = 0;
  npc.headacheTimer = 0;
  npc.painRestricted = false;
  npc.painTimer = 0;
  npc.paralyzed = false;
  npc.paralyzeTimer = 0;
  npc.clonesRestricted = false;
  npc.clonesTimer = 0;
  npc.agathaDrainVictim = false;
  npc.agathaDrainTimer = 0;
  npc.forcefieldTrapped = false;
  npc.forcefieldAbilitiesLocked = false;
  npc.forcefieldExternalImmune = false;
  npc.forcefieldMode = 'idle';
  npc.forcefieldShieldHp = 0;
  npc.forcefieldShieldMaxHp = 0;
  npc.forcefieldTimer = 0;
  npc.externalControl = false;
  npc.externalTimer = 0;
  npc.externalHeadache = false;
  npc.externalLimp = false;
  npc.externalVampireVictim = false;
  npc.externalPitchX = 0;
  npc.lastAttackerPlayerId = null;
  npc.aggroTargetId = null;
  npc.loseInterestTimer = 0;
  npc.flying = false;
  npc.sprinting = false;
  npc.agathaAutoShieldTimer = 0;
  npc.agathaAutoShieldHp = 0;
  npc.agathaShieldActive = false;
  npc.agathaDarkholdActive = false;
  npc.magnetoShieldActive = false;
  npc.actionKind = 'none';
  npc.actionElapsed = 0;
  npc.targetPlayerId = null;
  npc.x = npc.spawnX;
  npc.y = npc.spawnY;
  npc.z = npc.spawnZ;
  npc.vx = 0;
  npc.vy = 0;
  npc.vz = 0;
  npc.yaw = npc.spawnYaw;
  npc.patrolX = npc.spawnX;
  npc.patrolZ = npc.spawnZ;
  npc.patrolPause = 0.6;
}

function pickPatrolPoint(mapId: MapId, npc: ServerNpcRuntime): void {
  const { halfBound } = getMapBounds(mapId);
  const a = Math.random() * Math.PI * 2;
  const r = Math.min(npc.zoneRadius * 0.72, 2.5 + Math.random() * 6.5);
  npc.patrolX = Math.max(-halfBound, Math.min(halfBound, npc.zoneX + Math.cos(a) * r));
  npc.patrolZ = Math.max(-halfBound, Math.min(halfBound, npc.zoneZ + Math.sin(a) * r));
  npc.patrolPause = 1.1 + Math.random() * 1.9;
}

function stepAngle(current: number, target: number, rate: number, dt: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * (1 - Math.exp(-rate * dt));
}

function resetNpcCcOnDeath(npc: ServerNpcRuntime): void {
  npc.burningTimer = 0;
  npc.burnDps = 0;
  npc.painRestricted = false;
  npc.paralyzed = false;
  npc.clonesRestricted = false;
  npc.agathaDrainVictim = false;
  npc.forcefieldTrapped = false;
  npc.forcefieldAbilitiesLocked = false;
  npc.forcefieldExternalImmune = false;
  npc.forcefieldMode = 'idle';
  npc.forcefieldShieldHp = 0;
  npc.externalControl = false;
  npc.externalHeadache = false;
  npc.externalLimp = false;
  npc.externalVampireVictim = false;
  npc.externalPitchX = 0;
  npc.headacheTimer = 0;
  npc.flying = false;
  npc.sprinting = false;
  npc.actionKind = 'none';
  npc.targetPlayerId = null;
  npc.aggroTargetId = null;
}

export function applyServerNpcHit(
  runtime: ServerNpcRoomRuntime,
  attackerPlayerId: string,
  req: NpcHitRequest,
  emitEliminated: (evt: NpcEliminatedEvent) => void,
): boolean {
  const npc = runtime.npcs.get(req.npcId);
  if (!npc || !npc.alive || npc.hp <= 0) return false;

  const rawDamage = Math.max(0, Math.min(180, Number.isFinite(req.damage) ? req.damage : 0));
  const pushOnly = Boolean(req.pushOnly);
  const bypassShield = Boolean(req.bypassShield);
  const ragdollSec = Math.max(0, Math.min(5, Number.isFinite(req.ragdollSec) ? req.ragdollSec! : 0));
  const headacheSec = Math.max(0, Math.min(5, Number.isFinite(req.headacheSec) ? req.headacheSec! : 0));
  const paralyzeSec = Math.max(0, Math.min(5, Number.isFinite(req.paralyzeSec) ? req.paralyzeSec! : 0));
  const burnSec = Math.max(0, Math.min(8, Number.isFinite(req.burnSec) ? req.burnSec! : 0));
  const burnDps = Math.max(0, Math.min(20, Number.isFinite(req.burnDps) ? req.burnDps! : 2));

  // Immunity checks
  if (!pushOnly && npc.forcefieldExternalImmune && !bypassShield) {
    return false;
  }

  npc.lastAttackerPlayerId = attackerPlayerId;
  if (npc.category !== 'basic') {
    npc.aggroTargetId = attackerPlayerId;
    npc.loseInterestTimer = 9.0;
  }

  let applied = false;
  let fatalHit = false;
  if (rawDamage > 0) {
    let rem = rawDamage;
    if (!bypassShield && npc.forcefieldShieldHp > 0) {
      const abs = Math.min(npc.forcefieldShieldHp, rem);
      npc.forcefieldShieldHp -= abs;
      rem -= abs;
      if (npc.forcefieldShieldHp <= 0) {
        npc.forcefieldShieldHp = 0;
        npc.forcefieldMode = 'idle';
        npc.forcefieldTrapped = false;
        npc.forcefieldAbilitiesLocked = false;
        npc.forcefieldExternalImmune = false;
      }
    }
    if (!bypassShield && npc.agathaAutoShieldHp > 0 && rem > 0) {
      const abs = Math.min(npc.agathaAutoShieldHp, rem);
      npc.agathaAutoShieldHp -= abs;
      rem -= abs;
      if (npc.agathaAutoShieldHp <= 0) {
        npc.agathaAutoShieldHp = 0;
        npc.agathaAutoShieldTimer = 0;
      }
    }
    if (!bypassShield && npc.magnetoShieldActive && rem > 0) {
      rem = 0;
    }
    if (rem > 0) {
      npc.hp = Math.max(0, npc.hp - rem);
      if (npc.heroId === 'agatha-harkness' && npc.agathaAutoShieldTimer <= 0 && npc.defenseCd <= 0 && npc.hp > 0) {
        npc.agathaAutoShieldTimer = 6.0;
        npc.agathaAutoShieldHp = 100;
        npc.defenseCd = 14.0;
      }
      if (npc.hp <= 0) {
        fatalHit = true;
        npc.alive = false;
        npc.deadElapsed = 0;
        npc.respawnTimer = npc.isDynamic ? 0 : 7.5;
        npc.ragdollTimer = Math.max(ragdollSec, 1.8);
        resetNpcCcOnDeath(npc);
        emitEliminated({
          npcId: npc.id,
          killerPlayerId: attackerPlayerId,
          coins: npc.coinReward,
          healAmount: npc.healOnKill,
          x: npc.x,
          y: npc.y,
          z: npc.z,
        });
      }
    }
    applied = true;
  }

  const knockBlocked =
    !fatalHit &&
    (npc.forcefieldExternalImmune ||
      npc.painRestricted ||
      npc.paralyzed ||
      npc.clonesRestricted ||
      npc.externalControl);

  if (!knockBlocked && (npc.alive || fatalHit)) {
    const kx = Number.isFinite(req.knockX) ? Math.max(-32, Math.min(32, req.knockX!)) : 0;
    const ky = Number.isFinite(req.knockY) ? Math.max(-24, Math.min(24, req.knockY!)) : 0;
    const kz = Number.isFinite(req.knockZ) ? Math.max(-32, Math.min(32, req.knockZ!)) : 0;
    const kLen = Math.hypot(kx, ky, kz);
    if (kLen > 0.05) {
      const velScale = pushOnly && ragdollSec <= 0.1 ? 0.78 : 0.92;
      npc.vx = Math.max(-34, Math.min(34, npc.vx + kx * velScale));
      npc.vy = Math.max(npc.vy, fatalHit ? Math.max(ky, 2.2) : ky);
      npc.vz = Math.max(-34, Math.min(34, npc.vz + kz * velScale));
      if (pushOnly && ragdollSec <= 0.1) {
        npc.pushSlideTimer = Math.max(npc.pushSlideTimer, 0.24);
      }
      applied = true;
    }
    if (ragdollSec > 0.1) {
      npc.ragdollTimer = Math.max(npc.ragdollTimer, ragdollSec);
      npc.actionKind = 'none';
      npc.flying = false;
      applied = true;
    }
  }

  if (npc.alive && headacheSec > 0) {
    npc.headacheTimer = Math.max(npc.headacheTimer, headacheSec);
    applied = true;
  }
  if (npc.alive && paralyzeSec > 0) {
    npc.paralyzed = true;
    npc.paralyzeTimer = Math.max(npc.paralyzeTimer, paralyzeSec);
    npc.actionKind = 'none';
    applied = true;
  }
  if (npc.alive && burnSec > 0 && burnDps > 0) {
    npc.burningTimer = Math.max(npc.burningTimer, burnSec);
    npc.burnDps = Math.max(npc.burnDps, burnDps);
    applied = true;
  }

  return applied;
}

export function applyServerNpcCc(
  runtime: ServerNpcRoomRuntime,
  cc: NpcCrowdControlPacket,
): void {
  const npc = runtime.npcs.get(cc.npcId);
  if (!npc || !npc.alive) return;

  if (cc.kind === 'clear') {
    npc.painRestricted = false;
    npc.painTimer = 0;
    npc.paralyzed = false;
    npc.paralyzeTimer = 0;
    npc.clonesRestricted = false;
    npc.clonesTimer = 0;
    npc.agathaDrainVictim = false;
    npc.agathaDrainTimer = 0;
    npc.externalControl = false;
    npc.externalTimer = 0;
    npc.externalHeadache = false;
    npc.externalLimp = false;
    npc.externalVampireVictim = false;
    npc.externalPitchX = 0;
    npc.forcefieldTrapped = false;
    npc.forcefieldAbilitiesLocked = false;
    npc.forcefieldExternalImmune = false;
    npc.forcefieldMode = 'idle';
    npc.forcefieldShieldHp = 0;
    return;
  }

  const dur = Math.max(0.4, Math.min(12, cc.durationSec ?? 5));
  switch (cc.kind) {
    case 'pain':
      npc.painRestricted = Boolean(cc.active);
      npc.painTimer = cc.active ? dur : 0;
      if (cc.active) npc.actionKind = 'none';
      break;
    case 'paralyze':
      npc.paralyzed = Boolean(cc.active);
      npc.paralyzeTimer = cc.active ? dur : 0;
      if (cc.active) npc.actionKind = 'none';
      break;
    case 'clones':
      npc.clonesRestricted = Boolean(cc.active);
      npc.clonesTimer = cc.active ? dur : 0;
      if (cc.active) npc.actionKind = 'none';
      break;
    case 'agatha-drain':
      npc.agathaDrainVictim = Boolean(cc.active);
      npc.agathaDrainTimer = cc.active ? dur : 0;
      if (cc.active) npc.actionKind = 'none';
      break;
    case 'headache':
      npc.headacheTimer = cc.active ? Math.max(npc.headacheTimer, dur) : 0;
      break;
    case 'burn':
      if (cc.active) {
        npc.burningTimer = Math.max(npc.burningTimer, dur);
        npc.burnDps = Math.max(npc.burnDps, cc.dps ?? 2);
      } else {
        npc.burningTimer = 0;
      }
      break;
    case 'external-control':
      npc.externalControl = Boolean(cc.active);
      npc.externalTimer = cc.active ? dur : 0;
      if (cc.active) {
        npc.actionKind = 'none';
        npc.ragdollTimer = 0;
      } else {
        npc.externalHeadache = false;
        npc.externalLimp = false;
        npc.externalVampireVictim = false;
        npc.externalPitchX = 0;
        npc.externalMoving = false;
      }
      break;
    case 'external-pose':
      npc.externalControl = true;
      npc.externalTimer = 3.5;
      npc.ragdollTimer = 0;
      npc.actionKind = 'none';
      if (typeof cc.x === 'number' && Number.isFinite(cc.x)) npc.x = cc.x;
      if (typeof cc.y === 'number' && Number.isFinite(cc.y)) npc.y = Math.max(0, Math.min(80, cc.y));
      if (typeof cc.z === 'number' && Number.isFinite(cc.z)) npc.z = cc.z;
      if (typeof cc.yaw === 'number' && Number.isFinite(cc.yaw)) npc.yaw = cc.yaw;
      npc.externalHeadache = Boolean(cc.headache ?? cc.pose === 'kneel');
      npc.externalLimp = Boolean(cc.limp ?? cc.pose === 'hang');
      npc.externalVampireVictim = Boolean(cc.vampireVictim ?? cc.pose === 'grabbed');
      npc.externalPitchX =
        typeof cc.pitchX === 'number' && Number.isFinite(cc.pitchX)
          ? cc.pitchX
          : npc.externalLimp
            ? -0.32
            : 0;
      npc.externalMoving = Boolean(cc.moving);
      npc.externalSprinting = Boolean(cc.sprinting);
      npc.externalGrounded = cc.grounded ?? true;
      npc.externalVerticalVel = Number.isFinite(cc.verticalVelocity) ? cc.verticalVelocity! : 0;
      pushOutsideObstacles(runtime.mapId, npc);
      break;
    case 'forcefield':
      if (!cc.active) {
        npc.forcefieldTrapped = false;
        npc.forcefieldAbilitiesLocked = false;
        npc.forcefieldExternalImmune = false;
        npc.forcefieldMode = 'idle';
        npc.forcefieldShieldHp = 0;
        npc.forcefieldTimer = 0;
      } else {
        npc.forcefieldTrapped = Boolean(cc.forcefieldTrapped);
        npc.forcefieldAbilitiesLocked = Boolean(cc.forcefieldAbilitiesLocked);
        npc.forcefieldExternalImmune = Boolean(cc.forcefieldExternalImmune);
        npc.forcefieldShieldHp = cc.forcefieldShieldHp ?? npc.forcefieldShieldHp;
        npc.forcefieldShieldMaxHp = cc.forcefieldShieldMaxHp ?? npc.forcefieldShieldMaxHp;
        npc.forcefieldTimer = dur;
        npc.forcefieldMode =
          npc.forcefieldTrapped && npc.forcefieldExternalImmune
            ? 'suffocation'
            : npc.forcefieldTrapped
              ? 'choosing'
              : npc.forcefieldExternalImmune
                ? 'protection'
                : 'idle';
        if (npc.forcefieldTrapped) npc.actionKind = 'none';
      }
      break;
  }
}

export function applyServerNpcHeal(runtime: ServerNpcRoomRuntime, req: NpcHealRequest): void {
  const npc = runtime.npcs.get(req.npcId);
  if (!npc || !npc.alive || !Number.isFinite(req.amount) || req.amount <= 0) return;
  npc.hp = Math.min(npc.maxHp, npc.hp + Math.min(req.amount, npc.maxHp));
}

export function applyServerNpcTestAction(
  runtime: ServerNpcRoomRuntime,
  req: NpcTestActionRequest,
): void {
  if (runtime.mapId !== 'test') return;
  if (req.action === 'toggle-bot') {
    runtime.testBotEnabled = Boolean(req.enabled);
  } else if (req.action === 'toggle-ai') {
    runtime.testAiEnabled = Boolean(req.enabled);
  } else if (req.action === 'spawn-bot') {
    const dynamicCount = Array.from(runtime.npcs.values()).filter((n) => n.isDynamic).length;
    if (dynamicCount >= 12) return;
    const x = typeof req.x === 'number' && Number.isFinite(req.x) ? Math.max(-34, Math.min(34, req.x)) : 0;
    const z = typeof req.z === 'number' && Number.isFinite(req.z) ? Math.max(-34, Math.min(34, req.z)) : 0;
    const yaw = typeof req.yaw === 'number' && Number.isFinite(req.yaw) ? req.yaw : Math.PI;
    const id = `robot-dyn-${runtime.nextDynamicRobotSeq++}`;
    const bot = createBaseNpc({
      id,
      name: `Ultron Bot`,
      category: 'robot',
      x,
      z,
      yaw,
      zoneX: 0,
      zoneZ: 0,
      zoneRadius: 34,
      maxHp: 200,
      moveSpeed: 4.6,
      attackDamage: 12,
      coinReward: 25,
      healOnKill: 15,
      autoRespawn: false,
      isDynamic: true,
    });
    bot.y = getGroundY('test', x, z, 1.5);
    pushOutsideObstacles('test', bot);
    runtime.npcs.set(id, bot);
    runtime.orderedIds.push(id);
  }
}

export function stepRoomNpcs(
  runtime: ServerNpcRoomRuntime,
  dt: number,
  players: ReadonlyArray<SimPlayerTarget>,
  removed: boolean,
  onVfx: (vfx: NpcVfxEvent) => void,
  onDamagePlayer: (arg: NpcPlayerDamageCallbackArg) => void,
  onEliminated: (evt: NpcEliminatedEvent) => void,
): void {
  if (removed) return;

  const targetablePlayers = players.filter(
    (p) => p.alive && !p.inSelector && !p.invisible && !p.spawnProtected,
  );
  const playerById = new Map<string, SimPlayerTarget>();
  for (const p of targetablePlayers) {
    playerById.set(p.playerId, p);
  }

  for (let idx = 0; idx < runtime.orderedIds.length; idx++) {
    const id = runtime.orderedIds[idx];
    const npc = runtime.npcs.get(id);
    if (!npc) continue;

    // 1. Dead & Respawn (continue knockback/ragdoll arc briefly after fatal hit)
    if (!npc.alive) {
      npc.deadElapsed += dt;
      if (npc.deadElapsed < 2.2) {
        const drag = Math.exp(-1.1 * dt);
        npc.vx *= drag;
        npc.vz *= drag;
        npc.vy -= 28 * dt;
        npc.x += npc.vx * dt;
        npc.y += npc.vy * dt;
        npc.z += npc.vz * dt;
        const gY = getGroundY(runtime.mapId, npc.x, npc.z, npc.y + 1.0);
        if (npc.y <= gY) {
          npc.y = gY;
          if (Math.abs(npc.vy) > 3.6 && npc.deadElapsed < 0.9) {
            npc.vy = Math.abs(npc.vy) * 0.22;
          } else {
            npc.vy = 0;
            npc.vx *= Math.exp(-9.0 * dt);
            npc.vz *= Math.exp(-9.0 * dt);
          }
        }
        pushOutsideObstacles(runtime.mapId, npc);
      }
      if (npc.autoRespawn) {
        npc.respawnTimer -= dt;
        if (npc.respawnTimer <= 0) {
          respawnNpc(npc);
        }
      } else if (npc.isDynamic && npc.deadElapsed >= 2.2) {
        runtime.npcs.delete(id);
      }
      continue;
    }

    // 2. Timers & Burn DOT
    if (npc.headacheTimer > 0) npc.headacheTimer = Math.max(0, npc.headacheTimer - dt);
    if (npc.painTimer > 0) {
      npc.painTimer = Math.max(0, npc.painTimer - dt);
      if (npc.painTimer <= 0) npc.painRestricted = false;
    }
    if (npc.paralyzeTimer > 0) {
      npc.paralyzeTimer = Math.max(0, npc.paralyzeTimer - dt);
      if (npc.paralyzeTimer <= 0) npc.paralyzed = false;
    }
    if (npc.clonesTimer > 0) {
      npc.clonesTimer = Math.max(0, npc.clonesTimer - dt);
      if (npc.clonesTimer <= 0) npc.clonesRestricted = false;
    }
    if (npc.agathaDrainTimer > 0) {
      npc.agathaDrainTimer = Math.max(0, npc.agathaDrainTimer - dt);
      if (npc.agathaDrainTimer <= 0) npc.agathaDrainVictim = false;
    }
    if (npc.forcefieldTimer > 0) {
      npc.forcefieldTimer = Math.max(0, npc.forcefieldTimer - dt);
      if (npc.forcefieldTimer <= 0) {
        npc.forcefieldTrapped = false;
        npc.forcefieldAbilitiesLocked = false;
        npc.forcefieldExternalImmune = false;
        npc.forcefieldMode = 'idle';
        npc.forcefieldShieldHp = 0;
      }
    }
    if (npc.externalTimer > 0) {
      npc.externalTimer = Math.max(0, npc.externalTimer - dt);
      if (npc.externalTimer <= 0) {
        npc.externalControl = false;
        npc.externalHeadache = false;
        npc.externalLimp = false;
        npc.externalVampireVictim = false;
        npc.externalPitchX = 0;
        npc.externalMoving = false;
      }
    }
    if (npc.ragdollTimer > 0) {
      npc.ragdollTimer = Math.max(0, npc.ragdollTimer - dt);
      const airDrag = Math.exp(-0.65 * dt);
      npc.vx *= airDrag;
      npc.vz *= airDrag;
      npc.vy -= 28 * dt;
      npc.x += npc.vx * dt;
      npc.y += npc.vy * dt;
      npc.z += npc.vz * dt;
      const gY = getGroundY(runtime.mapId, npc.x, npc.z, npc.y + 1.0);
      if (npc.y <= gY) {
        npc.y = gY;
        if (Math.abs(npc.vy) > 3.6 && npc.ragdollTimer > 0.25) {
          npc.vy = Math.abs(npc.vy) * 0.22;
          npc.vx *= 0.84;
          npc.vz *= 0.84;
        } else {
          npc.vy = 0;
          npc.vx *= Math.exp(-8.8 * dt);
          npc.vz *= Math.exp(-8.8 * dt);
        }
      }
      pushOutsideObstacles(runtime.mapId, npc);
      continue;
    }
    if (npc.pushSlideTimer > 0) {
      npc.pushSlideTimer = Math.max(0, npc.pushSlideTimer - dt);
      npc.vx *= Math.exp(-7.8 * dt);
      npc.vz *= Math.exp(-7.8 * dt);
      npc.vy -= 28 * dt;
      npc.x += npc.vx * dt;
      npc.y += npc.vy * dt;
      npc.z += npc.vz * dt;
      const gY = getGroundY(runtime.mapId, npc.x, npc.z, npc.y + 1.0);
      if (npc.y <= gY) {
        npc.y = gY;
        npc.vy = 0;
      }
      pushOutsideObstacles(runtime.mapId, npc);
      continue;
    }

    if (npc.burningTimer > 0) {
      npc.burningTimer = Math.max(0, npc.burningTimer - dt);
      npc.burnTickAccum += dt;
      if (npc.burnTickAccum >= 1.0) {
        npc.burnTickAccum -= 1.0;
        if (!npc.forcefieldExternalImmune) {
          npc.hp = Math.max(0, npc.hp - npc.burnDps);
          if (npc.hp <= 0) {
            npc.alive = false;
            npc.respawnTimer = npc.isDynamic ? 0 : 7.5;
            const killerId = npc.lastAttackerPlayerId;
            resetNpcCcOnDeath(npc);
            if (killerId) {
              onEliminated({
                npcId: npc.id,
                killerPlayerId: killerId,
                coins: npc.coinReward,
                healAmount: npc.healOnKill,
                x: npc.x,
                y: npc.y,
                z: npc.z,
              });
            }
            continue;
          }
        }
      }
    }

    if (npc.attackCd > 0) npc.attackCd = Math.max(0, npc.attackCd - dt);
    if (npc.secondaryCd > 0) npc.secondaryCd = Math.max(0, npc.secondaryCd - dt);
    if (npc.specialCd > 0) npc.specialCd = Math.max(0, npc.specialCd - dt);
    if (npc.defenseCd > 0) npc.defenseCd = Math.max(0, npc.defenseCd - dt);
    if (npc.agathaAutoShieldTimer > 0) {
      npc.agathaAutoShieldTimer = Math.max(0, npc.agathaAutoShieldTimer - dt);
      if (npc.agathaAutoShieldTimer <= 0) npc.agathaAutoShieldHp = 0;
    }

    const immobByCc =
      npc.painRestricted ||
      npc.paralyzed ||
      npc.clonesRestricted ||
      npc.agathaDrainVictim ||
      npc.forcefieldTrapped ||
      npc.externalControl;

    if (immobByCc) {
      npc.vx = 0;
      npc.vz = 0;
      npc.sprinting = false;
      if (!npc.externalControl && !npc.flying) {
        const gY = getGroundY(runtime.mapId, npc.x, npc.z, npc.y + 1.0);
        if (npc.y > gY) {
          npc.vy -= 26 * dt;
          npc.y = Math.max(gY, npc.y + npc.vy * dt);
        } else {
          npc.y = gY;
          npc.vy = 0;
        }
      }
      continue;
    }

    // 3. Civilians stay still
    if (npc.category === 'basic') {
      npc.vx = 0;
      npc.vz = 0;
      const gY = getGroundY(runtime.mapId, npc.x, npc.z, npc.y + 1.0);
      npc.y = gY;
      continue;
    }

    // 4. Target acquisition
    let target: SimPlayerTarget | null = null;
    if (npc.category === 'bandit' || npc.category === 'prisoner') {
      if (npc.aggroTargetId) {
        const candidate = playerById.get(npc.aggroTargetId) ?? null;
        if (candidate) {
          const distToZone = Math.hypot(candidate.x - npc.zoneX, candidate.z - npc.zoneZ);
          if (distToZone <= 30.0) {
            target = candidate;
          } else {
            npc.aggroTargetId = null;
          }
        } else {
          npc.aggroTargetId = null;
        }
      }
    } else if (npc.category === 'robot') {
      const activeForCombat = !npc.isDynamic ? runtime.testBotEnabled || runtime.testAiEnabled : runtime.testAiEnabled;
      if (activeForCombat || npc.aggroTargetId) {
        let bestDistSq = 28 * 28;
        for (const p of targetablePlayers) {
          const dSq = (p.x - npc.x) ** 2 + (p.z - npc.z) ** 2;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            target = p;
          }
        }
      }
    } else if (npc.category === 'ai-hero') {
      if (npc.aggroTargetId) {
        const current = playerById.get(npc.aggroTargetId) ?? null;
        if (current && Math.hypot(current.x - npc.x, current.z - npc.z) <= 38.0) {
          target = current;
        } else {
          npc.aggroTargetId = null;
        }
      }
      if (!target) {
        let bestDistSq = 19.5 * 19.5;
        for (const p of targetablePlayers) {
          const dSq = (p.x - npc.x) ** 2 + (p.z - npc.z) ** 2;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            target = p;
          }
        }
        if (target) {
          npc.aggroTargetId = target.playerId;
        }
      }
    }

    npc.targetPlayerId = target ? target.playerId : null;

    // 5. Active sustained AI hero actions
    if (npc.category === 'ai-hero' && npc.actionKind !== 'none') {
      npc.actionElapsed += dt;
      npc.vx = 0;
      npc.vz = 0;
      if (target) {
        npc.yaw = stepAngle(npc.yaw, Math.atan2(-(target.x - npc.x), -(target.z - npc.z)), 10, dt);
      }

      if (npc.actionKind === 'zombie-beam') {
        npc.actionTickAccum += dt;
        if (npc.actionTickAccum >= 0.4 && target) {
          npc.actionTickAccum -= 0.4;
          const dist = Math.hypot(target.x - npc.x, target.z - npc.z);
          if (dist <= 19) {
            const dx = (target.x - npc.x) / Math.max(0.1, dist);
            const dz = (target.z - npc.z) / Math.max(0.1, dist);
            onDamagePlayer({
              targetPlayerId: target.playerId,
              attackerNpcId: npc.id,
              damage: 7,
              kind: 'ai-ability',
              isBeam: true,
              hitDirX: dx,
              hitDirY: 0,
              hitDirZ: dz,
              knockX: dx * 2.2,
              knockY: 0,
              knockZ: dz * 2.2,
              ragdollSec: 0,
              paralyzeSec: 0,
            });
          }
        }
      } else if (npc.actionKind === 'zombie-stone') {
        npc.y = Math.min(3.0, npc.y + dt * 2.2);
        npc.flying = true;
        if (!npc.stoneDetonated && npc.actionElapsed >= 1.35) {
          npc.stoneDetonated = true;
          onVfx({
            npcId: npc.id,
            kind: 'zombie-stone-blast',
            originX: npc.x,
            originY: npc.y + 1.0,
            originZ: npc.z,
            targetX: npc.x,
            targetY: npc.y,
            targetZ: npc.z,
          });
          for (const p of targetablePlayers) {
            const dist = Math.hypot(p.x - npc.x, p.z - npc.z);
            if (dist <= 7.2) {
              const dx = (p.x - npc.x) / Math.max(0.1, dist);
              const dz = (p.z - npc.z) / Math.max(0.1, dist);
              onDamagePlayer({
                targetPlayerId: p.playerId,
                attackerNpcId: npc.id,
                damage: 24,
                kind: 'ai-ability',
                isBeam: false,
                hitDirX: dx,
                hitDirY: 0,
                hitDirZ: dz,
                knockX: dx * 9.5,
                knockY: 4.5,
                knockZ: dz * 9.5,
                ragdollSec: 0.9,
                paralyzeSec: 0.4,
              });
            }
          }
        }
      } else if (npc.actionKind === 'agatha-absorb') {
        npc.actionTickAccum += dt;
        if (npc.actionTickAccum >= 0.45 && target) {
          npc.actionTickAccum -= 0.45;
          const dist = Math.hypot(target.x - npc.x, target.z - npc.z);
          if (dist <= 16) {
            const dx = (target.x - npc.x) / Math.max(0.1, dist);
            const dz = (target.z - npc.z) / Math.max(0.1, dist);
            onDamagePlayer({
              targetPlayerId: target.playerId,
              attackerNpcId: npc.id,
              damage: 6,
              kind: 'ai-ability',
              isBeam: true,
              hitDirX: dx,
              hitDirY: 0,
              hitDirZ: dz,
              knockX: -dx * 2.0,
              knockY: 0,
              knockZ: -dz * 2.0,
              ragdollSec: 0,
              paralyzeSec: 0.3,
            });
            npc.hp = Math.min(npc.maxHp, npc.hp + 5);
          }
        }
      } else if (npc.actionKind === 'magneto-tornado') {
        npc.flying = true;
        npc.y = Math.max(npc.y, 1.4);
        npc.actionTickAccum += dt;
        if (npc.actionTickAccum >= 0.5) {
          npc.actionTickAccum -= 0.5;
          for (const p of targetablePlayers) {
            const dist = Math.hypot(p.x - npc.x, p.z - npc.z);
            if (dist <= 6.2) {
              const dx = (p.x - npc.x) / Math.max(0.1, dist);
              const dz = (p.z - npc.z) / Math.max(0.1, dist);
              onDamagePlayer({
                targetPlayerId: p.playerId,
                attackerNpcId: npc.id,
                damage: 8,
                kind: 'ai-ability',
                isBeam: false,
                hitDirX: dx,
                hitDirY: 0,
                hitDirZ: dz,
                knockX: dx * 4.5,
                knockY: 1.5,
                knockZ: dz * 4.5,
                ragdollSec: 0,
                paralyzeSec: 0.25,
              });
            }
          }
        }
      }

      if (npc.actionElapsed >= npc.actionDuration) {
        npc.actionKind = 'none';
        npc.actionElapsed = 0;
        npc.flying = npc.heroId === 'magneto' && npc.magnetoShieldActive;
      }
      continue;
    }

    // 6. Combat & Movement
    let desiredVx = 0;
    let desiredVz = 0;

    if (target) {
      const dx = target.x - npc.x;
      const dz = target.z - npc.z;
      const dist = Math.hypot(dx, dz) || 0.001;
      const dirX = dx / dist;
      const dirZ = dz / dist;
      npc.yaw = stepAngle(npc.yaw, Math.atan2(-dirX, -dirZ), 11, dt);

      npc.strafeTimer -= dt;
      if (npc.strafeTimer <= 0) {
        npc.strafeTimer = 1.4 + Math.random() * 1.4;
        npc.strafeDir = Math.random() < 0.5 ? -1 : 1;
      }

      if (npc.category === 'prisoner') {
        if (dist > 1.85) {
          desiredVx = dirX * npc.moveSpeed;
          desiredVz = dirZ * npc.moveSpeed;
        }
        if (dist <= 2.3 && npc.attackCd <= 0) {
          npc.attackCd = 1.1;
          onVfx({
            npcId: npc.id,
            kind: 'punch',
            originX: npc.x,
            originY: npc.y + 1.25,
            originZ: npc.z,
            targetX: target.x,
            targetY: target.y + 1.1,
            targetZ: target.z,
            targetPlayerId: target.playerId,
          });
          onDamagePlayer({
            targetPlayerId: target.playerId,
            attackerNpcId: npc.id,
            damage: npc.attackDamage,
            kind: 'punch',
            isBeam: false,
            hitDirX: dirX,
            hitDirY: 0,
            hitDirZ: dirZ,
            knockX: dirX * 2.8,
            knockY: 0,
            knockZ: dirZ * 2.8,
            ragdollSec: 0,
            paralyzeSec: 0,
          });
        }
      } else if (npc.category === 'bandit') {
        const prefDist = 9.5;
        if (dist > prefDist + 2) {
          desiredVx = dirX * npc.moveSpeed;
          desiredVz = dirZ * npc.moveSpeed;
        } else if (dist < prefDist - 2.5) {
          desiredVx = -dirX * npc.moveSpeed * 0.85;
          desiredVz = -dirZ * npc.moveSpeed * 0.85;
        } else {
          desiredVx = -dirZ * npc.strafeDir * npc.moveSpeed * 0.72;
          desiredVz = dirX * npc.strafeDir * npc.moveSpeed * 0.72;
        }
        if (
          dist <= 21 &&
          npc.attackCd <= 0 &&
          hasMapLineOfSight(runtime.mapId, npc.x, npc.y + 1.35, npc.z, target.x, target.y + 1.25, target.z)
        ) {
          npc.attackCd = 1.25 + Math.random() * 0.4;
          onVfx({
            npcId: npc.id,
            kind: 'pistol',
            originX: npc.x + dirX * 0.55,
            originY: npc.y + 1.32,
            originZ: npc.z + dirZ * 0.55,
            targetX: target.x,
            targetY: target.y + 1.15,
            targetZ: target.z,
            targetPlayerId: target.playerId,
          });
          if (Math.random() < 0.78) {
            onDamagePlayer({
              targetPlayerId: target.playerId,
              attackerNpcId: npc.id,
              damage: npc.attackDamage,
              kind: 'pistol',
              isBeam: false,
              hitDirX: dirX,
              hitDirY: 0,
              hitDirZ: dirZ,
              knockX: dirX * 1.4,
              knockY: 0,
              knockZ: dirZ * 1.4,
              ragdollSec: 0,
              paralyzeSec: 0,
            });
          }
        }
      } else if (npc.category === 'robot') {
        if (dist > 10) {
          desiredVx = dirX * npc.moveSpeed;
          desiredVz = dirZ * npc.moveSpeed;
        } else {
          desiredVx = -dirZ * npc.strafeDir * npc.moveSpeed * 0.7;
          desiredVz = dirX * npc.strafeDir * npc.moveSpeed * 0.7;
        }
        if (
          dist <= 22 &&
          npc.attackCd <= 0 &&
          hasMapLineOfSight(runtime.mapId, npc.x, npc.y + 1.35, npc.z, target.x, target.y + 1.25, target.z)
        ) {
          npc.attackCd = 1.2;
          onVfx({
            npcId: npc.id,
            kind: 'robot-laser',
            originX: npc.x + dirX * 0.5,
            originY: npc.y + 1.4,
            originZ: npc.z + dirZ * 0.5,
            targetX: target.x,
            targetY: target.y + 1.15,
            targetZ: target.z,
            targetPlayerId: target.playerId,
          });
          onDamagePlayer({
            targetPlayerId: target.playerId,
            attackerNpcId: npc.id,
            damage: npc.attackDamage,
            kind: 'weapon',
            isBeam: false,
            hitDirX: dirX,
            hitDirY: 0,
            hitDirZ: dirZ,
            knockX: dirX * 1.6,
            knockY: 0,
            knockZ: dirZ * 1.6,
            ragdollSec: 0,
            paralyzeSec: 0,
          });
        }
      } else if (npc.category === 'ai-hero') {
        const prefDist = npc.heroId === 'magneto' ? 12.5 : 10.5;
        if (dist > prefDist + 2) {
          desiredVx = dirX * npc.moveSpeed;
          desiredVz = dirZ * npc.moveSpeed;
          npc.sprinting = dist > 16;
        } else if (dist < prefDist - 3) {
          desiredVx = -dirX * npc.moveSpeed * 0.85;
          desiredVz = -dirZ * npc.moveSpeed * 0.85;
          npc.sprinting = false;
        } else {
          desiredVx = -dirZ * npc.strafeDir * npc.moveSpeed * 0.78;
          desiredVz = dirX * npc.strafeDir * npc.moveSpeed * 0.78;
          npc.sprinting = false;
        }

        const hasLos = hasMapLineOfSight(
          runtime.mapId,
          npc.x,
          npc.y + 1.45,
          npc.z,
          target.x,
          target.y + 1.25,
          target.z,
        );

        if (npc.heroId === 'wanda-zombie') {
          if (npc.specialCd <= 0 && dist <= 7.5) {
            npc.specialCd = 11.0;
            npc.actionKind = 'zombie-stone';
            npc.actionElapsed = 0;
            npc.actionDuration = 1.65;
            npc.stoneDetonated = false;
            onVfx({
              npcId: npc.id,
              kind: 'zombie-stone-start',
              originX: npc.x,
              originY: npc.y,
              originZ: npc.z,
              targetX: target.x,
              targetY: target.y,
              targetZ: target.z,
            });
          } else if (npc.secondaryCd <= 0 && dist <= 16 && hasLos) {
            npc.secondaryCd = 7.5;
            npc.actionKind = 'zombie-beam';
            npc.actionElapsed = 0;
            npc.actionDuration = 2.0;
            npc.actionTickAccum = 0.25;
          } else if (npc.attackCd <= 0 && dist <= 22 && hasLos) {
            npc.attackCd = 1.15;
            onVfx({
              npcId: npc.id,
              kind: 'chaos-bolt',
              originX: npc.x + dirX * 0.55,
              originY: npc.y + 1.4,
              originZ: npc.z + dirZ * 0.55,
              targetX: target.x,
              targetY: target.y + 1.15,
              targetZ: target.z,
              targetPlayerId: target.playerId,
            });
            onDamagePlayer({
              targetPlayerId: target.playerId,
              attackerNpcId: npc.id,
              damage: npc.attackDamage,
              kind: 'ai-ability',
              isBeam: false,
              hitDirX: dirX,
              hitDirY: 0,
              hitDirZ: dirZ,
              knockX: dirX * 3.0,
              knockY: 0,
              knockZ: dirZ * 3.0,
              ragdollSec: 0,
              paralyzeSec: 0,
            });
          }
        } else if (npc.heroId === 'agatha-harkness') {
          if (npc.specialCd <= 0 && dist <= 14 && hasLos) {
            npc.specialCd = 10.5;
            npc.actionKind = 'agatha-absorb';
            npc.actionElapsed = 0;
            npc.actionDuration = 2.2;
            npc.actionTickAccum = 0.2;
            onVfx({
              npcId: npc.id,
              kind: 'agatha-absorb-start',
              originX: npc.x,
              originY: npc.y + 1.3,
              originZ: npc.z,
              targetX: target.x,
              targetY: target.y + 1.2,
              targetZ: target.z,
              targetPlayerId: target.playerId,
            });
          } else if (npc.secondaryCd <= 0 && dist < 5.0) {
            npc.secondaryCd = 8.0;
            const tpX = npc.x - dirX * 8;
            const tpZ = npc.z - dirZ * 8;
            npc.x = tpX;
            npc.z = tpZ;
            pushOutsideObstacles(runtime.mapId, npc);
            onVfx({
              npcId: npc.id,
              kind: 'agatha-teleport',
              originX: npc.x,
              originY: npc.y + 1.0,
              originZ: npc.z,
              targetX: npc.x,
              targetY: npc.y + 1.0,
              targetZ: npc.z,
            });
          } else if (npc.attackCd <= 0 && dist <= 22 && hasLos) {
            npc.attackCd = 1.2;
            onVfx({
              npcId: npc.id,
              kind: 'agatha-bolt',
              originX: npc.x + dirX * 0.55,
              originY: npc.y + 1.38,
              originZ: npc.z + dirZ * 0.55,
              targetX: target.x,
              targetY: target.y + 1.15,
              targetZ: target.z,
              targetPlayerId: target.playerId,
            });
            onDamagePlayer({
              targetPlayerId: target.playerId,
              attackerNpcId: npc.id,
              damage: npc.attackDamage,
              kind: 'ai-ability',
              isBeam: false,
              hitDirX: dirX,
              hitDirY: 0,
              hitDirZ: dirZ,
              knockX: dirX * 3.2,
              knockY: 0,
              knockZ: dirZ * 3.2,
              ragdollSec: 0,
              paralyzeSec: 0,
            });
          }
        } else if (npc.heroId === 'magneto') {
          if (npc.flightTimer > 0) {
            npc.flightTimer = Math.max(0, npc.flightTimer - dt);
            if (npc.flightTimer <= 0) {
              npc.flying = false;
              npc.magnetoShieldActive = false;
            }
          } else if (npc.defenseCd <= 0 && dist <= 20) {
            npc.defenseCd = 13.0;
            npc.flying = true;
            npc.magnetoShieldActive = true;
            npc.flightTimer = 5.5;
          }

          if (npc.specialCd <= 0 && dist <= 6.2) {
            npc.specialCd = 12.0;
            npc.actionKind = 'magneto-tornado';
            npc.actionElapsed = 0;
            npc.actionDuration = 2.6;
            npc.actionTickAccum = 0.25;
            onVfx({
              npcId: npc.id,
              kind: 'magneto-tornado-start',
              originX: npc.x,
              originY: npc.y,
              originZ: npc.z,
              targetX: npc.x,
              targetY: npc.y,
              targetZ: npc.z,
            });
          } else if (npc.secondaryCd <= 0 && dist <= 22 && hasLos) {
            npc.secondaryCd = 9.0;
            onVfx({
              npcId: npc.id,
              kind: 'magneto-meteor-impact',
              originX: npc.x,
              originY: npc.y + 8,
              originZ: npc.z,
              targetX: target.x,
              targetY: target.y,
              targetZ: target.z,
              targetPlayerId: target.playerId,
            });
            onDamagePlayer({
              targetPlayerId: target.playerId,
              attackerNpcId: npc.id,
              damage: 24,
              kind: 'ai-ability',
              isBeam: false,
              hitDirX: dirX,
              hitDirY: 0,
              hitDirZ: dirZ,
              knockX: dirX * 7.5,
              knockY: 3.5,
              knockZ: dirZ * 7.5,
              ragdollSec: 1.1,
              paralyzeSec: 0,
            });
          } else if (npc.attackCd <= 0 && dist <= 24 && hasLos) {
            npc.attackCd = 1.25;
            onVfx({
              npcId: npc.id,
              kind: 'metal-beam',
              originX: npc.x + dirX * 0.55,
              originY: npc.y + 1.42,
              originZ: npc.z + dirZ * 0.55,
              targetX: target.x,
              targetY: target.y + 1.15,
              targetZ: target.z,
              targetPlayerId: target.playerId,
            });
            onDamagePlayer({
              targetPlayerId: target.playerId,
              attackerNpcId: npc.id,
              damage: npc.attackDamage,
              kind: 'ai-ability',
              isBeam: false,
              hitDirX: dirX,
              hitDirY: 0,
              hitDirZ: dirZ,
              knockX: dirX * 3.5,
              knockY: 0,
              knockZ: dirZ * 3.5,
              ragdollSec: 0,
              paralyzeSec: 0,
            });
          }
        }
      }
    } else {
      npc.sprinting = false;
      // Patrol inside zone unless disabled test bot
      const canPatrol =
        npc.category !== 'robot' ||
        (!npc.isDynamic ? runtime.testBotEnabled || runtime.testAiEnabled : runtime.testAiEnabled);
      if (canPatrol && npc.moveSpeed > 0) {
        const pdx = npc.patrolX - npc.x;
        const pdz = npc.patrolZ - npc.z;
        const pDist = Math.hypot(pdx, pdz);
        if (pDist < 0.75) {
          npc.patrolPause -= dt;
          if (npc.patrolPause <= 0) {
            pickPatrolPoint(runtime.mapId, npc);
          }
        } else {
          const speed = npc.moveSpeed * 0.48;
          desiredVx = (pdx / pDist) * speed;
          desiredVz = (pdz / pDist) * speed;
          npc.yaw = stepAngle(npc.yaw, Math.atan2(-pdx, -pdz), 7, dt);
        }
      } else if (npc.category === 'ai-hero' && Math.hypot(npc.x - npc.spawnX, npc.z - npc.spawnZ) > WORLD_MIN_DIST_RESPAWN) {
        // Return gently to patrol if far away
        const pdx = npc.patrolX - npc.x;
        const pdz = npc.patrolZ - npc.z;
        const pDist = Math.hypot(pdx, pdz);
        if (pDist < 0.75) {
          npc.patrolPause -= dt;
          if (npc.patrolPause <= 0) {
            pickPatrolPoint(runtime.mapId, npc);
          }
        } else {
          const speed = npc.moveSpeed * 0.45;
          desiredVx = (pdx / pDist) * speed;
          desiredVz = (pdz / pDist) * speed;
          npc.yaw = stepAngle(npc.yaw, Math.atan2(-pdx, -pdz), 6, dt);
        }
      }
    }

    npc.vx = desiredVx;
    npc.vz = desiredVz;
    npc.x += npc.vx * dt;
    npc.z += npc.vz * dt;
    pushOutsideObstacles(runtime.mapId, npc);

    const groundY = getGroundY(runtime.mapId, npc.x, npc.z, npc.y + 1.0);
    if (npc.flying) {
      const targetHoverY = groundY + 1.8;
      npc.y += (targetHoverY - npc.y) * (1 - Math.exp(-6 * dt));
      npc.vy = 0;
    } else if (npc.y > groundY) {
      npc.vy -= 26 * dt;
      npc.y = Math.max(groundY, npc.y + npc.vy * dt);
      if (npc.y <= groundY) npc.vy = 0;
    } else {
      npc.y = groundY;
      npc.vy = 0;
    }
  }
}

export function serializeRoomNpcs(runtime: ServerNpcRoomRuntime): ServerNpcState[] {
  const out: ServerNpcState[] = [];
  for (let i = 0; i < runtime.orderedIds.length; i++) {
    const npc = runtime.npcs.get(runtime.orderedIds[i]);
    if (!npc) continue;
    out.push({
      id: npc.id,
      name: npc.name,
      category: npc.category,
      heroId: npc.heroId,
      x: Math.round(npc.x * 100) / 100,
      y: Math.round(npc.y * 100) / 100,
      z: Math.round(npc.z * 100) / 100,
      vx: Math.round(npc.vx * 100) / 100,
      vy: Math.round(npc.vy * 100) / 100,
      vz: Math.round(npc.vz * 100) / 100,
      yaw: Math.round(npc.yaw * 1000) / 1000,
      hp: Math.round(npc.hp * 10) / 10,
      maxHp: npc.maxHp,
      alive: npc.alive,
      ragdoll: npc.ragdollTimer > 0,
      flying: npc.flying,
      sprinting: npc.sprinting,
      burning: npc.burningTimer > 0,
      headache: npc.headacheTimer > 0,
      painRestricted: npc.painRestricted,
      paralyzed: npc.paralyzed,
      clonesRestricted: npc.clonesRestricted,
      agathaDrainVictim: npc.agathaDrainVictim,
      forcefieldTrapped: npc.forcefieldTrapped,
      forcefieldMode: npc.forcefieldMode,
      forcefieldShieldHp: Math.round(npc.forcefieldShieldHp * 10) / 10,
      forcefieldShieldMaxHp: npc.forcefieldShieldMaxHp,
      externalControl: npc.externalControl,
      externalHeadache: npc.externalHeadache,
      externalLimp: npc.externalLimp,
      externalVampireVictim: npc.externalVampireVictim,
      externalPitchX: npc.externalPitchX,
      externalMoving: npc.externalMoving,
      externalSprinting: npc.externalSprinting,
      externalGrounded: npc.externalGrounded,
      externalVerticalVel: npc.externalVerticalVel,
      agathaShieldActive: npc.agathaAutoShieldTimer > 0 || npc.agathaShieldActive,
      agathaDarkholdActive: npc.agathaDarkholdActive,
      magnetoShieldActive: npc.magnetoShieldActive,
      actionKind: npc.actionKind,
      actionElapsed: Math.round(npc.actionElapsed * 100) / 100,
      targetPlayerId: npc.targetPlayerId,
    });
  }
  return out;
}
