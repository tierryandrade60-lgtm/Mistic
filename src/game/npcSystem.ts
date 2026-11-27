import * as THREE from 'three';
import { CharacterAnimator } from './characterAnimator';
import {
  CHARACTER_PRESETS,
  CharacterAppearance,
  CharacterArchetype,
} from './characterConfig';
import {
  getActiveWorldMaxBound,
  getGroundSurfaceY,
  hasLineOfSight,
  resolveHorizontalObstaclePush,
} from './physics';
import { createR16Character, R16Rig } from './r16Character';
import { createContactShadowTexture } from './pixelTextures';
import { R16Ragdoll } from './ragdoll';
import { CombatTargetProbe } from './scarletWitchAbilities';
import { MapId, TEST_MAP_ROBOT_SPAWNS } from './maps';
import type {
  NpcCrowdControlPacket,
  NpcHealRequest,
  NpcHitRequest,
  NpcVfxEvent,
  ServerNpcState,
} from './multiplayerTypes';

export type NpcCategory = 'bandit' | 'prisoner' | 'basic' | 'ai-hero' | 'robot';

export interface NpcHudSnapshot {
  id: string;
  name: string;
  category: NpcCategory;
  hp: number;
  maxHp: number;
  trailHp: number;
  visible: boolean;
  screenX: number;
  screenY: number;
  scale: number;
  isTargeted: boolean;
  /** Optional shield durability bar state shown on the right side of the character */
  shield?: {
    active: boolean;
    hp: number;
    maxHp: number;
    color: string;
    screenX: number;
    screenY: number;
  };
  damageNumber: {
    active: boolean;
    total: number;
    scale: number;
    opacity: number;
    offsetX: number;
    offsetY: number;
  };
}

export interface NpcEliminationEvent {
  id: string;
  coins: number;
  screenX: number;
  screenY: number;
}

interface BanditBullet {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  damage: number;
  attackerId: string;
  targetType: 'player' | 'astral-body';
}

interface NpcActor {
  id: string;
  name: string;
  category: NpcCategory;
  archetype: CharacterArchetype;
  preset: CharacterAppearance;
  presetKey: string;
  weaponKind: 'none' | 'pistol';
  coinReward: number;
  rig: R16Rig;
  animator: CharacterAnimator;
  ragdoll: R16Ragdoll;
  spawnPos: THREE.Vector3;
  zoneCenter: THREE.Vector3;
  zoneRadius: number;
  patrolTarget: THREE.Vector3;
  patrolPause: number;
  position: THREE.Vector3;
  verticalVelocity: number;
  facingYaw: number;
  hp: number;
  maxHp: number;
  trailHp: number;
  trailHoldTimer: number;
  ragdollTimer: number;
  ragdollPushOnly: boolean;
  hitFlashTimer: number;
  muzzleFlashTimer: number;
  respawnTimer: number;
  burningTimer: number;
  burnDps: number;
  burnTickAccum: number;
  burnSprite: THREE.Sprite;
  painRestricted: boolean;
  paralyzed: boolean;
  paralysisImmune: boolean;
  mindControlImmune: boolean;
  clonesRestricted: boolean;
  agathaDrainVictim: boolean;
  forcefieldShieldHp: number;
  forcefieldShieldMaxHp: number;
  forcefieldTrapped: boolean;
  forcefieldAbilitiesLocked: boolean;
  forcefieldExternalImmune: boolean;
  externalControl: boolean;
  externalHeadache: boolean;
  externalLimp: boolean;
  externalVampireVictim: boolean;
  externalPitchX: number;
  externalMoving: boolean;
  externalSprinting: boolean;
  externalGrounded: boolean;
  externalVerticalVel: number;
  headacheTimer: number;
  rewardClaimed: boolean;
  /** Strictly individual retaliation: only becomes active when THIS specific NPC is attacked */
  aggroTargetId: 'player' | null;
  strafeDir: number;
  strafeSwitchTimer: number;
  attackCooldown: number;
  attackPendingHit: boolean;
  attackHitDelay: number;
  pendingTargetType: 'player' | 'astral-body';
  attackDamage: number;
  punchNextHand: 'left' | 'right';
  moveSpeed: number;
  isMainRobot: boolean;
  autoRespawn: boolean;
  deathDespawnDelay: number;
  spawnYaw: number;
  robotFlying: boolean;
  robotFlightTimer: number;
  robotTargetHeight: number;
  damageDisplay: {
    active: boolean;
    total: number;
    popTimer: number;
    idleTimer: number;
    offsetX: number;
    offsetY: number;
    driftDir: number;
  };
  probe: CombatTargetProbe;
  hudSnapshot: NpcHudSnapshot;
  syncTargetPos: THREE.Vector3;
  syncTargetVel: THREE.Vector3;
  syncTargetYaw: number;
  syncMoving: boolean;
  syncTargetPlayerId: string | null;
  hasServerSync: boolean;
  localExternalOwned: boolean;
  pushSlideVel: THREE.Vector3;
}

const DAMAGE_AGGREGATE_HOLD_SEC = 1.25;
const DAMAGE_FADE_DURATION_SEC = 0.42;
const TRAIL_DELAY_SEC = 0.45;
const ZONE_CHASE_LIMIT_M = 30.0;

/** Natural skin tone pool spanning dark, brown, and light variations */
const NATURAL_SKIN_TONES: ReadonlyArray<string> = [
  '#5A3522', // dark deep
  '#74462D', // dark warm
  '#9E6A47', // brown rich
  '#B8805B', // brown tan
  '#DDA883', // light medium
  '#F2C5A5', // light warm
];

let cachedBurnAuraTexture: THREE.CanvasTexture | null = null;

function createBurnAuraTexture(): THREE.CanvasTexture {
  if (cachedBurnAuraTexture) return cachedBurnAuraTexture;
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half + 6, 3, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 240, 170, 0.92)');
  grad.addColorStop(0.45, 'rgba(255, 118, 18, 0.72)');
  grad.addColorStop(0.8, 'rgba(220, 38, 10, 0.25)');
  grad.addColorStop(1.0, 'rgba(120, 10, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedBurnAuraTexture = tex;
  return tex;
}

function dampAngle(
  current: number,
  target: number,
  lambda: number,
  dt: number,
): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * (1 - Math.exp(-lambda * dt));
}

export class NpcCombatSystem {
  public readonly group = new THREE.Group();
  private readonly npcs: NpcActor[] = [];
  private readonly npcById = new Map<string, NpcActor>();
  private readonly bullets: BanditBullet[] = [];
  private readonly bulletPool: BanditBullet[] = [];
  private readonly burnTex: THREE.CanvasTexture;
  private readonly bulletGeo = new THREE.SphereGeometry(0.075, 8, 6);
  private readonly bulletMat = new THREE.MeshBasicMaterial({
    color: '#FFE066',
  });
  private readonly redBulletMat = new THREE.MeshBasicMaterial({
    color: '#FF2A3C',
  });
  private selectedTargetId: string | null = null;
  private npcsRemoved = false;
  private multiplayerControlled = false;
  private onMultiplayerNpcHit?: (req: NpcHitRequest) => void;
  private onMultiplayerNpcCc?: (cc: NpcCrowdControlPacket) => void;
  private onMultiplayerNpcHeal?: (heal: NpcHealRequest) => void;
  private readonly lastExternalPoseSentAt = new Map<string, number>();
  private testBotEnabled = false;
  private testAiEnabled = false;
  private nextDynamicRobotId = 1;
  private readonly pendingEliminations: Array<{
    id: string;
    coins: number;
    worldPos: THREE.Vector3;
  }> = [];
  private readonly elimEvents: NpcEliminationEvent[] = [];
  private readonly cachedProbes: CombatTargetProbe[] = [];
  private readonly cachedSnapshots: NpcHudSnapshot[] = [];
  private readonly hitSet = new Set<string>();
  private animTime = 0;

  private readonly _proj = new THREE.Vector3();
  private readonly _fwd = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _toNpc = new THREE.Vector3();
  private readonly _hitDir = new THREE.Vector3();
  private readonly _muzzlePos = new THREE.Vector3();
  private readonly _bulletNext = new THREE.Vector3();
  private readonly _zeroVec = new THREE.Vector3();
  private readonly _pullVec = new THREE.Vector3();
  private readonly _dirVec = new THREE.Vector3();
  private readonly _knockVec = new THREE.Vector3();
  private readonly contactShadowGeo: THREE.PlaneGeometry;
  private readonly contactShadowMat: THREE.MeshBasicMaterial;
  private readonly contactShadowMesh: THREE.InstancedMesh;
  private readonly _shadowPos = new THREE.Vector3();
  private readonly _shadowScale = new THREE.Vector3();
  private readonly _shadowQuat = new THREE.Quaternion();
  private readonly _shadowMat4 = new THREE.Matrix4();

  private readonly idleMotion = {
    localForward: 0,
    localRight: 0,
    verticalVelocity: 0,
    grounded: true,
    justJumped: false,
    landImpactSpeed: 0,
  };

  private readonly walkMotion = {
    localForward: 0.72,
    localRight: 0,
    verticalVelocity: 0,
    grounded: true,
    justJumped: false,
    landImpactSpeed: 0,
  };

  private readonly flyMotion = {
    localForward: 0.42,
    localRight: 0,
    verticalVelocity: 0,
    grounded: false,
    justJumped: false,
    landImpactSpeed: 0,
  };

  private readonly _extMotion = {
    localForward: 0,
    localRight: 0,
    verticalVelocity: 0,
    grounded: true,
    sprinting: false,
    justJumped: false,
    landImpactSpeed: 0,
  };

  constructor(mode: MapId = 'existing') {
    this.burnTex = createBurnAuraTexture();

    this.contactShadowGeo = new THREE.PlaneGeometry(0.92, 0.92);
    this.contactShadowGeo.rotateX(-Math.PI / 2);
    this.contactShadowMat = new THREE.MeshBasicMaterial({
      map: createContactShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.24,
    });
    this.contactShadowMesh = new THREE.InstancedMesh(
      this.contactShadowGeo,
      this.contactShadowMat,
      36,
    );
    this.contactShadowMesh.frustumCulled = false;
    this.contactShadowMesh.count = 0;
    this.group.add(this.contactShadowMesh);

    if (mode === 'test') {
      const arenaCenter = new THREE.Vector3(0, 0, 0);
      for (let i = 0; i < TEST_MAP_ROBOT_SPAWNS.length; i++) {
        const sp = TEST_MAP_ROBOT_SPAWNS[i];
        this.spawnActor({
          id: sp.id,
          name: `Ultron Bot ${i + 1}`,
          category: 'robot',
          preset: CHARACTER_PRESETS.ultronBot,
          presetKey: 'ultronBot',
          weaponKind: 'none',
          x: sp.x,
          y: 0,
          z: sp.z,
          yaw: sp.facingYaw,
          zoneCenter: arenaCenter,
          zoneRadius: 34,
          maxHp: 200,
          attackDamage: 12,
          moveSpeed: 4.6,
          coinReward: 25,
          isMainRobot: true,
          autoRespawn: true,
          deathDespawnDelay: 2.2,
        });
      }
      return;
    }

    const banditCenter = new THREE.Vector3(-18, 0, -14);
    const prisonerCenter = new THREE.Vector3(18, 0, -14);
    const basicCenter = new THREE.Vector3(0, 0, 15);

    const pickSkin = (idx: number) =>
      NATURAL_SKIN_TONES[(idx + Math.floor(Math.random() * NATURAL_SKIN_TONES.length)) % NATURAL_SKIN_TONES.length];

    const spawns: Array<{
      id: string;
      name: string;
      category: 'bandit' | 'prisoner' | 'basic';
      preset: CharacterAppearance;
      presetKey: string;
      weaponKind: 'none' | 'pistol';
      x: number;
      z: number;
      yaw: number;
      zoneCenter: THREE.Vector3;
      zoneRadius: number;
      maxHp: number;
      attackDamage: number;
      moveSpeed: number;
      coinReward: number;
    }> = [
      // Zone 1: Masked Pistol Bandits (Northwest Courtyard) - 4 Bandits, pistols only
      {
        id: 'bandit-1',
        name: 'Bandit',
        category: 'bandit',
        preset: { ...CHARACTER_PRESETS.banditDark, skin: NATURAL_SKIN_TONES[0] },
        presetKey: 'banditDark',
        weaponKind: 'pistol',
        x: -20.8,
        z: -11.2,
        yaw: -0.45,
        zoneCenter: banditCenter,
        zoneRadius: 10.5,
        maxHp: 170,
        attackDamage: 12,
        moveSpeed: 4.1,
        coinReward: 34,
      },
      {
        id: 'bandit-2',
        name: 'Bandit',
        category: 'bandit',
        preset: { ...CHARACTER_PRESETS.banditDark, skin: NATURAL_SKIN_TONES[4] },
        presetKey: 'banditDark',
        weaponKind: 'pistol',
        x: -14.8,
        z: -16.8,
        yaw: 0.3,
        zoneCenter: banditCenter,
        zoneRadius: 10.5,
        maxHp: 170,
        attackDamage: 12,
        moveSpeed: 4.1,
        coinReward: 34,
      },
      {
        id: 'bandit-3',
        name: 'Bandit',
        category: 'bandit',
        preset: { ...CHARACTER_PRESETS.banditCrimson, skin: NATURAL_SKIN_TONES[2] },
        presetKey: 'banditCrimson',
        weaponKind: 'pistol',
        x: -21.5,
        z: -17.6,
        yaw: -0.8,
        zoneCenter: banditCenter,
        zoneRadius: 10.5,
        maxHp: 185,
        attackDamage: 14,
        moveSpeed: 3.95,
        coinReward: 38,
      },
      {
        id: 'bandit-4',
        name: 'Bandit',
        category: 'bandit',
        preset: { ...CHARACTER_PRESETS.banditCrimson, skin: pickSkin(5) },
        presetKey: 'banditCrimson',
        weaponKind: 'pistol',
        x: -14.4,
        z: -10.8,
        yaw: 0.55,
        zoneCenter: banditCenter,
        zoneRadius: 10.5,
        maxHp: 185,
        attackDamage: 14,
        moveSpeed: 3.95,
        coinReward: 38,
      },

      // Zone 2: Orange-Uniform Prisoners (Northeast Yard) - 4 Prisoners, close punches only, no levels
      {
        id: 'prisoner-1',
        name: 'Prisoner',
        category: 'prisoner',
        preset: { ...CHARACTER_PRESETS.prisonerOrange, skin: NATURAL_SKIN_TONES[1] },
        presetKey: 'prisonerOrange',
        weaponKind: 'none',
        x: 15.2,
        z: -11.4,
        yaw: 0.45,
        zoneCenter: prisonerCenter,
        zoneRadius: 10.5,
        maxHp: 155,
        attackDamage: 11,
        moveSpeed: 4.25,
        coinReward: 30,
      },
      {
        id: 'prisoner-2',
        name: 'Prisoner',
        category: 'prisoner',
        preset: { ...CHARACTER_PRESETS.prisonerOrange, skin: NATURAL_SKIN_TONES[3] },
        presetKey: 'prisonerOrange',
        weaponKind: 'none',
        x: 20.8,
        z: -16.6,
        yaw: -0.35,
        zoneCenter: prisonerCenter,
        zoneRadius: 10.5,
        maxHp: 155,
        attackDamage: 11,
        moveSpeed: 4.25,
        coinReward: 30,
      },
      {
        id: 'prisoner-3',
        name: 'Prisoner',
        category: 'prisoner',
        preset: { ...CHARACTER_PRESETS.prisonerOrange, skin: NATURAL_SKIN_TONES[5] },
        presetKey: 'prisonerOrange',
        weaponKind: 'none',
        x: 14.6,
        z: -17.4,
        yaw: 0.75,
        zoneCenter: prisonerCenter,
        zoneRadius: 10.5,
        maxHp: 155,
        attackDamage: 11,
        moveSpeed: 4.25,
        coinReward: 30,
      },
      {
        id: 'prisoner-4',
        name: 'Prisoner',
        category: 'prisoner',
        preset: { ...CHARACTER_PRESETS.prisonerOrange, skin: pickSkin(0) },
        presetKey: 'prisonerOrange',
        weaponKind: 'none',
        x: 21.4,
        z: -11.0,
        yaw: -0.5,
        zoneCenter: prisonerCenter,
        zoneRadius: 10.5,
        maxHp: 155,
        attackDamage: 11,
        moveSpeed: 4.25,
        coinReward: 30,
      },

      // Zone 3: Basic NPC Zone (South Plaza) - 2 peaceful civilians
      {
        id: 'basic-1',
        name: 'Civilian',
        category: 'basic',
        preset: CHARACTER_PRESETS.basicCivilianA,
        presetKey: 'basicCivilianA',
        weaponKind: 'none',
        x: -3.2,
        z: 15.0,
        yaw: 0.25,
        zoneCenter: basicCenter,
        zoneRadius: 6.0,
        maxHp: 120,
        attackDamage: 0,
        moveSpeed: 0,
        coinReward: 10,
      },
      {
        id: 'basic-2',
        name: 'Citizen',
        category: 'basic',
        preset: CHARACTER_PRESETS.basicCivilianB,
        presetKey: 'basicCivilianB',
        weaponKind: 'none',
        x: 3.2,
        z: 15.0,
        yaw: -0.25,
        zoneCenter: basicCenter,
        zoneRadius: 6.0,
        maxHp: 120,
        attackDamage: 0,
        moveSpeed: 0,
        coinReward: 10,
      },
    ];

    for (const sp of spawns) {
      this.spawnActor({
        ...sp,
        y: 0,
        isMainRobot: false,
        autoRespawn: true,
        deathDespawnDelay: 3.2,
      });
    }
  }

