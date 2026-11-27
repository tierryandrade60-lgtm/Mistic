import * as THREE from 'three';

const BULLET_TRACER_GEO = new THREE.CylinderGeometry(0.022, 0.014, 1.0, 6);
BULLET_TRACER_GEO.rotateX(Math.PI * 0.5);

const MORPH_SCALE_GEO = new THREE.ConeGeometry(0.068, 0.24, 4);
const IMPACT_RING_GEO = new THREE.RingGeometry(0.28, 0.62, 24);
IMPACT_RING_GEO.rotateX(-Math.PI * 0.5);
const SPARK_GEO = new THREE.OctahedronGeometry(0.075, 0);
const LEAP_STREAK_GEO = new THREE.CylinderGeometry(0.055, 0.14, 1.0, 8);
LEAP_STREAK_GEO.rotateX(Math.PI * 0.5);

interface BulletTracerFx {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  duration: number;
}

interface MorphScaleParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  baseScale: number;
}

interface MorphScaleBurst {
  group: THREE.Group;
  particles: MorphScaleParticle[];
  age: number;
  duration: number;
}

interface ShockBurstFx {
  group: THREE.Group;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  sparks: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3 }>;
  sparkMat: THREE.MeshBasicMaterial;
  age: number;
  duration: number;
  maxRadius: number;
}

const _tmpDelta = new THREE.Vector3();
const _tmpMid = new THREE.Vector3();
const _tmpUp = new THREE.Vector3(0, 1, 0);

export class MystiqueVfxSystem {
  private readonly parent: THREE.Object3D;
  private readonly tracers: BulletTracerFx[] = [];
  private readonly morphBursts: MorphScaleBurst[] = [];
  private readonly shockBursts: ShockBurstFx[] = [];

  constructor(parent: THREE.Object3D) {
    this.parent = parent;
  }