  private spawnActor(sp: {
    id: string;
    name: string;
    category: NpcCategory;
    preset: CharacterAppearance;
    presetKey?: string;
    weaponKind: 'none' | 'pistol';
    x: number;
    y: number;
    z: number;
    yaw: number;
    zoneCenter: THREE.Vector3;
    zoneRadius: number;
    maxHp: number;
    attackDamage: number;
    moveSpeed: number;
    coinReward: number;
    isMainRobot: boolean;
    autoRespawn: boolean;
    deathDespawnDelay: number;
  }): NpcActor {
    const rig = createR16Character(sp.preset);
    rig.root.position.set(sp.x, sp.y, sp.z);
    rig.root.rotation.y = sp.yaw;
    rig.setNpcWeapon(sp.weaponKind);
    this.group.add(rig.root);

    const burnMat = new THREE.SpriteMaterial({
      map: this.burnTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0,
    });
    const burnSprite = new THREE.Sprite(burnMat);
    burnSprite.visible = false;
    burnSprite.scale.set(1.05, 1.35, 1);
    this.group.add(burnSprite);

    const archetype = sp.preset.archetype ?? 'standard';
    const animator = new CharacterAnimator(rig, archetype);
    const ragdoll = new R16Ragdoll(rig);

    const patrolTarget = new THREE.Vector3(sp.x, sp.y, sp.z);
    const position = new THREE.Vector3(sp.x, sp.y, sp.z);
    const actor: NpcActor = {
      id: sp.id,
      name: sp.name,
      category: sp.category,
      archetype,
      preset: sp.preset,
      presetKey: sp.presetKey ?? 'ultronBot',
      weaponKind: sp.weaponKind,
      coinReward: sp.coinReward,
      rig,
      animator,
      ragdoll,
      spawnPos: new THREE.Vector3(sp.x, sp.y, sp.z),
      zoneCenter: sp.zoneCenter.clone(),
      zoneRadius: sp.zoneRadius,
      patrolTarget,
      patrolPause: 0.6 + Math.random() * 1.4,
      position,
      verticalVelocity: 0,
      facingYaw: sp.yaw,
      hp: sp.maxHp,
      maxHp: sp.maxHp,
      trailHp: sp.maxHp,
      trailHoldTimer: 0,
      ragdollTimer: 0,
      ragdollPushOnly: false,
      hitFlashTimer: 0,
      muzzleFlashTimer: 0,
      respawnTimer: 0,
      burningTimer: 0,
      burnDps: 2,
      burnTickAccum: 0,
      burnSprite,
      painRestricted: false,
      paralyzed: false,
      paralysisImmune: false,
      mindControlImmune: false,
      clonesRestricted: false,
      agathaDrainVictim: false,
      forcefieldShieldHp: 0,
      forcefieldShieldMaxHp: 0,
      forcefieldTrapped: false,
      forcefieldAbilitiesLocked: false,
      forcefieldExternalImmune: false,
      externalControl: false,
      externalHeadache: false,
      externalLimp: false,
      externalVampireVictim: false,
      externalPitchX: 0,
      externalMoving: false,
      externalSprinting: false,
      externalGrounded: true,
      externalVerticalVel: 0,
      headacheTimer: 0,
      rewardClaimed: false,
      aggroTargetId: null,
      strafeDir: Math.random() > 0.5 ? 1 : -1,
      strafeSwitchTimer: 1.4 + Math.random() * 1.5,
      attackCooldown: 0.35 + Math.random() * 0.4,
      attackPendingHit: false,
      attackHitDelay: 0,
      pendingTargetType: 'player',
      attackDamage: sp.attackDamage,
      punchNextHand: Math.random() > 0.5 ? 'right' : 'left',
      moveSpeed: sp.moveSpeed,
      isMainRobot: sp.isMainRobot,
      autoRespawn: sp.autoRespawn,
      deathDespawnDelay: sp.deathDespawnDelay,
      spawnYaw: sp.yaw,
      robotFlying: false,
      robotFlightTimer: 1.2 + Math.random() * 1.8,
      robotTargetHeight: 1.85 + Math.random() * 0.75,
      damageDisplay: {
        active: false,
        total: 0,
        popTimer: 0,
        idleTimer: 0,
        offsetX: 0,
        offsetY: 0,
        driftDir: 1,
      },
      probe: {
        id: sp.id,
        position,
        radius: 0.45,
        height: 1.85,
      },
      hudSnapshot: {
        id: sp.id,
        name: sp.name,
        category: sp.category,
        hp: sp.maxHp,
        maxHp: sp.maxHp,
        trailHp: sp.maxHp,
        visible: false,
        screenX: 0,
        screenY: 0,
        scale: 1,
        isTargeted: false,
        shield: {
          active: false,
          hp: 0,
          maxHp: 100,
          color: '#38BDF8',
          screenX: 0,
          screenY: 0,
        },
        damageNumber: {
          active: false,
          total: 0,
          scale: 1,
          opacity: 1,
          offsetX: 0,
          offsetY: 0,
        },
      },
      syncTargetPos: new THREE.Vector3(sp.x, sp.y, sp.z),
      syncTargetVel: new THREE.Vector3(),
      syncTargetYaw: sp.yaw,
      syncMoving: false,
      syncTargetPlayerId: null,
      hasServerSync: false,
      localExternalOwned: false,
      pushSlideVel: new THREE.Vector3(),
    };
    this.npcs.push(actor);
    this.npcById.set(sp.id, actor);
    return actor;
  }

  public setMultiplayerMode(
    enabled: boolean,
    handlers?: {
      onHit?: (req: NpcHitRequest) => void;
      onCc?: (cc: NpcCrowdControlPacket) => void;
      onHeal?: (heal: NpcHealRequest) => void;
    },
  ): void {
    this.multiplayerControlled = enabled;
    this.onMultiplayerNpcHit = enabled ? handlers?.onHit : undefined;
    this.onMultiplayerNpcCc = enabled ? handlers?.onCc : undefined;
    this.onMultiplayerNpcHeal = enabled ? handlers?.onHeal : undefined;
    this.lastExternalPoseSentAt.clear();
  }

  public isRemoved(): boolean {
    return this.npcsRemoved;
  }

  public setRemoved(removed: boolean): void {
    if (removed) {
      this.npcsRemoved = true;
      this.selectedTargetId = null;
      this.pendingEliminations.length = 0;
      this.cachedSnapshots.length = 0;
      this.cachedProbes.length = 0;
      while (this.bullets.length > 0) {
        const b = this.bullets.pop();
        if (b) {
          b.mesh.visible = false;
          this.bulletPool.push(b);
        }
      }
      for (let i = 0; i < this.npcs.length; i++) {
        const npc = this.npcs[i];
        npc.ragdoll.reset();
        npc.burningTimer = 0;
        npc.burnSprite.visible = false;
        npc.rig.root.visible = false;
        npc.damageDisplay.active = false;
        npc.damageDisplay.total = 0;
      }
      this.contactShadowMesh.count = 0;
      this.contactShadowMesh.instanceMatrix.needsUpdate = true;
      this.group.visible = false;
      return;
    }
    if (!this.npcsRemoved) return;
    this.npcsRemoved = false;
    this.group.visible = true;
    if (!this.multiplayerControlled) {
      this.resetAll();
    } else {
      for (let i = 0; i < this.npcs.length; i++) {
        const npc = this.npcs[i];
        npc.rig.root.visible = npc.hp > 0 || npc.ragdoll.active;
      }
    }
  }

  public setTestBotEnabled(enabled: boolean): void {
    this.testBotEnabled = enabled;
  }

  public setTestAiEnabled(enabled: boolean): void {
    this.testAiEnabled = enabled;
    if (!enabled) {
      for (let i = 0; i < this.npcs.length; i++) {
        const npc = this.npcs[i];
        if (npc.category === 'robot') {
          npc.robotFlying = false;
          npc.robotFlightTimer = 1.2 + Math.random() * 1.4;
        }
      }
    }
  }

  public spawnDynamicRobot(x: number, y: number, z: number, yaw: number): void {
    const maxBound = getActiveWorldMaxBound() - 1.2;
    const tmpPos = new THREE.Vector3(
      THREE.MathUtils.clamp(x, -maxBound, maxBound),
      y,
      THREE.MathUtils.clamp(z, -maxBound, maxBound),
    );
    resolveHorizontalObstaclePush(tmpPos, 0.55);
    tmpPos.x = THREE.MathUtils.clamp(tmpPos.x, -maxBound, maxBound);
    tmpPos.z = THREE.MathUtils.clamp(tmpPos.z, -maxBound, maxBound);
    const groundY = getGroundSurfaceY(tmpPos.x, tmpPos.z, y + 1.4);

    const id = `robot-spawn-${this.nextDynamicRobotId++}`;
    this.spawnActor({
      id,
      name: 'Ultron Bot',
      category: 'robot',
      preset: CHARACTER_PRESETS.ultronBot,
      weaponKind: 'none',
      x: tmpPos.x,
      y: groundY,
      z: tmpPos.z,
      yaw,
      zoneCenter: new THREE.Vector3(0, 0, 0),
      zoneRadius: 34,
      maxHp: 180,
      attackDamage: 12,
      moveSpeed: 4.6,
      coinReward: 20,
      isMainRobot: false,
      autoRespawn: false,
      deathDespawnDelay: 1.0,
    });
  }

  private pickPatrolTarget(npc: NpcActor): void {
    const angle = Math.random() * Math.PI * 2;
    const rad = Math.sqrt(Math.random()) * Math.max(2.0, npc.zoneRadius - 2.0);
    npc.patrolTarget.set(
      npc.zoneCenter.x + Math.cos(angle) * rad,
      0,
      npc.zoneCenter.z + Math.sin(angle) * rad,
    );
    npc.patrolPause = 1.0 + Math.random() * 2.0;
  }