  public spawnBulletShot(origin: THREE.Vector3, target: THREE.Vector3, accentBlue = false): void {
    _tmpDelta.subVectors(target, origin);
    const len = Math.max(0.4, _tmpDelta.length());
    _tmpMid.addVectors(origin, target).multiplyScalar(0.5);

    const mat = new THREE.MeshBasicMaterial({
      color: accentBlue ? 0x8be4ff : 0xffd166,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(BULLET_TRACER_GEO, mat);
    mesh.position.copy(_tmpMid);
    mesh.lookAt(target);
    mesh.scale.set(1, 1, len);
    this.parent.add(mesh);

    this.tracers.push({
      mesh,
      mat,
      age: 0,
      duration: 0.13,
    });

    this.spawnSmallSparkBurst(target, accentBlue ? 0x62d4ff : 0xffb347, 0.9, 5);
  }

  public spawnBarrageShot(origin: THREE.Vector3, hitPos: THREE.Vector3): void {
    _tmpDelta.subVectors(hitPos, origin);
    const len = Math.max(0.5, _tmpDelta.length());
    _tmpMid.addVectors(origin, hitPos).multiplyScalar(0.5);

    const mat = new THREE.MeshBasicMaterial({
      color: 0xffe078,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(BULLET_TRACER_GEO, mat);
    mesh.position.copy(_tmpMid);
    mesh.lookAt(hitPos);
    mesh.scale.set(1.25, 1.25, len);
    this.parent.add(mesh);

    this.tracers.push({
      mesh,
      mat,
      age: 0,
      duration: 0.16,
    });

    this.spawnSmallSparkBurst(hitPos, 0xffaa33, 1.35, 6);
  }

  public spawnChainLeapStreak(fromPos: THREE.Vector3, toPos: THREE.Vector3): void {
    _tmpDelta.subVectors(toPos, fromPos);
    const len = Math.max(0.6, _tmpDelta.length());
    _tmpMid.addVectors(fromPos, toPos).multiplyScalar(0.5);

    const mat = new THREE.MeshBasicMaterial({
      color: 0x45b7ff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(LEAP_STREAK_GEO, mat);
    mesh.position.copy(_tmpMid);
    mesh.lookAt(toPos);
    mesh.scale.set(1.2, 1.2, len);
    this.parent.add(mesh);

    this.tracers.push({
      mesh,
      mat,
      age: 0,
      duration: 0.24,
    });
  }

  public spawnChainKickImpact(pos: THREE.Vector3, dir: THREE.Vector3): void {
    const group = new THREE.Group();
    group.position.copy(pos);
    this.parent.add(group);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x70d6ff,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(IMPACT_RING_GEO, ringMat);
    ring.rotation.set(0, 0, 0);
    if (Math.abs(dir.y) < 0.9) {
      ring.lookAt(pos.x + dir.x, pos.y + dir.y, pos.z + dir.z);
    }
    group.add(ring);

    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0x9be7ff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparks: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3 }> = [];
    for (let i = 0; i < 12; i++) {
      const m = new THREE.Mesh(SPARK_GEO, sparkMat);
      const a = (i / 12) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const spd = 3.2 + Math.random() * 4.5;
      const vel = new THREE.Vector3(
        Math.cos(a) * spd + dir.x * 2.4,
        1.2 + Math.random() * 3.2,
        Math.sin(a) * spd + dir.z * 2.4,
      );
      group.add(m);
      sparks.push({ mesh: m, vel });
    }

    this.shockBursts.push({
      group,
      ring,
      ringMat,
      sparks,
      sparkMat,
      age: 0,
      duration: 0.4,
      maxRadius: 3.1,
    });
  }

  public spawnMorphScaleShards(
    basePos: THREE.Vector3,
    cutLocalY: number,
    direction: 'up' | 'down',
    count = 4,
  ): void {
    const group = new THREE.Group();
    group.position.set(basePos.x, basePos.y + cutLocalY, basePos.z);
    this.parent.add(group);

    // Deep dark Mystique cobalt/navy spiky scales tightly hugging the body sweep frontier
    const palette = [0x092466, 0x0f3b96, 0x164fc2, 0x07194a];
    const particles: MorphScaleParticle[] = [];
    for (let i = 0; i < count; i++) {
      const color = palette[i % palette.length];
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(MORPH_SCALE_GEO, mat);
      const angle = Math.random() * Math.PI * 2;
      const rad = 0.08 + Math.random() * 0.24;
      mesh.position.set(
        Math.cos(angle) * rad,
        (Math.random() - 0.5) * 0.14,
        Math.sin(angle) * rad,
      );
      // Point the spike outward/along body sweep direction
      mesh.rotation.set(
        direction === 'up' ? (Math.random() - 0.5) * 0.45 : Math.PI + (Math.random() - 0.5) * 0.45,
        -angle,
        (Math.random() - 0.5) * 0.55,
      );
      const baseScale = 0.65 + Math.random() * 0.55;
      mesh.scale.set(baseScale * 0.82, baseScale * 1.35, baseScale * 0.82);
      group.add(mesh);
      particles.push({
        mesh,
        mat,
        vel: new THREE.Vector3(
          Math.cos(angle) * 0.18,
          direction === 'up' ? 0.75 + Math.random() * 0.7 : -(0.75 + Math.random() * 0.7),
          Math.sin(angle) * 0.18,
        ),
        baseScale,
      });
    }

    this.morphBursts.push({
      group,
      particles,
      age: 0,
      duration: 0.28 + Math.random() * 0.1,
    });
  }

  private spawnSmallSparkBurst(
    pos: THREE.Vector3,
    colorHex: number,
    maxRadius: number,
    sparkCount: number,
  ): void {
    const group = new THREE.Group();
    group.position.copy(pos);
    this.parent.add(group);

    const ringMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.86,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(IMPACT_RING_GEO, ringMat);
    group.add(ring);

    const sparkMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparks: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3 }> = [];
    for (let i = 0; i < sparkCount; i++) {
      const m = new THREE.Mesh(SPARK_GEO, sparkMat);
      m.scale.setScalar(0.65);
      const a = (i / sparkCount) * Math.PI * 2 + Math.random() * 0.5;
      const spd = 2.0 + Math.random() * 2.6;
      const vel = new THREE.Vector3(
        Math.cos(a) * spd,
        1.1 + Math.random() * 2.4,
        Math.sin(a) * spd,
      );
      group.add(m);
      sparks.push({ mesh: m, vel });
    }

    this.shockBursts.push({
      group,
      ring,
      ringMat,
      sparks,
      sparkMat,
      age: 0,
      duration: 0.24,
      maxRadius,
    });
  }

  public update(dt: number): void {
    const safeDt = Math.min(dt, 0.05);

    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.age += safeDt;
      const t = tr.age / tr.duration;
      if (t >= 1) {
        this.parent.remove(tr.mesh);
        tr.mat.dispose();
        this.tracers.splice(i, 1);
      } else {
        tr.mat.opacity = (1 - t) * 0.92;
      }
    }

    for (let i = this.morphBursts.length - 1; i >= 0; i--) {
      const mb = this.morphBursts[i];
      mb.age += safeDt;
      const t = mb.age / mb.duration;
      if (t >= 1) {
        this.parent.remove(mb.group);
        for (let p = 0; p < mb.particles.length; p++) {
          mb.particles[p].mat.dispose();
        }
        this.morphBursts.splice(i, 1);
        continue;
      }

      for (let p = 0; p < mb.particles.length; p++) {
        const pt = mb.particles[p];
        pt.mesh.position.addScaledVector(pt.vel, safeDt);
        const s = pt.baseScale * (1 - t * 0.55);
        pt.mesh.scale.set(s * 0.82, s * 1.35, s * 0.82);
        pt.mat.opacity = (1 - t) * 0.92;
      }
    }

    for (let i = this.shockBursts.length - 1; i >= 0; i--) {
      const sb = this.shockBursts[i];
      sb.age += safeDt;
      const t = sb.age / sb.duration;
      if (t >= 1) {
        this.parent.remove(sb.group);
        sb.ringMat.dispose();
        sb.sparkMat.dispose();
        this.shockBursts.splice(i, 1);
        continue;
      }

      const easeOut = 1 - Math.pow(1 - t, 2.2);
      const ringScale = 0.4 + easeOut * sb.maxRadius;
      sb.ring.scale.set(ringScale, ringScale, ringScale);
      sb.ringMat.opacity = (1 - t) * 0.9;
      sb.sparkMat.opacity = (1 - t) * 0.95;

      for (let j = 0; j < sb.sparks.length; j++) {
        const sp = sb.sparks[j];
        sp.mesh.position.addScaledVector(sp.vel, safeDt);
        sp.vel.y -= 9.5 * safeDt;
        const s = (1 - t) * 0.95;
        sp.mesh.scale.setScalar(Math.max(0.05, s));
      }
    }
  }

  public clear(): void {
    for (let i = 0; i < this.tracers.length; i++) {
      this.parent.remove(this.tracers[i].mesh);
      this.tracers[i].mat.dispose();
    }
    this.tracers.length = 0;

    for (let i = 0; i < this.morphBursts.length; i++) {
      const mb = this.morphBursts[i];
      this.parent.remove(mb.group);
      for (let p = 0; p < mb.particles.length; p++) {
        mb.particles[p].mat.dispose();
      }
    }
    this.morphBursts.length = 0;

    for (let i = 0; i < this.shockBursts.length; i++) {
      const sb = this.shockBursts[i];
      this.parent.remove(sb.group);
      sb.ringMat.dispose();
      sb.sparkMat.dispose();
    }
    this.shockBursts.length = 0;
  }

  public dispose(): void {
    this.clear();
  }
}

void _tmpUp;