  public getTargetProbes(): CombatTargetProbe[] {
    this.cachedProbes.length = 0;
    if (this.npcsRemoved) return this.cachedProbes;
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (npc.hp <= 0) continue;
      this.cachedProbes.push(npc.probe);
    }
    return this.cachedProbes;
  }

  public getSelectedTargetId(): string | null {
    if (this.npcsRemoved || !this.selectedTargetId) return null;
    const npc = this.npcById.get(this.selectedTargetId);
    if (!npc || npc.hp <= 0) return null;
    return npc.id;
  }

  public findClosestTargetId(
    fromPos: THREE.Vector3,
    maxDistance: number,
  ): string | null {
    if (this.npcsRemoved) return null;
    let bestId: string | null = null;
    let bestDistSq = maxDistance * maxDistance;
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (npc.hp <= 0) continue;
      const dSq = npc.position.distanceToSquared(fromPos);
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        bestId = npc.id;
      }
    }
    return bestId;
  }

  public isTargetAlive(targetId: string): boolean {
    if (this.npcsRemoved) return false;
    const npc = this.npcById.get(targetId);
    return Boolean(npc && npc.hp > 0);
  }

  public getTargetCategory(targetId: string): NpcCategory | null {
    const npc = this.npcById.get(targetId);
    return npc ? npc.category : null;
  }

  public getTargetTorsoPosition(targetId: string, out: THREE.Vector3): boolean {
    const npc = this.npcById.get(targetId);
    if (!npc || npc.hp <= 0) return false;
    out.set(npc.position.x, npc.position.y + 1.05, npc.position.z);
    return true;
  }

  public getTargetHeadPosition(targetId: string, out: THREE.Vector3): boolean {
    const npc = this.npcById.get(targetId);
    if (!npc || npc.hp <= 0) return false;
    out.set(
      npc.position.x,
      npc.position.y + (npc.ragdoll.active ? 0.52 : 1.56),
      npc.position.z,
    );
    return true;
  }

  public getNpcSwordEmbedPose(
    targetId: string,
    outPos: THREE.Vector3,
  ): { alive: boolean; facingYaw: number } {
    const npc = this.npcById.get(targetId);
    if (!npc || npc.hp <= 0) return { alive: false, facingYaw: 0 };
    outPos.set(
      npc.position.x,
      npc.position.y + (npc.ragdoll.active ? 0.35 : 1.05),
      npc.position.z,
    );
    return { alive: true, facingYaw: npc.facingYaw };
  }

  public getSelectedTargetAimPoint(out: THREE.Vector3): boolean {
    if (!this.selectedTargetId) return false;
    const npc = this.npcById.get(this.selectedTargetId);
    if (!npc || npc.hp <= 0) return false;
    out.set(npc.position.x, npc.position.y + 1.05, npc.position.z);
    return true;
  }

  public isPositionBlockedByNpc(pos: THREE.Vector3, radius = 0.65): boolean {
    const rSq = radius * radius;
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (npc.hp <= 0) continue;
      const dx = pos.x - npc.position.x;
      const dz = pos.z - npc.position.z;
      if (dx * dx + dz * dz < rSq) {
        return true;
      }
    }
    return false;
  }

  public setPainRestricted(targetId: string, restricted: boolean): void {
    const npc = this.npcById.get(targetId);
    if (!npc) return;
    npc.painRestricted = restricted;
    if (restricted) {
      npc.attackPendingHit = false;
    }
    if (this.multiplayerControlled) {
      this.onMultiplayerNpcCc?.({
        npcId: targetId,
        kind: 'pain',
        active: restricted,
        durationSec: 6,
      });
    }
  }

  public setParalyzed(targetId: string, active: boolean): void {
    const npc = this.npcById.get(targetId);
    if (!npc) return;
    npc.paralyzed = active;
    if (active) {
      npc.attackPendingHit = false;
    }
    if (this.multiplayerControlled) {
      this.onMultiplayerNpcCc?.({
        npcId: targetId,
        kind: 'paralyze',
        active,
        durationSec: 6,
      });
    }
  }

  public setMindControlParalysis(targetId: string, active: boolean): void {
    const npc = this.npcById.get(targetId);
    if (!npc) return;
    npc.paralyzed = active;
    npc.paralysisImmune = active;
    npc.rig.setWhiteOutline(active);
    if (active) {
      npc.attackPendingHit = false;
    }
    if (this.multiplayerControlled) {
      this.onMultiplayerNpcCc?.({
        npcId: targetId,
        kind: 'paralyze',
        active,
        durationSec: 8,
      });
    }
  }

  public setRitualHighlight(
    targetId: string,
    mode: 'none' | 'nearby' | 'selected',
  ): void {
    const npc = this.npcById.get(targetId);
    if (!npc) return;
    if (mode === 'selected') {
      npc.rig.setOutlineColor(true, 0xff94a4);
    } else if (mode === 'nearby') {
      npc.rig.setOutlineColor(true, 0xff223c);
    } else {
      npc.rig.setOutlineColor(npc.paralysisImmune, 0xffffff);
    }
  }

  public setMindControlImmune(targetId: string, active: boolean): void {
    const npc = this.npcById.get(targetId);
    if (!npc) return;
    npc.mindControlImmune = active;
  }

  public setClonesRestricted(targetId: string, active: boolean): void {
    const npc = this.npcById.get(targetId);
    if (!npc) return;
    npc.clonesRestricted = active;
    if (active) {
      npc.attackPendingHit = false;
    }
    if (this.multiplayerControlled) {
      this.onMultiplayerNpcCc?.({
        npcId: targetId,
        kind: 'clones',
        active,
        durationSec: 6,
      });
    }
  }

  public setAgathaDrainVictim(
    targetId: string,
    active: boolean,
    facePos?: THREE.Vector3,
  ): void {
    const npc = this.npcById.get(targetId);
    if (!npc) return;
    npc.agathaDrainVictim = active;
    if (active) {
      npc.attackPendingHit = false;
      if (facePos) {
        const dx = facePos.x - npc.position.x;
        const dz = facePos.z - npc.position.z;
        if (dx * dx + dz * dz > 1e-4) {
          npc.facingYaw = Math.atan2(-dx, -dz);
        }
      }
    }
    npc.animator.setAgathaDrainVictim(active);
    if (this.multiplayerControlled) {
      this.onMultiplayerNpcCc?.({
        npcId: targetId,
        kind: 'agatha-drain',
        active,
        durationSec: 5,
      });
    }
  }

  public getTargetAppearance(targetId: string): CharacterAppearance | null {
    const npc = this.npcById.get(targetId);
    if (!npc) return null;
    return { ...npc.preset };
  }

  public setExternalControl(targetId: string, active: boolean): void {
    const npc = this.npcById.get(targetId);
    if (!npc) return;
    npc.externalControl = active;
    npc.localExternalOwned = active;
    if (active) {
      npc.attackPendingHit = false;
      npc.verticalVelocity = 0;
      npc.externalMoving = false;
      npc.externalSprinting = false;
      npc.externalGrounded = true;
      npc.externalVerticalVel = 0;
    } else {
      npc.externalHeadache = false;
      npc.externalLimp = false;
      npc.externalVampireVictim = false;
      npc.externalPitchX = 0;
      npc.externalMoving = false;
      npc.externalSprinting = false;
      npc.externalGrounded = true;
      npc.externalVerticalVel = 0;
      npc.animator.setAstralLimp(false);
      npc.animator.setVampireVictim(false);
      npc.rig.root.rotation.x = 0;
      npc.position.y = Math.max(0, npc.position.y);
      npc.verticalVelocity = 0;
      this.lastExternalPoseSentAt.delete(targetId);
    }
    if (this.multiplayerControlled) {
      this.onMultiplayerNpcCc?.({
        npcId: targetId,
        kind: 'external-control',
        active,
        durationSec: 6,
      });
    }
  }

  public setExternalPose(
    targetId: string,
    pos: THREE.Vector3,
    facingYaw?: number,
    options?: {
      headache?: boolean;
      limp?: boolean;
      vampireVictim?: boolean;
      pitchX?: number;
      moving?: boolean;
      sprinting?: boolean;
      grounded?: boolean;
      verticalVelocity?: number;
    },
  ): void {
    const npc = this.npcById.get(targetId);
    if (!npc || npc.hp <= 0) return;
    const maxBound = getActiveWorldMaxBound() - 0.85;
    npc.position.set(
      THREE.MathUtils.clamp(pos.x, -maxBound, maxBound),
      Math.max(0, pos.y),
      THREE.MathUtils.clamp(pos.z, -maxBound, maxBound),
    );
    npc.syncTargetPos.copy(npc.position);
    npc.pushSlideVel.set(0, 0, 0);
    if (facingYaw !== undefined) {
      npc.facingYaw = facingYaw;
      npc.syncTargetYaw = facingYaw;
    }
    if (options?.headache !== undefined) {
      npc.externalHeadache = options.headache;
    }
    if (options?.limp !== undefined) {
      npc.externalLimp = options.limp;
      npc.animator.setAstralLimp(options.limp);
    }
    if (options?.vampireVictim !== undefined) {
      npc.externalVampireVictim = options.vampireVictim;
      npc.animator.setVampireVictim(options.vampireVictim);
    }
    if (options?.pitchX !== undefined) {
      npc.externalPitchX = options.pitchX;
    }
    if (options?.moving !== undefined) {
      npc.externalMoving = options.moving;
    }
    if (options?.sprinting !== undefined) {
      npc.externalSprinting = options.sprinting;
    }
    if (options?.grounded !== undefined) {
      npc.externalGrounded = options.grounded;
    }
    if (options?.verticalVelocity !== undefined) {
      npc.externalVerticalVel = options.verticalVelocity;
    }
    if (this.multiplayerControlled) {
      const now = performance.now();
      const lastSent = this.lastExternalPoseSentAt.get(targetId) ?? 0;
      if (now - lastSent >= 40) {
        this.lastExternalPoseSentAt.set(targetId, now);
        this.onMultiplayerNpcCc?.({
          npcId: targetId,
          kind: 'external-pose',
          active: true,
          x: npc.position.x,
          y: npc.position.y,
          z: npc.position.z,
          yaw: npc.facingYaw,
          headache: npc.externalHeadache,
          limp: npc.externalLimp,
          vampireVictim: npc.externalVampireVictim,
          pitchX: npc.externalPitchX,
          moving: npc.externalMoving,
          sprinting: npc.externalSprinting,
          grounded: npc.externalGrounded,
          verticalVelocity: npc.externalVerticalVel,
        });
      }
    }
  }

  public setForcefieldState(
    targetId: string,
    state: {
      trapped?: boolean;
      abilitiesLocked?: boolean;
      externalImmune?: boolean;
      shieldHp?: number;
      shieldMaxHp?: number;
    } | null,
  ): void {
    const npc = this.npcById.get(targetId);
    if (!npc) return;
    if (!state) {
      npc.forcefieldTrapped = false;
      npc.forcefieldAbilitiesLocked = false;
      npc.forcefieldExternalImmune = false;
      npc.forcefieldShieldHp = 0;
      npc.forcefieldShieldMaxHp = 0;
      if (this.multiplayerControlled) {
        this.onMultiplayerNpcCc?.({
          npcId: targetId,
          kind: 'forcefield',
          active: false,
        });
      }
      return;
    }
    if (state.trapped !== undefined) npc.forcefieldTrapped = state.trapped;
    if (state.abilitiesLocked !== undefined) npc.forcefieldAbilitiesLocked = state.abilitiesLocked;
    if (state.externalImmune !== undefined) npc.forcefieldExternalImmune = state.externalImmune;
    if (state.shieldHp !== undefined) npc.forcefieldShieldHp = Math.max(0, state.shieldHp);
    if (state.shieldMaxHp !== undefined) npc.forcefieldShieldMaxHp = Math.max(0, state.shieldMaxHp);
    if (npc.forcefieldTrapped || npc.forcefieldAbilitiesLocked) {
      npc.attackPendingHit = false;
    }
    if (this.multiplayerControlled) {
      this.onMultiplayerNpcCc?.({
        npcId: targetId,
        kind: 'forcefield',
        active: true,
        durationSec: 6,
        forcefieldTrapped: npc.forcefieldTrapped,
        forcefieldAbilitiesLocked: npc.forcefieldAbilitiesLocked,
        forcefieldExternalImmune: npc.forcefieldExternalImmune,
        forcefieldShieldHp: npc.forcefieldShieldHp,
        forcefieldShieldMaxHp: npc.forcefieldShieldMaxHp,
      });
    }
  }

  public getForcefieldShieldRemaining(targetId: string): number {
    const npc = this.npcById.get(targetId);
    return npc ? npc.forcefieldShieldHp : 0;
  }

  public applyHeal(targetId: string, amount: number): number {
    const npc = this.npcById.get(targetId);
    if (!npc || npc.hp <= 0 || amount <= 0) return 0;
    if (this.multiplayerControlled) {
      const gained = Math.min(amount, npc.maxHp - npc.hp);
      this.onMultiplayerNpcHeal?.({ npcId: targetId, amount });
      return Math.max(0, gained);
    }
    const prev = npc.hp;
    npc.hp = Math.min(npc.maxHp, npc.hp + amount);
    npc.trailHp = Math.max(npc.trailHp, npc.hp);
    return npc.hp - prev;
  }

  public clearAllCrowdControl(): void {
    for (const npc of this.npcs) {
      npc.painRestricted = false;
      npc.paralyzed = false;
      npc.paralysisImmune = false;
      npc.mindControlImmune = false;
      npc.clonesRestricted = false;
      npc.agathaDrainVictim = false;
      npc.forcefieldShieldHp = 0;
      npc.forcefieldShieldMaxHp = 0;
      npc.forcefieldTrapped = false;
      npc.forcefieldAbilitiesLocked = false;
      npc.forcefieldExternalImmune = false;
      npc.rig.setWhiteOutline(false);
      npc.externalControl = false;
      npc.externalHeadache = false;
      npc.externalLimp = false;
      npc.externalVampireVictim = false;
      npc.externalPitchX = 0;
      npc.externalMoving = false;
      npc.externalSprinting = false;
      npc.externalGrounded = true;
      npc.externalVerticalVel = 0;
      npc.animator.setAstralLimp(false);
      npc.animator.setAgathaDrainVictim(false);
      npc.animator.setVampireVictim(false);
      npc.rig.root.rotation.x = 0;
      npc.verticalVelocity = 0;
      npc.position.y = 0;
    }
  }

  public applyHeadache(targetId: string, durationSec: number): void {
    const npc = this.npcById.get(targetId);
    if (!npc || npc.hp <= 0) return;
    npc.headacheTimer = Math.max(npc.headacheTimer, durationSec);
    npc.attackPendingHit = false;
    if (this.multiplayerControlled) {
      this.onMultiplayerNpcHit?.({
        npcId: targetId,
        damage: 0,
        hitDirX: 0,
        hitDirY: 0,
        hitDirZ: -1,
        headacheSec: durationSec,
      });
    }
  }

  public applyGlobalDamage(amount: number): number {
    let hitCount = 0;
    const dir = this._fwd.set(0, 0, -1);
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (npc.hp <= 0) continue;
      if (this.applyDamage(npc.id, amount, dir, 0)) {
        hitCount++;
      }
    }
    return hitCount;
  }

  public applyBurn(targetId: string, durationSec: number, dps = 2): void {
    const npc = this.npcById.get(targetId);
    if (!npc || npc.hp <= 0 || npc.mindControlImmune || npc.forcefieldExternalImmune) return;
    const wasBurning = npc.burningTimer > 0;
    npc.burningTimer = Math.max(npc.burningTimer, durationSec);
    npc.burnDps = dps;
    if (!wasBurning) {
      npc.burnTickAccum = 0;
    }
    if (this.multiplayerControlled) {
      this.onMultiplayerNpcHit?.({
        npcId: targetId,
        damage: 0,
        hitDirX: 0,
        hitDirY: 0,
        hitDirZ: -1,
        burnSec: durationSec,
        burnDps: dps,
      });
    }
  }

  public triggerTargetRagdoll(
    targetId: string,
    ragdollDurationSec: number,
    knockbackImpulse?: THREE.Vector3,
    pushOnly = false,
  ): void {
    const npc = this.npcById.get(targetId);
    if (
      !npc ||
      (npc.paralysisImmune && npc.hp > 0) ||
      (npc.mindControlImmune && npc.hp > 0) ||
      (npc.forcefieldExternalImmune && npc.hp > 0)
    ) {
      return;
    }
    npc.attackPendingHit = false;
    if (!pushOnly) {
      npc.ragdollPushOnly = false;
    }
    npc.pushSlideVel.set(0, 0, 0);
    npc.ragdollTimer = Math.max(npc.ragdollTimer, ragdollDurationSec);
    if (!npc.ragdoll.active) {
      npc.ragdollPushOnly = pushOnly;
      npc.ragdoll.trigger(
        npc.position,
        this._zeroVec,
        npc.facingYaw,
        knockbackImpulse,
      );
    } else if (knockbackImpulse) {
      npc.ragdoll.addImpulse(
        knockbackImpulse.x,
        knockbackImpulse.y,
        knockbackImpulse.z,
      );
    }
    if (this.multiplayerControlled) {
      this.onMultiplayerNpcHit?.({
        npcId: targetId,
        damage: 0,
        hitDirX: knockbackImpulse ? knockbackImpulse.x : 0,
        hitDirY: knockbackImpulse ? knockbackImpulse.y : 0,
        hitDirZ: knockbackImpulse ? knockbackImpulse.z : -1,
        ragdollSec: ragdollDurationSec,
        knockX: knockbackImpulse?.x ?? 0,
        knockY: knockbackImpulse?.y ?? 0,
        knockZ: knockbackImpulse?.z ?? 0,
        pushOnly,
      });
    }
  }

  public applyDamage(
    targetId: string,
    amount: number,
    hitDir: THREE.Vector3,
    ragdollDurationSec = 0,
    knockbackImpulse?: THREE.Vector3,
    options?: {
      bypassMindControlImmunity?: boolean;
      bypassExternalImmunity?: boolean;
      bypassShield?: boolean;
      noAggro?: boolean;
      isBeam?: boolean;
      pushOnly?: boolean;
    },
  ): boolean {
    const npc = this.npcById.get(targetId);
    if (!npc || npc.hp <= 0 || amount <= 0) return false;
    if (npc.mindControlImmune && !options?.bypassMindControlImmunity) {
      return false;
    }
    if (npc.forcefieldExternalImmune && !options?.bypassExternalImmunity) {
      return false;
    }

    if (this.multiplayerControlled) {
      npc.hitFlashTimer = 0.14;
      npc.trailHoldTimer = TRAIL_DELAY_SEC;
      const dd = npc.damageDisplay;
      if (!dd.active) {
        const side = Math.random() > 0.5 ? 1 : -1;
        dd.active = true;
        dd.total = amount;
        dd.driftDir = side;
        dd.offsetX = side * (62 + Math.random() * 10);
        dd.offsetY = -4 - Math.random() * 8;
      } else {
        dd.total += amount;
      }
      dd.popTimer = 0.22;
      dd.idleTimer = 0;

      if (ragdollDurationSec > 0) {
        if (!options?.pushOnly) npc.ragdollPushOnly = false;
        npc.pushSlideVel.set(0, 0, 0);
        npc.ragdollTimer = Math.max(npc.ragdollTimer, ragdollDurationSec);
        if (!npc.ragdoll.active) {
          npc.ragdollPushOnly = Boolean(options?.pushOnly);
          npc.ragdoll.trigger(
            npc.position,
            this._zeroVec,
            npc.facingYaw,
            knockbackImpulse,
          );
        } else if (knockbackImpulse) {
          npc.ragdoll.addImpulse(
            knockbackImpulse.x,
            knockbackImpulse.y,
            knockbackImpulse.z,
          );
        }
      } else if (!npc.ragdoll.active) {
        const sinY = Math.sin(npc.facingYaw);
        const cosY = Math.cos(npc.facingYaw);
        this._fwd.set(-sinY, 0, -cosY);
        this._right.set(cosY, 0, -sinY);
        npc.animator.triggerHitReaction(hitDir.dot(this._fwd), hitDir.dot(this._right));
      }

      this.onMultiplayerNpcHit?.({
        npcId: targetId,
        damage: amount,
        hitDirX: hitDir.x,
        hitDirY: hitDir.y,
        hitDirZ: hitDir.z,
        ragdollSec: ragdollDurationSec,
        knockX: knockbackImpulse?.x ?? 0,
        knockY: knockbackImpulse?.y ?? 0,
        knockZ: knockbackImpulse?.z ?? 0,
        pushOnly: Boolean(options?.pushOnly),
        bypassShield: Boolean(options?.bypassShield),
      });
      return true;
    }

    let remainingDmg = amount;
    if (!options?.bypassShield && npc.forcefieldShieldHp > 0) {
      const absorbed = Math.min(npc.forcefieldShieldHp, remainingDmg);
      npc.forcefieldShieldHp -= absorbed;
      remainingDmg -= absorbed;
      if (npc.forcefieldShieldHp <= 0) {
        npc.forcefieldShieldHp = 0;
        npc.forcefieldShieldMaxHp = 0;
      }
      if (remainingDmg <= 0) {
        npc.hitFlashTimer = 0.08;
        if (!options?.noAggro && npc.category !== 'basic') {
          npc.aggroTargetId = 'player';
        }
        return true;
      }
    }

    npc.hp = Math.max(0, npc.hp - remainingDmg);
    npc.trailHoldTimer = TRAIL_DELAY_SEC;
    npc.hitFlashTimer = 0.14;

    // Strictly Individual Aggression: ONLY the specific attacked Bandit/Prisoner retaliates
    if (!options?.noAggro && npc.category !== 'basic') {
      npc.aggroTargetId = 'player';
    }

    const dd = npc.damageDisplay;
    if (!dd.active) {
      const side = Math.random() > 0.5 ? 1 : -1;
      dd.active = true;
      dd.total = remainingDmg;
      dd.driftDir = side;
      dd.offsetX = side * (62 + Math.random() * 10);
      dd.offsetY = -4 - Math.random() * 8;
    } else {
      dd.total += remainingDmg;
    }
    dd.popTimer = 0.22;
    dd.idleTimer = 0;

    const immuneToCc =
      (npc.paralysisImmune || npc.mindControlImmune || npc.forcefieldExternalImmune) &&
      npc.hp > 0;
    if (!immuneToCc) {
      if (ragdollDurationSec > 0) {
        npc.attackPendingHit = false;
        if (!options?.pushOnly) {
          npc.ragdollPushOnly = false;
        }
        npc.pushSlideVel.set(0, 0, 0);
        npc.ragdollTimer = Math.max(npc.ragdollTimer, ragdollDurationSec);
        if (!npc.ragdoll.active) {
          npc.ragdollPushOnly = Boolean(options?.pushOnly);
          npc.ragdoll.trigger(
            npc.position,
            this._zeroVec,
            npc.facingYaw,
            knockbackImpulse,
          );
        } else if (knockbackImpulse) {
          npc.ragdoll.addImpulse(
            knockbackImpulse.x,
            knockbackImpulse.y,
            knockbackImpulse.z,
          );
        }
      } else if (!npc.ragdoll.active) {
        const sinY = Math.sin(npc.facingYaw);
        const cosY = Math.cos(npc.facingYaw);
        this._fwd.set(-sinY, 0, -cosY);
        this._right.set(cosY, 0, -sinY);
        const fwdImp = hitDir.dot(this._fwd);
        const rightImp = hitDir.dot(this._right);
        npc.animator.triggerHitReaction(fwdImp, rightImp);
      }
    }

    if (npc.hp <= 0) {
      npc.burningTimer = 0;
      npc.painRestricted = false;
      npc.paralyzed = false;
      npc.paralysisImmune = false;
      npc.mindControlImmune = false;
      npc.clonesRestricted = false;
      npc.agathaDrainVictim = false;
      npc.forcefieldShieldHp = 0;
      npc.forcefieldShieldMaxHp = 0;
      npc.forcefieldTrapped = false;
      npc.forcefieldAbilitiesLocked = false;
      npc.forcefieldExternalImmune = false;
      npc.rig.setWhiteOutline(false);
      npc.externalControl = false;
      npc.externalHeadache = false;
      npc.externalLimp = false;
      npc.externalVampireVictim = false;
      npc.externalPitchX = 0;
      npc.rig.root.rotation.x = 0;
      npc.verticalVelocity = 0;
      npc.robotFlying = false;
      npc.position.y = getGroundSurfaceY(
        npc.position.x,
        npc.position.z,
        npc.position.y + 0.5,
      );
      npc.headacheTimer = 0;
      npc.attackPendingHit = false;
      npc.aggroTargetId = null;
      npc.animator.setNpcPistolAim(false);
      npc.animator.setHeadache(false);
      npc.animator.setAstralLimp(false);
      npc.animator.setAgathaDrainVictim(false);
      npc.animator.setVampireVictim(false);
      npc.respawnTimer = npc.deathDespawnDelay;
      if (!npc.rewardClaimed) {
        npc.rewardClaimed = true;
        this.pendingEliminations.push({
          id: npc.id,
          coins: npc.coinReward,
          worldPos: new THREE.Vector3(npc.position.x, npc.position.y + 1.05, npc.position.z),
        });
      }
      npc.pushSlideVel.set(0, 0, 0);
      if (knockbackImpulse && knockbackImpulse.lengthSq() > 0.04) {
        this._knockVec.copy(knockbackImpulse);
        this._knockVec.y = Math.max(this._knockVec.y, 2.2);
      } else {
        this._knockVec.copy(hitDir).multiplyScalar(3.2);
        this._knockVec.y = 2.4;
      }
      if (!npc.ragdoll.active) {
        npc.ragdollPushOnly = false;
        npc.ragdollTimer = npc.deathDespawnDelay;
        npc.ragdoll.trigger(
          npc.position,
          this._zeroVec,
          npc.facingYaw,
          this._knockVec,
        );
      } else {
        npc.ragdollPushOnly = false;
        npc.ragdollTimer = Math.max(npc.ragdollTimer, npc.deathDespawnDelay);
        npc.ragdoll.addImpulse(this._knockVec.x, this._knockVec.y, this._knockVec.z);
      }
    }

    return true;
  }

  public applyAreaImplosion(
    center: THREE.Vector3,
    radius: number,
    damage: number,
    ragdollDurationSec: number,
  ): number {
    let hitCount = 0;
    this.hitSet.clear();

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (npc.hp <= 0 || this.hitSet.has(npc.id)) continue;
      const dx = npc.position.x - center.x;
      const dy = npc.position.y + 0.9 - center.y;
      const dz = npc.position.z - center.z;
      const dist3d = Math.hypot(dx, dy, dz);
      if (dist3d <= radius) {
        this.hitSet.add(npc.id);
        this._pullVec.set(-dx, 0, -dz);
        const horizDist = Math.hypot(dx, dz);
        if (horizDist > 0.05) {
          const pullStrength = THREE.MathUtils.clamp(horizDist * 0.72, 1.4, 3.6);
          this._pullVec.normalize().multiplyScalar(pullStrength);
        } else {
          this._pullVec.set(0, 0, 0);
        }
        this._pullVec.y = 0.28;

        this._dirVec.set(dx, 0, dz);
        if (this._dirVec.lengthSq() > 0.001) this._dirVec.normalize();

        if (this.applyDamage(npc.id, damage, this._dirVec, ragdollDurationSec, this._pullVec)) {
          hitCount++;
        }
      }
    }
    return hitCount;
  }

  public pushTarget(
    targetId: string,
    displacement: THREE.Vector3,
    stunHit = false,
  ): boolean {
    const npc = this.npcById.get(targetId);
    if (!npc || npc.hp <= 0) return false;
    if (
      npc.mindControlImmune ||
      npc.forcefieldExternalImmune ||
      npc.externalControl ||
      npc.painRestricted ||
      npc.clonesRestricted
    ) {
      return false;
    }
    if (this.multiplayerControlled) {
      if (npc.ragdoll.active) {
        npc.ragdoll.addImpulse(
          displacement.x * 14.0,
          displacement.y * 9.0,
          displacement.z * 14.0,
        );
      } else {
        // Predictive smooth push glide while waiting for authoritative server snapshot
        npc.pushSlideVel.x = THREE.MathUtils.clamp(npc.pushSlideVel.x + displacement.x * 5.2, -16, 16);
        npc.pushSlideVel.z = THREE.MathUtils.clamp(npc.pushSlideVel.z + displacement.z * 5.2, -16, 16);
      }
      if (stunHit && !npc.ragdoll.active) {
        const sinY = Math.sin(npc.facingYaw);
        const cosY = Math.cos(npc.facingYaw);
        this._fwd.set(-sinY, 0, -cosY);
        this._right.set(cosY, 0, -sinY);
        this._dirVec.set(displacement.x, 0, displacement.z);
        if (this._dirVec.lengthSq() > 1e-6) {
          this._dirVec.normalize();
          npc.animator.triggerHitReaction(
            this._dirVec.dot(this._fwd),
            this._dirVec.dot(this._right),
          );
        }
      }
      this.onMultiplayerNpcHit?.({
        npcId: targetId,
        damage: 0,
        hitDirX: displacement.x,
        hitDirY: displacement.y,
        hitDirZ: displacement.z,
        knockX: THREE.MathUtils.clamp(displacement.x * 11, -32, 32),
        knockY: THREE.MathUtils.clamp(displacement.y * 8, -24, 24),
        knockZ: THREE.MathUtils.clamp(displacement.z * 11, -32, 32),
        pushOnly: true,
      });
      return true;
    }
    if (npc.category !== 'basic') {
      npc.aggroTargetId = 'player';
    }
    if (npc.ragdoll.active) {
      npc.ragdoll.addImpulse(
        displacement.x * 16.0,
        displacement.y * 10.0,
        displacement.z * 16.0,
      );
      return true;
    }

    const maxBound = getActiveWorldMaxBound() - 0.55;
    npc.position.x = THREE.MathUtils.clamp(
      npc.position.x + displacement.x * 0.28,
      -maxBound,
      maxBound,
    );
    npc.position.z = THREE.MathUtils.clamp(
      npc.position.z + displacement.z * 0.28,
      -maxBound,
      maxBound,
    );
    resolveHorizontalObstaclePush(npc.position, 0.44);
    npc.pushSlideVel.x = THREE.MathUtils.clamp(npc.pushSlideVel.x + displacement.x * 7.4, -22, 22);
    npc.pushSlideVel.z = THREE.MathUtils.clamp(npc.pushSlideVel.z + displacement.z * 7.4, -22, 22);

    const groundY = getGroundSurfaceY(
      npc.position.x,
      npc.position.z,
      npc.position.y + 1.0,
    );
    if (displacement.y > 0.001) {
      npc.position.y = Math.max(groundY, npc.position.y + displacement.y * 0.35);
      npc.verticalVelocity = Math.max(npc.verticalVelocity, 1.4 + displacement.y * 5.2);
    } else if (npc.position.y < groundY) {
      npc.position.y = groundY;
    }
    if (stunHit) {
      const sinY = Math.sin(npc.facingYaw);
      const cosY = Math.cos(npc.facingYaw);
      this._fwd.set(-sinY, 0, -cosY);
      this._right.set(cosY, 0, -sinY);
      this._dirVec.set(displacement.x, 0, displacement.z);
      if (this._dirVec.lengthSq() > 1e-6) {
        this._dirVec.normalize();
        npc.animator.triggerHitReaction(
          this._dirVec.dot(this._fwd),
          this._dirVec.dot(this._right),
        );
      }
    }
    return true;
  }

  public applyAreaFireExplosion(
    center: THREE.Vector3,
    radius: number,
    damage: number,
    ragdollDurationSec: number,
    knockbackStrength: number,
    burnDurationSec = 0,
    burnDps = 2,
    excludeId?: string,
  ): number {
    let hitCount = 0;
    this.hitSet.clear();

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (npc.hp <= 0 || npc.id === excludeId || this.hitSet.has(npc.id)) continue;
      const dx = npc.position.x - center.x;
      const dz = npc.position.z - center.z;
      const distHz = Math.hypot(dx, dz);
      if (distHz <= radius) {
        this.hitSet.add(npc.id);
        this._dirVec.set(dx, 0, dz);
        if (this._dirVec.lengthSq() < 0.001) {
          this._dirVec.set(Math.sin(npc.facingYaw), 0, Math.cos(npc.facingYaw));
        } else {
          this._dirVec.normalize();
        }
        this._knockVec.copy(this._dirVec).multiplyScalar(knockbackStrength);
        this._knockVec.y = 0.42;

        if (this.applyDamage(npc.id, damage, this._dirVec, ragdollDurationSec, this._knockVec)) {
          hitCount++;
          if (burnDurationSec > 0 && npc.hp > 0) {
            this.applyBurn(npc.id, burnDurationSec, burnDps);
          }
        }
      }
    }
    return hitCount;
  }

  private fireBanditPistol(
    npc: NpcActor,
    targetPos: THREE.Vector3,
    targetType: 'player' | 'astral-body',
    options?: { straightForward?: boolean; redProjectile?: boolean },
  ): void {
    const gotMuzzle = npc.rig.getNpcMuzzleWorldPos(this._muzzlePos);
    if (!gotMuzzle) {
      const sinY = Math.sin(npc.facingYaw);
      const cosY = Math.cos(npc.facingYaw);
      this._muzzlePos.set(
        npc.position.x - sinY * 0.55 + cosY * 0.28,
        npc.position.y + 1.32,
        npc.position.z - cosY * 0.55 - sinY * 0.28,
      );
    }

    if (options?.straightForward) {
      this._dirVec
        .set(-Math.sin(npc.facingYaw), 0, -Math.cos(npc.facingYaw))
        .normalize();
    } else {
      const aimY = targetPos.y + 1.08;
      this._dirVec.set(
        targetPos.x - this._muzzlePos.x,
        aimY - this._muzzlePos.y,
        targetPos.z - this._muzzlePos.z,
      );
      if (this._dirVec.lengthSq() < 1e-4) {
        this._dirVec.set(-Math.sin(npc.facingYaw), 0, -Math.cos(npc.facingYaw));
      } else {
        this._dirVec.normalize();
      }
    }

    let bullet = this.bulletPool.pop();
    if (!bullet) {
      const mesh = new THREE.Mesh(
        this.bulletGeo,
        options?.redProjectile ? this.redBulletMat : this.bulletMat,
      );
      mesh.scale.set(0.75, 0.75, 2.6);
      this.group.add(mesh);
      bullet = {
        mesh,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 1.0,
        damage: 0,
        attackerId: '',
        targetType: 'player',
      };
    }

    bullet.mesh.material = options?.redProjectile
      ? this.redBulletMat
      : this.bulletMat;
    bullet.mesh.visible = true;
    bullet.mesh.position.copy(this._muzzlePos);
    bullet.mesh.lookAt(
      this._muzzlePos.x + this._dirVec.x,
      this._muzzlePos.y + this._dirVec.y,
      this._muzzlePos.z + this._dirVec.z,
    );
    bullet.pos.copy(this._muzzlePos);
    bullet.vel.copy(this._dirVec).multiplyScalar(34.0);
    bullet.life = 1.4;
    bullet.damage = npc.attackDamage;
    bullet.attackerId = npc.id;
    bullet.targetType = targetType;

    this.bullets.push(bullet);
  }

  public applyServerNpcSync(
    states: ReadonlyArray<ServerNpcState>,
    npcsRemoved: boolean,
  ): void {
    if (npcsRemoved !== this.npcsRemoved) {
      this.setRemoved(npcsRemoved);
    }
    if (npcsRemoved) return;

    const syncedIds = new Set<string>();
    for (let i = 0; i < states.length; i++) {
      const st = states[i];
      if (st.category === 'ai-hero') continue;
      syncedIds.add(st.id);

      let npc = this.npcById.get(st.id);
      if (!npc && st.category === 'robot') {
        npc = this.spawnActor({
          id: st.id,
          name: st.name,
          category: 'robot',
          preset: CHARACTER_PRESETS.ultronBot,
          weaponKind: 'none',
          x: st.x,
          y: st.y,
          z: st.z,
          yaw: st.yaw,
          zoneCenter: new THREE.Vector3(0, 0, 0),
          zoneRadius: 34,
          maxHp: st.maxHp,
          attackDamage: 12,
          moveSpeed: 4.6,
          coinReward: 25,
          isMainRobot: st.id.startsWith('robot-main-'),
          autoRespawn: st.id.startsWith('robot-main-'),
          deathDespawnDelay: 2.2,
        });
      }
      if (!npc) continue;

      const prevHp = npc.hp;
      npc.maxHp = st.maxHp;
      npc.hp = st.hp;
      if (st.hp < prevHp && prevHp > 0) {
        npc.trailHoldTimer = TRAIL_DELAY_SEC;
        npc.hitFlashTimer = Math.max(npc.hitFlashTimer, 0.12);
      } else if (st.hp > prevHp) {
        npc.trailHp = Math.max(npc.trailHp, st.hp);
      }

      if (!st.alive) {
        npc.rig.root.visible = true;
        npc.rig.setEyesClosed(true);
        npc.burningTimer = 0;
        npc.painRestricted = false;
        npc.paralyzed = false;
        npc.clonesRestricted = false;
        npc.agathaDrainVictim = false;
        npc.forcefieldTrapped = false;
        npc.forcefieldShieldHp = 0;
        npc.forcefieldShieldMaxHp = 0;
        npc.headacheTimer = 0;
        npc.externalControl = false;
        npc.localExternalOwned = false;
        npc.robotFlying = false;
        npc.syncTargetPlayerId = null;
        npc.pushSlideVel.set(0, 0, 0);
        npc.syncTargetPos.set(st.x, st.y, st.z);
        npc.syncTargetVel.set(st.vx, st.vy, st.vz);
        npc.hasServerSync = true;
        if (!npc.ragdoll.active && prevHp > 0) {
          this._knockVec.set(st.vx, st.vy, st.vz);
          npc.ragdollTimer = 2.0;
          npc.ragdollPushOnly = false;
          npc.ragdoll.trigger(npc.position, this._zeroVec, npc.facingYaw, this._knockVec);
        }
        continue;
      }

      const respawned = prevHp <= 0 && st.alive;
      if (respawned) {
        npc.ragdoll.reset();
        npc.ragdollTimer = 0;
        npc.ragdollPushOnly = false;
        npc.pushSlideVel.set(0, 0, 0);
        npc.syncTargetVel.set(0, 0, 0);
        npc.position.set(st.x, st.y, st.z);
        npc.facingYaw = st.yaw;
        npc.trailHp = st.maxHp;
        npc.rig.root.position.copy(npc.position);
        npc.rig.root.rotation.set(0, npc.facingYaw, 0);
        npc.animator.reset(npc.rig, npc.archetype);
      }

      npc.rig.root.visible = true;
      npc.rig.setEyesClosed(false);
      npc.syncTargetPos.set(st.x, st.y, st.z);
      npc.syncTargetVel.set(st.vx, st.vy, st.vz);
      npc.syncTargetYaw = st.yaw;
      npc.syncMoving = Math.hypot(st.vx, st.vz) > 0.22;
      npc.syncTargetPlayerId = st.targetPlayerId;
      npc.hasServerSync = true;

      if (npc.position.distanceToSquared(npc.syncTargetPos) > 36) {
        npc.position.copy(npc.syncTargetPos);
      }

      npc.burningTimer = st.burning ? Math.max(npc.burningTimer, 0.25) : 0;
      npc.headacheTimer = st.headache ? Math.max(npc.headacheTimer, 0.25) : 0;
      npc.painRestricted = st.painRestricted;
      npc.paralyzed = st.paralyzed;
      npc.clonesRestricted = st.clonesRestricted;
      npc.agathaDrainVictim = st.agathaDrainVictim;
      npc.forcefieldTrapped = st.forcefieldTrapped;
      npc.forcefieldShieldHp = st.forcefieldShieldHp;
      npc.forcefieldShieldMaxHp = st.forcefieldShieldMaxHp;
      npc.robotFlying = st.flying;

      if (!npc.localExternalOwned) {
        npc.externalControl = st.externalControl;
        npc.externalHeadache = st.externalHeadache;
        npc.externalLimp = st.externalLimp;
        npc.externalVampireVictim = st.externalVampireVictim;
        npc.externalPitchX = st.externalPitchX;
        npc.externalMoving = st.externalMoving;
        npc.externalSprinting = st.externalSprinting;
        npc.externalGrounded = st.externalGrounded;
        npc.externalVerticalVel = st.externalVerticalVel;
        if (!st.externalControl) {
          npc.rig.root.rotation.x = 0;
        }
      }

      if (st.ragdoll) {
        npc.ragdollTimer = Math.max(npc.ragdollTimer, 0.25);
        if (!npc.ragdoll.active) {
          this._knockVec.set(st.vx, st.vy, st.vz);
          npc.ragdollPushOnly = false;
          npc.ragdoll.trigger(npc.position, this._zeroVec, npc.facingYaw, this._knockVec);
        }
      } else if (npc.ragdoll.active && !npc.localExternalOwned) {
        npc.ragdollTimer = 0;
        npc.ragdollPushOnly = false;
        npc.ragdoll.reset();
        npc.position.copy(npc.syncTargetPos);
        npc.facingYaw = st.yaw;
        npc.rig.root.position.copy(npc.position);
        npc.rig.root.rotation.set(0, npc.facingYaw, 0);
        npc.animator.reset(npc.rig, npc.archetype);
      }
    }

    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const npc = this.npcs[i];
      if (!npc.autoRespawn && !syncedIds.has(npc.id)) {
        this.group.remove(npc.rig.root);
        this.group.remove(npc.burnSprite);
        npc.rig.dispose();
        (npc.burnSprite.material as THREE.Material).dispose();
        this.npcById.delete(npc.id);
        this.npcs.splice(i, 1);
        if (this.selectedTargetId === npc.id) {
          this.selectedTargetId = null;
        }
      }
    }
  }

  public applyRemoteNpcVfx(vfx: NpcVfxEvent): void {
    const npc = this.npcById.get(vfx.npcId);
    if (!npc || !npc.rig.root.visible || npc.hp <= 0) return;
    if (vfx.kind === 'pistol' || vfx.kind === 'robot-laser') {
      npc.animator.triggerCast('npc-pistol-shoot', 0.28);
      if (vfx.kind === 'pistol') npc.muzzleFlashTimer = 0.08;
      this._muzzlePos.set(vfx.originX, vfx.originY, vfx.originZ);
      this._dirVec.set(
        vfx.targetX - vfx.originX,
        vfx.targetY - vfx.originY,
        vfx.targetZ - vfx.originZ,
      );
      if (this._dirVec.lengthSq() < 1e-4) {
        this._dirVec.set(-Math.sin(npc.facingYaw), 0, -Math.cos(npc.facingYaw));
      } else {
        this._dirVec.normalize();
      }
      const isRed = vfx.kind === 'robot-laser';
      let bullet = this.bulletPool.pop();
      if (!bullet) {
        const mesh = new THREE.Mesh(
          this.bulletGeo,
          isRed ? this.redBulletMat : this.bulletMat,
        );
        mesh.scale.set(0.75, 0.75, 2.6);
        this.group.add(mesh);
        bullet = {
          mesh,
          pos: new THREE.Vector3(),
          vel: new THREE.Vector3(),
          life: 1.0,
          damage: 0,
          attackerId: npc.id,
          targetType: 'player',
        };
      }
      bullet.mesh.material = isRed ? this.redBulletMat : this.bulletMat;
      bullet.mesh.visible = true;
      bullet.mesh.position.copy(this._muzzlePos);
      bullet.mesh.lookAt(vfx.targetX, vfx.targetY, vfx.targetZ);
      bullet.pos.copy(this._muzzlePos);
      bullet.vel.copy(this._dirVec).multiplyScalar(34.0);
      bullet.life = 1.2;
      bullet.damage = 0;
      bullet.attackerId = npc.id;
      bullet.targetType = 'player';
      this.bullets.push(bullet);
    } else if (vfx.kind === 'punch') {
      const hand = npc.punchNextHand;
      npc.punchNextHand = hand === 'right' ? 'left' : 'right';
      npc.animator.triggerCast(
        hand === 'right' ? 'npc-punch-right' : 'npc-punch-left',
        0.42,
      );
    }
  }

  public update(
    dt: number,
    camera: THREE.PerspectiveCamera,
    playerPos: THREE.Vector3,
    reticleNdcX: number,
    reticleNdcY: number,
    viewportWidth: number,
    viewportHeight: number,
    onBurnTick?: () => void,
    onEliminated?: (events: NpcEliminationEvent[]) => void,
    playerTargetable = true,
    onPlayerHit?: (
      damage: number,
      kind: 'pistol' | 'punch',
      hitDir: THREE.Vector3,
      attackerId: string,
    ) => void,
    astralBodyPos: THREE.Vector3 | null = null,
    onAstralBodyHit?: (damage: number, attackerId: string) => void,
    onPistolShot?: (origin: THREE.Vector3) => void,
    maxReticleDist = 0.34,
    onSurfaceImpact?: (pos: THREE.Vector3, speed: number) => void,
  ): NpcHudSnapshot[] {
    if (this.npcsRemoved) {
      this.cachedSnapshots.length = 0;
      this.contactShadowMesh.count = 0;
      return this.cachedSnapshots;
    }
    const safeDt = Math.min(dt, 0.05);
    this.animTime += safeDt;
    const maxBound = getActiveWorldMaxBound() - 0.85;

    // Resolve active player target (physical astral body decoy OR live player)
    const activeTargetPos = astralBodyPos ?? playerPos;
    const activeTargetType: 'player' | 'astral-body' = astralBodyPos
      ? 'astral-body'
      : 'player';
    const hasValidTarget = Boolean(astralBodyPos || playerTargetable);

    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const npc = this.npcs[i];
      // 1. Burning DoT ticks + visual aura
      if (!this.multiplayerControlled && npc.hp > 0 && npc.burningTimer > 0) {
        npc.burningTimer = Math.max(0, npc.burningTimer - safeDt);
        npc.burnTickAccum += safeDt;
        if (npc.burnTickAccum >= 1.0) {
          npc.burnTickAccum -= 1.0;
          const dir = this._fwd.set(0, 0, -1);
          if (
            this.applyDamage(npc.id, npc.burnDps, dir, 0, undefined, {
              noAggro: true,
            })
          ) {
            onBurnTick?.();
          }
        }
      }

      if (npc.hp > 0 && npc.burningTimer > 0) {
        npc.burnSprite.visible = true;
        const flicker = 0.88 + Math.sin(this.animTime * 16 + npc.spawnPos.x) * 0.14;
        npc.burnSprite.position.set(
          npc.position.x,
          npc.position.y + (npc.ragdoll.active ? 0.35 : 0.95),
          npc.position.z,
        );
        npc.burnSprite.scale.set(1.05 * flicker, 1.38 * flicker, 1);
        (npc.burnSprite.material as THREE.SpriteMaterial).opacity =
          Math.min(1, npc.burningTimer * 1.4) * 0.72;
      } else {
        npc.burnSprite.visible = false;
      }

      if (npc.hitFlashTimer > 0) {
        npc.hitFlashTimer = Math.max(0, npc.hitFlashTimer - safeDt);
        npc.rig.setHitFlash(npc.hitFlashTimer / 0.14);
      } else {
        npc.rig.setHitFlash(0);
      }

      if (npc.muzzleFlashTimer > 0) {
        npc.muzzleFlashTimer = Math.max(0, npc.muzzleFlashTimer - safeDt);
        npc.rig.setNpcMuzzleFlash(npc.muzzleFlashTimer / 0.08);
      } else {
        npc.rig.setNpcMuzzleFlash(0);
      }

      if (npc.trailHoldTimer > 0) {
        npc.trailHoldTimer = Math.max(0, npc.trailHoldTimer - safeDt);
      } else if (npc.trailHp > npc.hp) {
        npc.trailHp = Math.max(npc.hp, npc.trailHp - 72 * safeDt);
      } else {
        npc.trailHp = npc.hp;
      }

      if (npc.hp <= 0) {
        npc.rig.setEyesClosed(true);
        if (npc.ragdoll.active) {
          const pelvisPos = npc.ragdoll.update(safeDt);
          if (this.multiplayerControlled && npc.hasServerSync) {
            npc.ragdoll.reconcilePosition(npc.syncTargetPos, 7.0, safeDt);
          }
          const impact = npc.ragdoll.consumeSurfaceImpact();
          if (impact) onSurfaceImpact?.(impact.pos, impact.speed);
          npc.position.set(
            pelvisPos.x,
            getGroundSurfaceY(pelvisPos.x, pelvisPos.z, npc.position.y + 0.5),
            pelvisPos.z,
          );
        }
        if (!this.multiplayerControlled) {
          npc.respawnTimer -= safeDt;
          if (npc.respawnTimer <= 0) {
            if (!npc.autoRespawn) {
              this.group.remove(npc.rig.root);
              this.group.remove(npc.burnSprite);
              npc.rig.dispose();
              (npc.burnSprite.material as THREE.Material).dispose();
              this.npcById.delete(npc.id);
              this.npcs.splice(i, 1);
              if (this.selectedTargetId === npc.id) {
                this.selectedTargetId = null;
              }
              continue;
            }

            npc.ragdoll.reset();
            npc.pushSlideVel.set(0, 0, 0);
            npc.syncTargetVel.set(0, 0, 0);
            npc.position.copy(npc.spawnPos);
            npc.patrolTarget.copy(npc.spawnPos);
            npc.facingYaw = npc.spawnYaw;
            npc.rig.root.position.copy(npc.spawnPos);
            npc.rig.root.rotation.set(0, npc.spawnYaw, 0);

            npc.hp = npc.maxHp;
            npc.trailHp = npc.maxHp;
            npc.ragdollTimer = 0;
            npc.ragdollPushOnly = false;
            npc.burningTimer = 0;
            npc.burnTickAccum = 0;
            npc.painRestricted = false;
            npc.paralyzed = false;
            npc.paralysisImmune = false;
            npc.mindControlImmune = false;
            npc.clonesRestricted = false;
            npc.agathaDrainVictim = false;
            npc.forcefieldShieldHp = 0;
            npc.forcefieldShieldMaxHp = 0;
            npc.forcefieldTrapped = false;
            npc.forcefieldAbilitiesLocked = false;
            npc.forcefieldExternalImmune = false;
            npc.rig.setWhiteOutline(false);
            npc.externalControl = false;
            npc.externalHeadache = false;
            npc.externalLimp = false;
            npc.externalVampireVictim = false;
            npc.externalPitchX = 0;
            npc.verticalVelocity = 0;
            npc.robotFlying = false;
            npc.robotFlightTimer = 1.2 + Math.random() * 1.4;
            npc.headacheTimer = 0;
            npc.rewardClaimed = false;
            npc.aggroTargetId = null;
            npc.attackCooldown = 0.5;
            npc.attackPendingHit = false;
            npc.animator.reset(npc.rig, npc.archetype);
          }
        }
      } else if (npc.ragdoll.active) {
        npc.rig.setEyesClosed(true);
        npc.animator.setNpcPistolAim(false);
        const pelvisPos = npc.ragdoll.update(safeDt);
        if (this.multiplayerControlled && npc.hasServerSync) {
          npc.ragdoll.reconcilePosition(npc.syncTargetPos, 10.5, safeDt);
        }
        const impact = npc.ragdoll.consumeSurfaceImpact();
        if (impact) onSurfaceImpact?.(impact.pos, impact.speed);
        npc.position.set(
          pelvisPos.x,
          getGroundSurfaceY(pelvisPos.x, pelvisPos.z, npc.position.y + 0.5),
          pelvisPos.z,
        );
        npc.verticalVelocity = 0;
        npc.robotFlying = false;
        npc.ragdollTimer -= safeDt;
        if (!this.multiplayerControlled && (npc.ragdollTimer <= 0 || (npc.ragdollPushOnly && npc.ragdoll.isPushComplete()))) {
          npc.ragdollTimer = 0;
          npc.ragdollPushOnly = false;
          npc.ragdoll.reset();
          npc.rig.root.position.copy(npc.position);
          npc.rig.root.rotation.set(0, npc.facingYaw, 0);
          npc.animator.reset(npc.rig, npc.archetype);
        }
      } else if (this.multiplayerControlled) {
        if (!npc.localExternalOwned && npc.hasServerSync) {
          const posAlpha = 1 - Math.exp(-16 * safeDt);
          npc.position.lerp(npc.syncTargetPos, posAlpha);
          npc.facingYaw = dampAngle(npc.facingYaw, npc.syncTargetYaw, 14, safeDt);
          if (npc.pushSlideVel.lengthSq() > 0.01) {
            npc.position.x = THREE.MathUtils.clamp(npc.position.x + npc.pushSlideVel.x * safeDt, -maxBound, maxBound);
            npc.position.z = THREE.MathUtils.clamp(npc.position.z + npc.pushSlideVel.z * safeDt, -maxBound, maxBound);
            if (!npc.robotFlying) resolveHorizontalObstaclePush(npc.position, 0.44);
            npc.pushSlideVel.multiplyScalar(Math.exp(-13 * safeDt));
            if (npc.pushSlideVel.lengthSq() < 0.02) npc.pushSlideVel.set(0, 0, 0);
          }
        }
        const headacheActive = npc.headacheTimer > 0 || npc.externalHeadache;
        npc.animator.setHeadache(headacheActive);
        npc.animator.setAstralLimp(npc.externalLimp);
        npc.animator.setAgathaDrainVictim(npc.agathaDrainVictim);
        npc.animator.setVampireVictim(npc.externalVampireVictim);
        const restricted =
          npc.painRestricted ||
          npc.paralyzed ||
          npc.externalControl ||
          headacheActive ||
          npc.externalLimp ||
          npc.agathaDrainVictim ||
          npc.externalVampireVictim ||
          npc.forcefieldTrapped;
        const aimPistol =
          !restricted &&
          (npc.category === 'bandit' || npc.category === 'robot') &&
          Boolean(npc.syncTargetPlayerId);
        npc.animator.setNpcPistolAim(aimPistol);
        const shouldShake =
          npc.painRestricted || (headacheActive && !npc.paralyzed);
        const shakeX = shouldShake ? Math.sin(this.animTime * 42) * 0.032 : 0;
        const shakeZ = shouldShake ? Math.cos(this.animTime * 37) * 0.032 : 0;
        npc.rig.root.position.set(
          npc.position.x + shakeX,
          npc.position.y,
          npc.position.z + shakeZ,
        );
        npc.rig.root.rotation.x = npc.externalPitchX;
        npc.rig.root.rotation.y = npc.facingYaw;
        const animDt =
          headacheActive ||
          npc.externalControl ||
          npc.externalLimp ||
          npc.agathaDrainVictim ||
          npc.externalVampireVictim
            ? safeDt
            : npc.paralyzed
              ? 0
              : restricted
                ? safeDt * 0.15
                : safeDt;
        let animMotion = npc.robotFlying
          ? this.flyMotion
          : npc.syncMoving
            ? this.walkMotion
            : this.idleMotion;
        if (npc.externalControl) {
          this._extMotion.localForward = npc.externalMoving
            ? npc.externalSprinting
              ? 1.08
              : 0.72
            : 0;
          this._extMotion.localRight = 0;
          this._extMotion.grounded = npc.externalGrounded;
          this._extMotion.verticalVelocity = npc.externalVerticalVel;
          this._extMotion.sprinting = npc.externalMoving && npc.externalSprinting;
          animMotion = this._extMotion;
        }
        npc.animator.update(animDt, animMotion);
      } else {
        const groundSurfaceY = getGroundSurfaceY(
          npc.position.x,
          npc.position.z,
          npc.position.y + 0.85,
        );

        // Gravity pull & push slide glide for NPCs
        if (!npc.externalControl && npc.pushSlideVel.lengthSq() > 0.01) {
          npc.position.x = THREE.MathUtils.clamp(
            npc.position.x + npc.pushSlideVel.x * safeDt,
            -maxBound,
            maxBound,
          );
          npc.position.z = THREE.MathUtils.clamp(
            npc.position.z + npc.pushSlideVel.z * safeDt,
            -maxBound,
            maxBound,
          );
          if (!npc.robotFlying) {
            resolveHorizontalObstaclePush(npc.position, 0.44);
          }
          npc.pushSlideVel.multiplyScalar(Math.exp(-10.5 * safeDt));
          if (npc.pushSlideVel.lengthSq() < 0.02) {
            npc.pushSlideVel.set(0, 0, 0);
          }
        }
        if (!npc.externalControl && !npc.robotFlying) {
          if (npc.position.y > groundSurfaceY + 0.02 || npc.verticalVelocity > 0.05) {
            npc.verticalVelocity -= 24 * safeDt;
            npc.position.y += npc.verticalVelocity * safeDt;
            if (npc.position.y <= groundSurfaceY) {
              npc.position.y = groundSurfaceY;
              npc.verticalVelocity = 0;
            }
          } else {
            npc.position.y = groundSurfaceY;
            npc.verticalVelocity = 0;
          }
        }
        if (npc.paralyzed && !npc.externalControl) {
          npc.attackPendingHit = false;
          npc.robotFlying = false;
          npc.animator.setNpcPistolAim(false);
          npc.rig.root.position.copy(npc.position);
          npc.rig.root.rotation.y = npc.facingYaw;
        } else {
          if (npc.headacheTimer > 0) {
            npc.headacheTimer = Math.max(0, npc.headacheTimer - safeDt);
          }
          if (npc.attackCooldown > 0) {
            npc.attackCooldown = Math.max(0, npc.attackCooldown - safeDt);
          }
          npc.strafeSwitchTimer -= safeDt;
          if (npc.strafeSwitchTimer <= 0) {
            npc.strafeDir = -npc.strafeDir;
            npc.strafeSwitchTimer = 1.6 + Math.random() * 1.4;
          }

          const headacheActive = npc.headacheTimer > 0 || npc.externalHeadache;
          npc.animator.setHeadache(headacheActive);
          npc.animator.setAstralLimp(npc.externalLimp);
          npc.animator.setAgathaDrainVictim(npc.agathaDrainVictim);
          npc.animator.setVampireVictim(npc.externalVampireVictim);
          const restricted =
            npc.painRestricted ||
            npc.paralyzed ||
            npc.externalControl ||
            headacheActive ||
            npc.externalLimp ||
            npc.agathaDrainVictim ||
            npc.externalVampireVictim ||
            npc.forcefieldTrapped;

          let moving = false;
          let aimPistol = false;

          if (!restricted) {
            if (npc.category === 'basic') {
              moving = false;
            } else if (npc.category === 'robot') {
              const clonesSlowScale = npc.clonesRestricted ? 0.32 : 1;
              const dxTarget = activeTargetPos.x - npc.position.x;
              const dzTarget = activeTargetPos.z - npc.position.z;
              const distTarget = Math.hypot(dxTarget, dzTarget);

              if (!hasValidTarget) {
                npc.aggroTargetId = null;
              }

              if (
                this.testAiEnabled &&
                npc.aggroTargetId === 'player' &&
                hasValidTarget
              ) {
                const targetYaw = Math.atan2(-dxTarget, -dzTarget);
                npc.facingYaw = dampAngle(npc.facingYaw, targetYaw, 12, safeDt);

                // Intelligent combat flight toggle & hover height
                npc.robotFlightTimer -= safeDt;
                if (npc.robotFlightTimer <= 0) {
                  npc.robotFlying = !npc.robotFlying;
                  npc.robotTargetHeight = 1.9 + Math.random() * 0.8;
                  npc.robotFlightTimer = npc.robotFlying
                    ? 3.8 + Math.random() * 2.4
                    : 2.8 + Math.random() * 2.0;
                }
                if (activeTargetPos.y > groundSurfaceY + 1.4 && !npc.robotFlying) {
                  npc.robotFlying = true;
                  npc.robotFlightTimer = 4.0;
                }

                if (npc.robotFlying) {
                  const targetHoverY = Math.max(
                    groundSurfaceY + npc.robotTargetHeight,
                    Math.min(7.5, activeTargetPos.y + 1.15),
                  );
                  npc.position.y = THREE.MathUtils.lerp(
                    npc.position.y,
                    targetHoverY,
                    1 - Math.exp(-5.0 * safeDt),
                  );
                  npc.verticalVelocity = 0;
                }

                const losClear = hasLineOfSight(
                  npc.position.x,
                  npc.position.y + 1.35,
                  npc.position.z,
                  activeTargetPos.x,
                  activeTargetPos.y + 1.05,
                  activeTargetPos.z,
                );
                const idealMin = 6.5;
                const idealMax = 15.0;
                const speedScale = npc.robotFlying ? 1.18 : 1.0;

                if (!losClear || distTarget > idealMax) {
                  const moveX = distTarget > 0.01 ? dxTarget / distTarget : 0;
                  const moveZ = distTarget > 0.01 ? dzTarget / distTarget : -1;
                  const strafeWeight = losClear ? 0.25 * npc.strafeDir : 0.82 * npc.strafeDir;
                  const dirX = moveX + -moveZ * strafeWeight;
                  const dirZ = moveZ + moveX * strafeWeight;
                  const dLen = Math.hypot(dirX, dirZ) || 1;
                  const step = npc.moveSpeed * speedScale * clonesSlowScale * safeDt;
                  npc.position.x = THREE.MathUtils.clamp(
                    npc.position.x + (dirX / dLen) * step,
                    -maxBound,
                    maxBound,
                  );
                  npc.position.z = THREE.MathUtils.clamp(
                    npc.position.z + (dirZ / dLen) * step,
                    -maxBound,
                    maxBound,
                  );
                  if (!npc.robotFlying) {
                    resolveHorizontalObstaclePush(npc.position, 0.44);
                  }
                  moving = true;
                } else if (distTarget < idealMin) {
                  const moveX = distTarget > 0.01 ? dxTarget / distTarget : 0;
                  const moveZ = distTarget > 0.01 ? dzTarget / distTarget : -1;
                  const step = npc.moveSpeed * 0.78 * speedScale * clonesSlowScale * safeDt;
                  npc.position.x = THREE.MathUtils.clamp(
                    npc.position.x + (-moveX * 0.72 + -moveZ * 0.6 * npc.strafeDir) * step,
                    -maxBound,
                    maxBound,
                  );
                  npc.position.z = THREE.MathUtils.clamp(
                    npc.position.z + (-moveZ * 0.72 + moveX * 0.6 * npc.strafeDir) * step,
                    -maxBound,
                    maxBound,
                  );
                  if (!npc.robotFlying) {
                    resolveHorizontalObstaclePush(npc.position, 0.44);
                  }
                  moving = true;
                } else {
                  // Tactical strafing at optimal combat distance
                  const moveX = distTarget > 0.01 ? dxTarget / distTarget : 0;
                  const moveZ = distTarget > 0.01 ? dzTarget / distTarget : -1;
                  const step = npc.moveSpeed * 0.65 * speedScale * clonesSlowScale * safeDt;
                  npc.position.x = THREE.MathUtils.clamp(
                    npc.position.x + -moveZ * npc.strafeDir * step,
                    -maxBound,
                    maxBound,
                  );
                  npc.position.z = THREE.MathUtils.clamp(
                    npc.position.z + moveX * npc.strafeDir * step,
                    -maxBound,
                    maxBound,
                  );
                  if (!npc.robotFlying) {
                    resolveHorizontalObstaclePush(npc.position, 0.44);
                  }
                  moving = true;
                }

                aimPistol = !npc.forcefieldAbilitiesLocked;
                if (
                  losClear &&
                  distTarget <= 28.0 &&
                  !npc.clonesRestricted &&
                  !npc.forcefieldAbilitiesLocked &&
                  npc.attackCooldown <= 0
                ) {
                  npc.animator.triggerCast('npc-pistol-shoot', 0.28);
                  npc.attackCooldown = 1.05 + Math.random() * 0.25;
                  this.fireBanditPistol(npc, activeTargetPos, activeTargetType, {
                    redProjectile: true,
                  });
                  onPistolShot?.(npc.position);
                }
              } else if (this.testBotEnabled && npc.isMainRobot) {
                npc.robotFlying = false;
                npc.facingYaw = dampAngle(npc.facingYaw, npc.spawnYaw, 9, safeDt);
                aimPistol = !npc.forcefieldAbilitiesLocked;
                if (
                  !npc.clonesRestricted &&
                  !npc.forcefieldAbilitiesLocked &&
                  npc.attackCooldown <= 0
                ) {
                  npc.animator.triggerCast('npc-pistol-shoot', 0.28);
                  npc.attackCooldown = 1.18;
                  this.fireBanditPistol(npc, activeTargetPos, activeTargetType, {
                    straightForward: true,
                    redProjectile: true,
                  });
                  onPistolShot?.(npc.position);
                }
              } else {
                npc.robotFlying = false;
                if (npc.isMainRobot) {
                  npc.facingYaw = dampAngle(npc.facingYaw, npc.spawnYaw, 8, safeDt);
                }
                moving = false;
              }
            } else {
              const clonesSlowScale = npc.clonesRestricted ? 0.32 : 1;
              const dxTarget = activeTargetPos.x - npc.position.x;
              const dzTarget = activeTargetPos.z - npc.position.z;
              const distTarget = Math.hypot(dxTarget, dzTarget);
              const distTargetToZone = Math.hypot(
                activeTargetPos.x - npc.zoneCenter.x,
                activeTargetPos.z - npc.zoneCenter.z,
              );

              // Individual Aggression validation: clear if target invalid or escaped far beyond leash
              if (!hasValidTarget || distTargetToZone > ZONE_CHASE_LIMIT_M) {
                npc.aggroTargetId = null;
              }

              if (npc.aggroTargetId === 'player' && hasValidTarget) {
                const targetYaw = Math.atan2(-dxTarget, -dzTarget);
                npc.facingYaw = dampAngle(npc.facingYaw, targetYaw, 11, safeDt);

                if (npc.category === 'bandit') {
                  // Masked Pistol Bandit AI: maintain engagement distance, check pillar LOS, aim & fire
                  const losClear = hasLineOfSight(
                    npc.position.x,
                    npc.position.y + 1.35,
                    npc.position.z,
                    activeTargetPos.x,
                    activeTargetPos.y + 1.05,
                    activeTargetPos.z,
                  );
                  const idealMin = 6.2;
                  const idealMax = 14.5;

                  if (!losClear || distTarget > idealMax) {
                    const moveX =
                      distTarget > 0.01 ? dxTarget / distTarget : 0;
                    const moveZ =
                      distTarget > 0.01 ? dzTarget / distTarget : -1;
                    // If LOS is blocked by a pillar, mix in lateral strafe to walk around cover
                    const strafeWeight = losClear ? 0.15 : 0.78 * npc.strafeDir;
                    const dirX = moveX + -moveZ * strafeWeight;
                    const dirZ = moveZ + moveX * strafeWeight;
                    const dLen = Math.hypot(dirX, dirZ) || 1;
                    const step = npc.moveSpeed * clonesSlowScale * safeDt;
                    npc.position.x = THREE.MathUtils.clamp(
                      npc.position.x + (dirX / dLen) * step,
                      -maxBound,
                      maxBound,
                    );
                    npc.position.z = THREE.MathUtils.clamp(
                      npc.position.z + (dirZ / dLen) * step,
                      -maxBound,
                      maxBound,
                    );
                    resolveHorizontalObstaclePush(npc.position, 0.44);
                    moving = true;
                  } else if (distTarget < idealMin) {
                    // Light backpedal/strafe to keep pistol distance
                    const moveX = distTarget > 0.01 ? dxTarget / distTarget : 0;
                    const moveZ = distTarget > 0.01 ? dzTarget / distTarget : -1;
                    const step = npc.moveSpeed * 0.72 * clonesSlowScale * safeDt;
                    npc.position.x = THREE.MathUtils.clamp(
                      npc.position.x + (-moveX * 0.7 + -moveZ * 0.55 * npc.strafeDir) * step,
                      -maxBound,
                      maxBound,
                    );
                    npc.position.z = THREE.MathUtils.clamp(
                      npc.position.z + (-moveZ * 0.7 + moveX * 0.55 * npc.strafeDir) * step,
                      -maxBound,
                      maxBound,
                    );
                    resolveHorizontalObstaclePush(npc.position, 0.44);
                    moving = true;
                  }

                  aimPistol = !npc.forcefieldAbilitiesLocked;
                  if (
                    losClear &&
                    distTarget <= 17.5 &&
                    !npc.clonesRestricted &&
                    !npc.forcefieldAbilitiesLocked &&
                    npc.attackCooldown <= 0
                  ) {
                    npc.animator.triggerCast('npc-pistol-shoot', 0.28);
                    npc.muzzleFlashTimer = 0.08;
                    npc.attackCooldown = 1.28 + Math.random() * 0.25;
                    this.fireBanditPistol(npc, activeTargetPos, activeTargetType);
                    onPistolShot?.(npc.position);
                  }
                } else {
                  // Prisoner AI: close-range punches only
                  const attackRange = 1.55;
                  const strikeReach = 2.15;

                  if (npc.clonesRestricted || npc.forcefieldAbilitiesLocked) {
                    npc.attackPendingHit = false;
                  } else if (npc.attackPendingHit) {
                    npc.attackHitDelay -= safeDt;
                    if (npc.attackHitDelay <= 0) {
                      npc.attackPendingHit = false;
                      if (
                        distTarget <= strikeReach &&
                        Math.abs(activeTargetPos.y - npc.position.y) <= 2.1
                      ) {
                        this._hitDir.set(dxTarget, 0, dzTarget);
                        if (this._hitDir.lengthSq() > 1e-4) this._hitDir.normalize();
                        else this._hitDir.set(0, 0, -1);

                        if (npc.pendingTargetType === 'astral-body' && astralBodyPos) {
                          onAstralBodyHit?.(npc.attackDamage, npc.id);
                        } else {
                          onPlayerHit?.(npc.attackDamage, 'punch', this._hitDir, npc.id);
                        }
                      }
                    }
                  }

                  if (distTarget > attackRange) {
                    const stepDist = Math.min(
                      npc.moveSpeed * clonesSlowScale * safeDt,
                      distTarget - attackRange * 0.85,
                    );
                    if (stepDist > 0.001 && distTarget > 0.01) {
                      npc.position.x = THREE.MathUtils.clamp(
                        npc.position.x + (dxTarget / distTarget) * stepDist,
                        -maxBound,
                        maxBound,
                      );
                      npc.position.z = THREE.MathUtils.clamp(
                        npc.position.z + (dzTarget / distTarget) * stepDist,
                        -maxBound,
                        maxBound,
                      );
                      resolveHorizontalObstaclePush(npc.position, 0.44);
                      moving = true;
                    }
                  } else if (
                    !npc.clonesRestricted &&
                    !npc.forcefieldAbilitiesLocked &&
                    npc.attackCooldown <= 0 &&
                    !npc.attackPendingHit &&
                    activeTargetPos.y < 2.2
                  ) {
                    const hand = npc.punchNextHand;
                    npc.punchNextHand = hand === 'right' ? 'left' : 'right';
                    npc.animator.triggerCast(
                      hand === 'right' ? 'npc-punch-right' : 'npc-punch-left',
                      0.42,
                    );
                    npc.attackCooldown = 1.05;
                    npc.attackPendingHit = true;
                    npc.attackHitDelay = 0.18;
                    npc.pendingTargetType = activeTargetType;
                  }
                }
              } else {
                // Peaceful zone patrol while neutral
                npc.attackPendingHit = false;
                const pdx = npc.patrolTarget.x - npc.position.x;
                const pdz = npc.patrolTarget.z - npc.position.z;
                const pDist = Math.hypot(pdx, pdz);
                if (pDist < 0.45) {
                  npc.patrolPause -= safeDt;
                  if (npc.patrolPause <= 0) {
                    this.pickPatrolTarget(npc);
                  }
                } else {
                  const patrolSpeed = npc.moveSpeed * 0.48 * clonesSlowScale;
                  const step = Math.min(patrolSpeed * safeDt, pDist);
                  npc.position.x = THREE.MathUtils.clamp(
                    npc.position.x + (pdx / pDist) * step,
                    -maxBound,
                    maxBound,
                  );
                  npc.position.z = THREE.MathUtils.clamp(
                    npc.position.z + (pdz / pDist) * step,
                    -maxBound,
                    maxBound,
                  );
                  resolveHorizontalObstaclePush(npc.position, 0.44);
                  const patrolYaw = Math.atan2(-pdx, -pdz);
                  npc.facingYaw = dampAngle(npc.facingYaw, patrolYaw, 6, safeDt);
                  moving = true;
                }
              }
            }
          } else {
            npc.attackPendingHit = false;
            npc.robotFlying = false;
          }

          npc.animator.setNpcPistolAim(
            aimPistol && (npc.category === 'bandit' || npc.category === 'robot'),
          );

          const shouldShake =
            npc.painRestricted || (headacheActive && !npc.paralyzed);
          const shakeX = shouldShake ? Math.sin(this.animTime * 42) * 0.032 : 0;
          const shakeZ = shouldShake ? Math.cos(this.animTime * 37) * 0.032 : 0;
          npc.rig.root.position.set(
            npc.position.x + shakeX,
            npc.position.y,
            npc.position.z + shakeZ,
          );
          npc.rig.root.rotation.x = npc.externalPitchX;
          npc.rig.root.rotation.y = npc.facingYaw;
          const animDt =
            headacheActive ||
            npc.externalControl ||
            npc.externalLimp ||
            npc.agathaDrainVictim ||
            npc.externalVampireVictim
              ? safeDt
              : npc.paralyzed
                ? 0
                : restricted
                  ? safeDt * 0.15
                  : safeDt;
          let animMotion = npc.robotFlying
            ? this.flyMotion
            : moving
              ? this.walkMotion
              : this.idleMotion;
          if (npc.externalControl) {
            this._extMotion.localForward = npc.externalMoving
              ? npc.externalSprinting
                ? 1.08
                : 0.72
              : 0;
            this._extMotion.localRight = 0;
            this._extMotion.grounded = npc.externalGrounded;
            this._extMotion.verticalVelocity = npc.externalVerticalVel;
            this._extMotion.sprinting = npc.externalMoving && npc.externalSprinting;
            animMotion = this._extMotion;
          }
          npc.animator.update(animDt, animMotion);
        }
      }

      const dd = npc.damageDisplay;
      if (dd.active) {
        if (dd.popTimer > 0) {
          dd.popTimer = Math.max(0, dd.popTimer - safeDt);
        }
        dd.idleTimer += safeDt;
        if (dd.idleTimer >= DAMAGE_AGGREGATE_HOLD_SEC + DAMAGE_FADE_DURATION_SEC) {
          dd.active = false;
          dd.total = 0;
        }
      }
    }

    // Update flying Bandit pistol projectiles with pillar & target collision
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.life -= safeDt;
      this._bulletNext.copy(b.pos).addScaledVector(b.vel, safeDt);

      // Blocked by arena pillars
      if (
        !hasLineOfSight(
          b.pos.x,
          b.pos.y,
          b.pos.z,
          this._bulletNext.x,
          this._bulletNext.y,
          this._bulletNext.z,
        )
      ) {
        b.mesh.visible = false;
        this.bulletPool.push(b);
        this.bullets.splice(i, 1);
        continue;
      }

      b.pos.copy(this._bulletNext);
      b.mesh.position.copy(b.pos);

      const checkPos =
        b.targetType === 'astral-body' && astralBodyPos
          ? astralBodyPos
          : playerTargetable
            ? playerPos
            : null;
      if (checkPos && !this.multiplayerControlled && b.damage > 0) {
        const dx = checkPos.x - b.pos.x;
        const dy = checkPos.y + 1.0 - b.pos.y;
        const dz = checkPos.z - b.pos.z;
        if (dx * dx + dz * dz < 0.52 * 0.52 && Math.abs(dy) < 1.1) {
          if (b.targetType === 'astral-body' && astralBodyPos) {
            onAstralBodyHit?.(b.damage, b.attackerId);
          } else {
            this._hitDir.copy(b.vel).setY(0);
            if (this._hitDir.lengthSq() > 1e-4) this._hitDir.normalize();
            else this._hitDir.set(0, 0, -1);
            onPlayerHit?.(b.damage, 'pistol', this._hitDir, b.attackerId);
          }
          b.mesh.visible = false;
          this.bulletPool.push(b);
          this.bullets.splice(i, 1);
          continue;
        }
      }

      if (b.life <= 0 || b.pos.y < 0.02) {
        b.mesh.visible = false;
        this.bulletPool.push(b);
        this.bullets.splice(i, 1);
      }
    }

    // Soft separation between active upright moving NPCs
    for (let i = 0; i < this.npcs.length; i++) {
      const a = this.npcs[i];
      if (
        a.hp <= 0 ||
        a.ragdoll.active ||
        a.category === 'basic' ||
        a.paralyzed ||
        a.externalControl
      ) {
        continue;
      }
      for (let j = i + 1; j < this.npcs.length; j++) {
        const b = this.npcs[j];
        if (b.hp <= 0 || b.ragdoll.active || b.paralyzed || b.externalControl) {
          continue;
        }
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const distSq = dx * dx + dz * dz;
        const minSep = 1.15;
        if (distSq > 1e-5 && distSq < minSep * minSep) {
          const dist = Math.sqrt(distSq);
          const push = (minSep - dist) * 0.45;
          const nx = dx / dist;
          const nz = dz / dist;
          a.position.x = THREE.MathUtils.clamp(a.position.x - nx * push, -maxBound, maxBound);
          a.position.z = THREE.MathUtils.clamp(a.position.z - nz * push, -maxBound, maxBound);
          if (b.category !== 'basic') {
            b.position.x = THREE.MathUtils.clamp(b.position.x + nx * push, -maxBound, maxBound);
            b.position.z = THREE.MathUtils.clamp(b.position.z + nz * push, -maxBound, maxBound);
          }
        }
      }
    }

    // Flush single-claim coin elimination events projected to current camera viewport
    if (this.pendingEliminations.length > 0) {
      this.elimEvents.length = 0;
      for (let i = 0; i < this.pendingEliminations.length; i++) {
        const ev = this.pendingEliminations[i];
        this._proj.copy(ev.worldPos).project(camera);
        const screenX = THREE.MathUtils.clamp(
          (this._proj.x * 0.5 + 0.5) * viewportWidth,
          36,
          viewportWidth - 36,
        );
        const screenY = THREE.MathUtils.clamp(
          (-this._proj.y * 0.5 + 0.5) * viewportHeight,
          56,
          viewportHeight - 56,
        );
        this.elimEvents.push({
          id: ev.id,
          coins: ev.coins,
          screenX,
          screenY,
        });
      }
      this.pendingEliminations.length = 0;
      onEliminated?.(this.elimEvents);
    }

    let bestId: string | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (npc.hp <= 0) continue;

      const distToPlayer = this._toNpc
        .copy(npc.position)
        .sub(playerPos)
        .length();
      if (distToPlayer > 28) continue;

      this._proj.set(npc.position.x, npc.position.y + 1.15, npc.position.z);
      this._proj.project(camera);

      if (this._proj.z < -1 || this._proj.z > 1) continue;

      const dx = this._proj.x - reticleNdcX;
      const dy = this._proj.y - reticleNdcY;
      const reticleDist = Math.hypot(dx, dy);

      if (reticleDist > maxReticleDist) continue;

      const stickyBonus = npc.id === this.selectedTargetId ? -0.045 : 0;
      const score = reticleDist + distToPlayer * 0.004 + stickyBonus;
      if (score < bestScore) {
        bestScore = score;
        bestId = npc.id;
      }
    }

    this.selectedTargetId = bestId;

    this.cachedSnapshots.length = 0;
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      const headHeight = npc.ragdoll.active ? 0.95 : 2.15;
      this._proj.set(npc.position.x, npc.position.y + headHeight, npc.position.z);
      this._proj.project(camera);

      const inFront = this._proj.z >= -1 && this._proj.z <= 1;
      const distToCam = camera.position.distanceTo(npc.position);
      const visible =
        inFront &&
        distToCam < 38 &&
        npc.hp > 0 &&
        Math.abs(this._proj.x) <= 1.08 &&
        Math.abs(this._proj.y) <= 1.08;

      const screenX = (this._proj.x * 0.5 + 0.5) * viewportWidth;
      const screenY = (-this._proj.y * 0.5 + 0.5) * viewportHeight;

      const dd = npc.damageDisplay;
      const popRatio = dd.popTimer / 0.22;
      const popScale = dd.popTimer > 0 ? 1 + Math.sin(popRatio * Math.PI) * 0.44 : 1;

      let fadeRatio = 1;
      let driftX = 0;
      if (dd.idleTimer > DAMAGE_AGGREGATE_HOLD_SEC) {
        const f = THREE.MathUtils.clamp(
          (dd.idleTimer - DAMAGE_AGGREGATE_HOLD_SEC) / DAMAGE_FADE_DURATION_SEC,
          0,
          1,
        );
        fadeRatio = 1 - f;
        driftX = dd.driftDir * f * 34;
      }

      const scale = THREE.MathUtils.clamp(
        6.8 / Math.max(distToCam, 6.8),
        0.44,
        1.0,
      );

      const snap = npc.hudSnapshot;
      snap.hp = npc.hp;
      snap.maxHp = npc.maxHp;
      snap.trailHp = npc.trailHp;
      snap.visible = visible || (dd.active && inFront);
      snap.screenX = screenX;
      snap.screenY = screenY;
      snap.scale = scale;
      snap.isTargeted = npc.id === this.selectedTargetId && visible;
      if (snap.shield) {
        const hasShield =
          visible && npc.forcefieldShieldHp > 0 && npc.forcefieldShieldMaxHp > 0;
        snap.shield.active = hasShield;
        snap.shield.hp = hasShield ? npc.forcefieldShieldHp : 0;
        snap.shield.maxHp = hasShield ? npc.forcefieldShieldMaxHp : 100;
        snap.shield.color = '#38BDF8';
        snap.shield.screenX = screenX;
        snap.shield.screenY = screenY;
      }
      snap.damageNumber.active = dd.active && inFront && distToCam < 38;
      snap.damageNumber.total = dd.total;
      snap.damageNumber.scale = popScale;
      snap.damageNumber.opacity = fadeRatio;
      snap.damageNumber.offsetX = dd.offsetX + driftX;
      snap.damageNumber.offsetY = dd.offsetY;
      this.cachedSnapshots.push(snap);
    }

    // Update instanced ground-contact shadows beneath visible upright/airborne NPCs
    let shadowIdx = 0;
    const maxShadows = 36;
    for (let i = 0; i < this.npcs.length && shadowIdx < maxShadows; i++) {
      const npc = this.npcs[i];
      if (!npc.rig.root.visible || npc.hp <= 0) continue;
      const gY = getGroundSurfaceY(npc.position.x, npc.position.z, npc.position.y + 0.5);
      const height = Math.max(0, npc.position.y - gY);
      if (height > 5.0) continue;
      const sc = Math.max(0.45, 1.0 - height * 0.14) * (npc.ragdoll.active ? 1.18 : 1.0);
      this._shadowPos.set(npc.position.x, gY + 0.014, npc.position.z);
      this._shadowScale.set(sc, 1, sc);
      this._shadowMat4.compose(this._shadowPos, this._shadowQuat, this._shadowScale);
      this.contactShadowMesh.setMatrixAt(shadowIdx++, this._shadowMat4);
    }
    this.contactShadowMesh.count = shadowIdx;
    this.contactShadowMesh.instanceMatrix.needsUpdate = true;

    return this.cachedSnapshots;
  }

  public resetAll(): void {
    this.selectedTargetId = null;
    this.pendingEliminations.length = 0;
    while (this.bullets.length > 0) {
      const b = this.bullets.pop();
      if (b) {
        b.mesh.visible = false;
        this.bulletPool.push(b);
      }
    }
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const npc = this.npcs[i];
      if (!npc.autoRespawn) {
        this.group.remove(npc.rig.root);
        this.group.remove(npc.burnSprite);
        npc.rig.dispose();
        (npc.burnSprite.material as THREE.Material).dispose();
        this.npcById.delete(npc.id);
        this.npcs.splice(i, 1);
        continue;
      }
      npc.ragdoll.reset();
      npc.position.copy(npc.spawnPos);
      npc.patrolTarget.copy(npc.spawnPos);
      npc.facingYaw = npc.spawnYaw;
      npc.rig.root.position.copy(npc.spawnPos);
      npc.rig.root.rotation.set(0, npc.spawnYaw, 0);

      npc.hp = npc.maxHp;
      npc.trailHp = npc.maxHp;
      npc.trailHoldTimer = 0;
      npc.ragdollTimer = 0;
      npc.hitFlashTimer = 0;
      npc.muzzleFlashTimer = 0;
      npc.respawnTimer = 0;
      npc.burningTimer = 0;
      npc.burnTickAccum = 0;
      npc.burnSprite.visible = false;
      npc.painRestricted = false;
      npc.paralyzed = false;
      npc.paralysisImmune = false;
      npc.mindControlImmune = false;
      npc.clonesRestricted = false;
      npc.agathaDrainVictim = false;
      npc.forcefieldShieldHp = 0;
      npc.forcefieldShieldMaxHp = 0;
      npc.forcefieldTrapped = false;
      npc.forcefieldAbilitiesLocked = false;
      npc.forcefieldExternalImmune = false;
      npc.rig.setWhiteOutline(false);
      npc.externalControl = false;
      npc.externalHeadache = false;
      npc.externalLimp = false;
      npc.externalVampireVictim = false;
      npc.externalPitchX = 0;
      npc.verticalVelocity = 0;
      npc.robotFlying = false;
      npc.robotFlightTimer = 1.2 + Math.random() * 1.4;
      npc.headacheTimer = 0;
      npc.rewardClaimed = false;
      npc.aggroTargetId = null;
      npc.attackCooldown = 0.4 + Math.random() * 0.4;
      npc.attackPendingHit = false;
      npc.damageDisplay.active = false;
      npc.damageDisplay.total = 0;
      npc.animator.reset(npc.rig, npc.archetype);
    }
  }

  public dispose(): void {
    while (this.bullets.length > 0) {
      const b = this.bullets.pop();
      if (b) this.group.remove(b.mesh);
    }
    while (this.bulletPool.length > 0) {
      const b = this.bulletPool.pop();
      if (b) this.group.remove(b.mesh);
    }
    this.bulletGeo.dispose();
    this.bulletMat.dispose();
    this.redBulletMat.dispose();
    this.contactShadowMesh.dispose();
    this.contactShadowGeo.dispose();
    this.contactShadowMat.dispose();
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      npc.rig.dispose();
      (npc.burnSprite.material as THREE.Material).dispose();
    }
  }

  public getTargetDisguiseInfo(targetId: string): {
    appearance: CharacterAppearance;
    tag: string;
    presetKey: string;
  } | null {
    const npc = this.npcById.get(targetId);
    if (!npc || npc.hp <= 0 || npc.respawnTimer > 0) return null;
    return {
      appearance: npc.preset,
      tag: npc.name,
      presetKey: npc.presetKey,
    };
  }
}
