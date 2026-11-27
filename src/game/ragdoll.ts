import * as THREE from 'three';
import {
  BASEPLATE_BORDER_HEIGHT,
  BASEPLATE_HALF_INNER,
  getActiveWorldMaxBound,
  getGroundSurfaceY,
  resolveRagdollObstacleBounce,
} from './physics';
import { R16Rig } from './r16Character';

interface JointState {
  rx: number;
  ry: number;
  rz: number;
  vx: number;
  vy: number;
  vz: number;
  targetRx: number;
  targetRz: number;
  minRx: number;
  maxRx: number;
  minRz: number;
  maxRz: number;
  stiffness: number;
  damping: number;
}

const GRAVITY = -28.0;
const PELVIS_REST_HEIGHT = 0.165;

function createEmptyJointState(): JointState {
  return {
    rx: 0,
    ry: 0,
    rz: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    targetRx: 0,
    targetRz: 0,
    minRx: 0,
    maxRx: 0,
    minRz: 0,
    maxRz: 0,
    stiffness: 9.0,
    damping: 7.0,
  };
}

function setJointState(
  j: JointState,
  grp: THREE.Group,
  targetRx: number,
  targetRz: number,
  minRx: number,
  maxRx: number,
  minRz: number,
  maxRz: number,
  vxSeed: number,
  vzSeed: number,
  stiffness = 9.0,
  damping = 7.0,
): void {
  j.rx = grp.rotation.x;
  j.ry = grp.rotation.y;
  j.rz = grp.rotation.z;
  j.vx = vxSeed;
  j.vy = 0;
  j.vz = vzSeed;
  j.targetRx = targetRx;
  j.targetRz = targetRz;
  j.minRx = minRx;
  j.maxRx = maxRx;
  j.minRz = minRz;
  j.maxRz = maxRz;
  j.stiffness = stiffness;
  j.damping = damping;
}

export class R16Ragdoll {
  private readonly rig: R16Rig;
  public active = false;

  private readonly pelvisWorldPos = new THREE.Vector3();
  private readonly pelvisVel = new THREE.Vector3();
  private pelvisYaw = 0;
  private pelvisPitch = 0;
  private pelvisRoll = 0;
  private pelvisYawVel = 0;
  private pelvisPitchVel = 0;
  private pelvisRollVel = 0;
  private targetFlatPitch = Math.PI * 0.49;
  private settleTime = 0;
  private groundedContact = false;
  private settled = false;
  private bounceCount = 0;
  private pendingImpactSpeed = 0;
  private readonly pendingImpactPos = new THREE.Vector3();
  private readonly _impactOut = { pos: new THREE.Vector3(), speed: 0 };

  private readonly joints: Record<string, JointState> = {
    waist: createEmptyJointState(),
    chest: createEmptyJointState(),
    head: createEmptyJointState(),
    leftUpperArm: createEmptyJointState(),
    leftLowerArm: createEmptyJointState(),
    rightUpperArm: createEmptyJointState(),
    rightLowerArm: createEmptyJointState(),
    leftUpperLeg: createEmptyJointState(),
    leftLowerLeg: createEmptyJointState(),
    leftFoot: createEmptyJointState(),
    rightUpperLeg: createEmptyJointState(),
    rightLowerLeg: createEmptyJointState(),
    rightFoot: createEmptyJointState(),
  };
  private readonly _probeA = new THREE.Vector3();
  private readonly _probeB = new THREE.Vector3();
  private readonly _localOffset = new THREE.Vector3();

  constructor(rig: R16Rig) {
    this.rig = rig;
  }

  public getVelocity(): THREE.Vector3 {
    return this.pelvisVel;
  }

  public getPosition(): THREE.Vector3 {
    return this.pelvisWorldPos;
  }

  public consumeSurfaceImpact(): { pos: THREE.Vector3; speed: number } | null {
    if (this.pendingImpactSpeed < 3.2) return null;
    this._impactOut.pos.copy(this.pendingImpactPos);
    this._impactOut.speed = this.pendingImpactSpeed;
    this.pendingImpactSpeed = 0;
    return this._impactOut;
  }

  public reconcilePosition(
    targetFeetPos: THREE.Vector3,
    strength: number,
    dt: number,
  ): void {
    if (!this.active) return;
    const alphaXZ = 1 - Math.exp(-strength * dt);
    const dx = targetFeetPos.x - this.pelvisWorldPos.x;
    const dz = targetFeetPos.z - this.pelvisWorldPos.z;
    const distSq = dx * dx + dz * dz;
    if (distSq > 36) {
      this.pelvisWorldPos.x = targetFeetPos.x;
      this.pelvisWorldPos.z = targetFeetPos.z;
    } else if (distSq > 0.002) {
      this.pelvisWorldPos.x += dx * alphaXZ;
      this.pelvisWorldPos.z += dz * alphaXZ;
    }
    const desiredPelvisY = targetFeetPos.y + PELVIS_REST_HEIGHT;
    const dy = desiredPelvisY - this.pelvisWorldPos.y;
    if (dy > 0.45 && this.pelvisVel.y <= 0.5) {
      this.pelvisWorldPos.y += dy * Math.min(1, alphaXZ * 0.75);
      this.settled = false;
    }
  }

  public addImpulse(ix: number, iy: number, iz: number): void {
    if (!this.active) return;
    this.pelvisVel.x = THREE.MathUtils.clamp(this.pelvisVel.x + ix, -36, 36);
    this.pelvisVel.y = THREE.MathUtils.clamp(Math.max(this.pelvisVel.y, iy) + Math.max(0, iy) * 0.25, -28, 28);
    this.pelvisVel.z = THREE.MathUtils.clamp(this.pelvisVel.z + iz, -36, 36);
    const horiz = Math.hypot(ix, iz);
    const total = horiz + Math.abs(iy);
    if (total > 0.05) {
      this.settled = false;
      this.groundedContact = false;
      this.settleTime = Math.min(this.settleTime, 0.12);
      this.bounceCount = 0;

      const sinY = Math.sin(this.pelvisYaw);
      const cosY = Math.cos(this.pelvisYaw);
      const fwdDot = ix * -sinY + iz * -cosY;
      const rightDot = ix * cosY + iz * -sinY;
      const whip = THREE.MathUtils.clamp(total * 0.24, 0.6, 3.8);

      this.pelvisPitchVel += (fwdDot < 0 ? 1 : -1) * whip;
      this.pelvisRollVel += THREE.MathUtils.clamp(rightDot * 0.22, -2.4, 2.4);
      this.pelvisYawVel += THREE.MathUtils.clamp((rightDot * 0.18) + (Math.random() - 0.5) * 1.4, -3.2, 3.2);

      this.kickJointsOnImpact(whip * 1.15, fwdDot <= 0);
    }
  }

  private kickJointsOnImpact(intensity: number, fallBackward: boolean): void {
    const dir = fallBackward ? 1 : -1;
    this.joints.waist.vx += -dir * intensity * 1.1;
    this.joints.chest.vx += -dir * intensity * 1.25;
    this.joints.head.vx += -dir * intensity * 1.9;
    this.joints.leftUpperArm.vx += (Math.random() - 0.5) * intensity * 3.2;
    this.joints.leftUpperArm.vz -= intensity * 1.8;
    this.joints.leftLowerArm.vx += intensity * 1.6;
    this.joints.rightUpperArm.vx += (Math.random() - 0.5) * intensity * 3.2;
    this.joints.rightUpperArm.vz += intensity * 1.8;
    this.joints.rightLowerArm.vx += intensity * 1.6;
    this.joints.leftUpperLeg.vx += dir * intensity * 1.4;
    this.joints.leftLowerLeg.vx -= intensity * 1.8;
    this.joints.rightUpperLeg.vx += dir * intensity * 1.3;
    this.joints.rightLowerLeg.vx -= intensity * 1.7;
  }

  public trigger(
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    facingYaw: number,
    knockbackImpulse?: THREE.Vector3,
  ): void {
    this.active = true;
    this.settleTime = 0;
    this.groundedContact = false;
    this.settled = false;
    this.bounceCount = 0;
    this.pendingImpactSpeed = 0;

    this.rig.bodyPivot.scale.set(1, 1, 1);
    this.rig.bodyPivot.rotation.set(0, 0, 0);

    this.pelvisWorldPos.set(
      position.x,
      Math.max(position.y, 0) + this.rig.pelvis.position.y,
      position.z,
    );

    const sinY = Math.sin(facingYaw);
    const cosY = Math.cos(facingYaw);
    const kx = knockbackImpulse?.x ?? 0;
    const ky = knockbackImpulse?.y ?? 0;
    const kz = knockbackImpulse?.z ?? 0;
    const impactX = kx !== 0 || kz !== 0 ? kx : velocity.x;
    const impactZ = kx !== 0 || kz !== 0 ? kz : velocity.z;

    // Project actual hit/motion onto character forward (-sinY, -cosY) & right (cosY, -sinY)
    const fwdDot = impactX * -sinY + impactZ * -cosY;
    const rightDot = impactX * cosY + impactZ * -sinY;
    const impactHorizSpeed = Math.hypot(impactX, impactZ);

    // Hit from front (fwdDot < 0) or negligible horizontal velocity -> fall onto back cleanly;
    // Hit strongly from behind (fwdDot > 1.2) -> pitch face-forward away from attacker.
    const fallBackward = impactHorizSpeed > 1.1 ? fwdDot <= 1.2 : Math.random() > 0.25;
    const fallDir = fallBackward ? 1 : -1;
    const lateralSign = Math.abs(rightDot) > 0.6 ? Math.sign(rightDot) : Math.random() > 0.5 ? 1 : -1;

    this.pelvisVel.set(
      velocity.x * 0.52 +
        sinY * 0.9 * fallDir +
        cosY * lateralSign * 0.35 +
        kx,
      Math.max(velocity.y * 0.38, 0) + 0.32 + ky,
      velocity.z * 0.52 +
        cosY * 0.9 * fallDir -
        sinY * lateralSign * 0.35 +
        kz,
    );

    const launchSpeed = Math.hypot(this.pelvisVel.x, this.pelvisVel.z) + Math.max(0, this.pelvisVel.y) * 0.65;
    const energy = THREE.MathUtils.clamp(launchSpeed / 10.5, 0.6, 2.1);

    this.pelvisYaw = facingYaw;
    this.pelvisPitch = 0;
    this.pelvisRoll = this.rig.pelvis.rotation.z;
    this.targetFlatPitch = fallBackward ? Math.PI * 0.485 : -Math.PI * 0.485;

    this.pelvisPitchVel = fallDir * (4.1 + energy * 1.9);
    this.pelvisRollVel = lateralSign * (0.85 + Math.min(2.6, Math.abs(rightDot) * 0.22 + energy * 0.5));
    this.pelvisYawVel = lateralSign * (0.9 + Math.min(3.1, energy * 0.85 + Math.random() * 0.6));

    // When lying on back (fallBackward=true): negative head.rx lifts chin; positive limb.rx lifts off floor
    const headRestRx = fallBackward ? -0.16 : 0.14;
    const limbLift = fallBackward ? 0.14 : -0.12;
    const armSpread = 0.62 + Math.random() * 0.42;
    const kneeBend = 0.22 + Math.random() * 0.34;

    setJointState(
      this.joints.waist,
      this.rig.waist,
      fallBackward ? -0.07 : 0.08,
      lateralSign * 0.06,
      -0.38,
      0.38,
      -0.28,
      0.28,
      fallBackward ? -1.4 * energy : 1.4 * energy,
      lateralSign * 0.75 * energy,
      13.5,
      8.2,
    );
    setJointState(
      this.joints.chest,
      this.rig.chest,
      fallBackward ? -0.07 : 0.08,
      lateralSign * 0.07,
      -0.38,
      0.38,
      -0.3,
      0.3,
      fallBackward ? -1.65 * energy : 1.65 * energy,
      lateralSign * 0.85 * energy,
      11.5,
      7.6,
    );
    setJointState(
      this.joints.head,
      this.rig.head,
      headRestRx,
      lateralSign * 0.16,
      -0.55,
      0.55,
      -0.42,
      0.42,
      fallBackward ? -2.6 * energy : 2.6 * energy,
      lateralSign * 1.7 * energy,
      10.8,
      6.6,
    );
    setJointState(
      this.joints.leftUpperArm,
      this.rig.leftUpperArm,
      limbLift + (Math.random() - 0.5) * 0.48,
      -armSpread,
      -1.85,
      1.85,
      -1.7,
      0.12,
      (Math.random() - 0.5) * 4.4 * energy,
      -(2.6 + Math.random() * 1.6) * energy,
      7.8,
      6.0,
    );
    setJointState(
      this.joints.leftLowerArm,
      this.rig.leftLowerArm,
      0.32 + Math.random() * 0.42,
      0,
      0.05,
      1.7,
      -0.16,
      0.16,
      (1.8 + Math.random() * 1.6) * energy,
      0,
      8.2,
      6.1,
    );
    setJointState(
      this.joints.rightUpperArm,
      this.rig.rightUpperArm,
      limbLift + (Math.random() - 0.5) * 0.48,
      armSpread,
      -1.85,
      1.85,
      -0.12,
      1.7,
      (Math.random() - 0.5) * 4.4 * energy,
      (2.6 + Math.random() * 1.6) * energy,
      7.8,
      6.0,
    );
    setJointState(
      this.joints.rightLowerArm,
      this.rig.rightLowerArm,
      0.32 + Math.random() * 0.42,
      0,
      0.05,
      1.7,
      -0.16,
      0.16,
      (1.8 + Math.random() * 1.6) * energy,
      0,
      8.2,
      6.1,
    );
    setJointState(
      this.joints.leftUpperLeg,
      this.rig.leftUpperLeg,
      limbLift * 0.85 + (Math.random() - 0.5) * 0.24,
      -0.18 - Math.random() * 0.16,
      -1.25,
      1.25,
      -0.72,
      0.1,
      (fallBackward ? 2.1 : -2.1) * energy,
      -1.15 * energy,
      8.2,
      6.4,
    );
    setJointState(
      this.joints.leftLowerLeg,
      this.rig.leftLowerLeg,
      -kneeBend,
      0,
      -1.8,
      -0.04,
      -0.1,
      0.1,
      -(2.2 + Math.random() * 1.3) * energy,
      0,
      9.0,
      6.6,
    );
    setJointState(
      this.joints.leftFoot,
      this.rig.leftFoot,
      -0.14,
      0,
      -0.55,
      0.42,
      -0.18,
      0.18,
      -0.9 * energy,
      0,
      9.8,
      7.0,
    );
    setJointState(
      this.joints.rightUpperLeg,
      this.rig.rightUpperLeg,
      limbLift * 0.85 + (Math.random() - 0.5) * 0.24,
      0.18 + Math.random() * 0.16,
      -1.25,
      1.25,
      -0.1,
      0.72,
      (fallBackward ? 1.85 : -1.85) * energy,
      1.15 * energy,
      8.2,
      6.4,
    );
    setJointState(
      this.joints.rightLowerLeg,
      this.rig.rightLowerLeg,
      -kneeBend * 0.85,
      0,
      -1.8,
      -0.04,
      -0.1,
      0.1,
      -(2.0 + Math.random() * 1.3) * energy,
      0,
      9.0,
      6.6,
    );
    setJointState(
      this.joints.rightFoot,
      this.rig.rightFoot,
      -0.14,
      0,
      -0.55,
      0.42,
      -0.18,
      0.18,
      -0.8 * energy,
      0,
      9.8,
      7.0,
    );
  }

  private getProbeWorldPos(
    group: THREE.Group,
    localX: number,
    localY: number,
    localZ: number,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    this._localOffset.set(localX, localY, localZ);
    return out.copy(this._localOffset).applyMatrix4(group.matrixWorld);
  }

  public update(dt: number): THREE.Vector3 {
    const safeDt = Math.min(dt, 0.04);
    this.settleTime += safeDt;

    const activeMaxInner = getActiveWorldMaxBound();
    const onBorder =
      activeMaxInner === BASEPLATE_HALF_INNER &&
      (Math.abs(this.pelvisWorldPos.x) > BASEPLATE_HALF_INNER ||
        Math.abs(this.pelvisWorldPos.z) > BASEPLATE_HALF_INNER);
    const groundY = onBorder
      ? BASEPLATE_BORDER_HEIGHT
      : getGroundSurfaceY(
          this.pelvisWorldPos.x,
          this.pelvisWorldPos.z,
          this.pelvisWorldPos.y + 0.55,
        );
    const minPelvisY = groundY + PELVIS_REST_HEIGHT;

    if (!this.settled) {
      // 1. Apply gravity while airborne or launched upward
      const aboveFloor = this.pelvisWorldPos.y > minPelvisY + 0.005;
      if (aboveFloor || this.pelvisVel.y > 0) {
        this.pelvisVel.y += GRAVITY * safeDt;
        this.groundedContact = false;
      }

      // Mild air drag for clean knockback arcs
      const airDrag = Math.exp(-0.55 * safeDt);
      if (!this.groundedContact) {
        this.pelvisVel.x *= airDrag;
        this.pelvisVel.z *= airDrag;
      }

      this.pelvisWorldPos.addScaledVector(this.pelvisVel, safeDt);

      // 2. Collide & bounce cleanly off pillars/blocks/ramps
      const wallImpact = resolveRagdollObstacleBounce(
        this.pelvisWorldPos,
        this.pelvisVel,
        0.44,
        0.36,
      );
      if (wallImpact > 2.4) {
        const wallEnergy = THREE.MathUtils.clamp(wallImpact * 0.22, 0.4, 2.4);
        this.pelvisRollVel += (Math.random() > 0.5 ? 1 : -1) * wallEnergy;
        this.pelvisYawVel += (Math.random() - 0.5) * wallEnergy * 1.4;
        this.kickJointsOnImpact(wallEnergy * 0.75, this.targetFlatPitch > 0);
        if (wallImpact > this.pendingImpactSpeed) {
          this.pendingImpactSpeed = wallImpact;
          this.pendingImpactPos.copy(this.pelvisWorldPos);
        }
      }

      // 3. Clamp strictly inside arena walls with bounce
      const maxBound =
        activeMaxInner === BASEPLATE_HALF_INNER
          ? BASEPLATE_HALF_INNER + 0.55
          : activeMaxInner - 0.55;
      if (this.pelvisWorldPos.x < -maxBound) {
        this.pelvisWorldPos.x = -maxBound;
        this.pelvisVel.x = Math.abs(this.pelvisVel.x) * 0.28;
      } else if (this.pelvisWorldPos.x > maxBound) {
        this.pelvisWorldPos.x = maxBound;
        this.pelvisVel.x = -Math.abs(this.pelvisVel.x) * 0.28;
      }
      if (this.pelvisWorldPos.z < -maxBound) {
        this.pelvisWorldPos.z = -maxBound;
        this.pelvisVel.z = Math.abs(this.pelvisVel.z) * 0.28;
      } else if (this.pelvisWorldPos.z > maxBound) {
        this.pelvisWorldPos.z = maxBound;
        this.pelvisVel.z = -Math.abs(this.pelvisVel.z) * 0.28;
      }

      // Recompute groundY at updated XZ so stepping onto/off blocks works seamlessly
      const postOnBorder =
        activeMaxInner === BASEPLATE_HALF_INNER &&
        (Math.abs(this.pelvisWorldPos.x) > BASEPLATE_HALF_INNER ||
          Math.abs(this.pelvisWorldPos.z) > BASEPLATE_HALF_INNER);
      const localGroundY = postOnBorder
        ? BASEPLATE_BORDER_HEIGHT
        : getGroundSurfaceY(
            this.pelvisWorldPos.x,
            this.pelvisWorldPos.z,
            this.pelvisWorldPos.y + 0.55,
          );
      const localMinPelvisY = localGroundY + PELVIS_REST_HEIGHT;

      // 4. Floor impact bounce, flop feedback & Coulomb+viscous ground friction
      if (this.pelvisWorldPos.y <= localMinPelvisY) {
        const impactSpeed = Math.abs(this.pelvisVel.y);
        this.pelvisWorldPos.y = localMinPelvisY;
        if (impactSpeed > 3.2) {
          if (impactSpeed > this.pendingImpactSpeed) {
            this.pendingImpactSpeed = impactSpeed;
            this.pendingImpactPos.set(this.pelvisWorldPos.x, localGroundY, this.pelvisWorldPos.z);
          }
          // Subtle physical limb rebound on floor slam
          const flop = THREE.MathUtils.clamp(impactSpeed * 0.16, 0.5, 2.2);
          this.joints.head.vx += (this.targetFlatPitch > 0 ? -1 : 1) * flop;
          this.joints.leftLowerArm.vx += flop * 1.1;
          this.joints.rightLowerArm.vx += flop * 1.1;
          this.joints.leftLowerLeg.vx -= flop;
          this.joints.rightLowerLeg.vx -= flop;
        }
        if (impactSpeed > 3.4 && this.bounceCount < 2 && this.settleTime < 0.9) {
          this.bounceCount += 1;
          this.pelvisVel.y = Math.min(4.6, impactSpeed * 0.22);
          this.pelvisVel.x *= 0.84;
          this.pelvisVel.z *= 0.84;
          this.groundedContact = false;
        } else {
          this.pelvisVel.y = 0;
          this.groundedContact = true;
        }
      }

      if (this.groundedContact) {
        const viscous = Math.exp(-8.8 * safeDt);
        this.pelvisVel.x *= viscous;
        this.pelvisVel.z *= viscous;

        const horizSpeed = Math.hypot(this.pelvisVel.x, this.pelvisVel.z);
        const coulombDecel = 7.4 * safeDt;
        if (horizSpeed <= coulombDecel || horizSpeed < 0.08) {
          this.pelvisVel.x = 0;
          this.pelvisVel.z = 0;
        } else {
          const scale = (horizSpeed - coulombDecel) / horizSpeed;
          this.pelvisVel.x *= scale;
          this.pelvisVel.z *= scale;
        }

        // Strongly settle body pitch/roll/yaw flat onto the floor without sliding or endless spin
        const pitchPull = (this.targetFlatPitch - this.pelvisPitch) * 46;
        this.pelvisPitchVel =
          (this.pelvisPitchVel + pitchPull * safeDt) * Math.exp(-12.5 * safeDt);
        this.pelvisRollVel =
          (this.pelvisRollVel - this.pelvisRoll * 12.5 * safeDt) *
          Math.exp(-13.0 * safeDt);
        this.pelvisYawVel *= Math.exp(-11.5 * safeDt);

        if (Math.abs(this.pelvisYawVel) < 0.06) this.pelvisYawVel = 0;
        if (
          Math.abs(this.pelvisPitchVel) < 0.05 &&
          Math.abs(this.targetFlatPitch - this.pelvisPitch) < 0.025
        ) {
          this.pelvisPitch = this.targetFlatPitch;
          this.pelvisPitchVel = 0;
        }
        if (
          Math.abs(this.pelvisRollVel) < 0.05 &&
          Math.abs(this.pelvisRoll) < 0.025
        ) {
          this.pelvisRoll = 0;
          this.pelvisRollVel = 0;
        }
      } else {
        const airDamp = Math.exp(-1.45 * safeDt);
        this.pelvisPitchVel *= airDamp;
        this.pelvisRollVel *= airDamp;
        this.pelvisYawVel *= airDamp;
      }

      this.pelvisPitch += this.pelvisPitchVel * safeDt;
      this.pelvisRoll += this.pelvisRollVel * safeDt;
      this.pelvisYaw += this.pelvisYawVel * safeDt;

      // 5. Articulated limb spring constraints
      let totalJointEnergy = 0;
      const ryDamp = Math.exp(-10 * safeDt);
      const stepJoint = (name: string, grp: THREE.Group) => {
        const j = this.joints[name];
        if (!j) return;

        const forceX = (j.targetRx - j.rx) * j.stiffness - j.vx * j.damping;
        const forceZ = (j.targetRz - j.rz) * j.stiffness - j.vz * j.damping;
        j.vx += forceX * safeDt;
        j.vz += forceZ * safeDt;

        j.rx += j.vx * safeDt;
        j.rz += j.vz * safeDt;
        j.ry *= ryDamp;

        if (j.rx < j.minRx) {
          j.rx = j.minRx;
          if (j.vx < 0) j.vx = -j.vx * 0.14;
        } else if (j.rx > j.maxRx) {
          j.rx = j.maxRx;
          if (j.vx > 0) j.vx = -j.vx * 0.14;
        }
        if (j.rz < j.minRz) {
          j.rz = j.minRz;
          if (j.vz < 0) j.vz = -j.vz * 0.14;
        } else if (j.rz > j.maxRz) {
          j.rz = j.maxRz;
          if (j.vz > 0) j.vz = -j.vz * 0.14;
        }

        totalJointEnergy += Math.abs(j.vx) + Math.abs(j.vz);
        grp.rotation.set(j.rx, j.ry, j.rz);
      };

      stepJoint('waist', this.rig.waist);
      stepJoint('chest', this.rig.chest);
      stepJoint('head', this.rig.head);
      stepJoint('leftUpperArm', this.rig.leftUpperArm);
      stepJoint('leftLowerArm', this.rig.leftLowerArm);
      stepJoint('rightUpperArm', this.rig.rightUpperArm);
      stepJoint('rightLowerArm', this.rig.rightLowerArm);
      stepJoint('leftUpperLeg', this.rig.leftUpperLeg);
      stepJoint('leftLowerLeg', this.rig.leftLowerLeg);
      stepJoint('leftFoot', this.rig.leftFoot);
      stepJoint('rightUpperLeg', this.rig.rightUpperLeg);
      stepJoint('rightLowerLeg', this.rig.rightLowerLeg);
      stepJoint('rightFoot', this.rig.rightFoot);

      // 6. Apply pelvis transform & resolve exact 3D floor contacts (zero clipping!)
      this.applyRigAndFloorContacts(localGroundY, localMinPelvisY);

      const linearRest =
        this.groundedContact &&
        this.pelvisVel.x === 0 &&
        this.pelvisVel.z === 0 &&
        this.pelvisVel.y === 0;
      const angularRest =
        Math.abs(this.pelvisYawVel) < 0.02 &&
        Math.abs(this.pelvisPitchVel) < 0.02 &&
        Math.abs(this.pelvisRollVel) < 0.02;

      if (
        this.settleTime > 0.72 &&
        linearRest &&
        angularRest &&
        totalJointEnergy < 0.28
      ) {
        this.settled = true;
        this.pelvisVel.set(0, 0, 0);
        this.pelvisYawVel = 0;
        this.pelvisPitchVel = 0;
        this.pelvisRollVel = 0;
      }
    }

    return this.pelvisWorldPos;
  }

  private applyRigAndFloorContacts(groundY: number, minPelvisY: number): void {
    this.rig.root.position.set(this.pelvisWorldPos.x, groundY, this.pelvisWorldPos.z);
    this.rig.root.rotation.set(0, this.pelvisYaw, 0);
    this.rig.pelvis.position.set(0, this.pelvisWorldPos.y - groundY, 0);
    this.rig.pelvis.rotation.set(this.pelvisPitch, 0, this.pelvisRoll, 'YXZ');
    this.rig.root.updateMatrixWorld(true);

    const liftJointAboveFloor = (
      probeGroup: THREE.Group,
      lx: number,
      ly: number,
      lz: number,
      radius: number,
      jointKey: string,
      jointGroup: THREE.Group,
      gain = 2.6,
    ): number => {
      const p0 = this.getProbeWorldPos(probeGroup, lx, ly, lz, this._probeA);
      const bottomY = p0.y - radius;
      if (bottomY >= groundY + 0.004) return 0;

      const deficit = groundY + 0.004 - bottomY;
      const j = this.joints[jointKey];
      if (!j) return deficit;

      const origRx = jointGroup.rotation.x;
      jointGroup.rotation.x = origRx + 0.02;
      jointGroup.updateMatrixWorld(true);
      const pPlus = this.getProbeWorldPos(probeGroup, lx, ly, lz, this._probeB);
      const slope = pPlus.y - p0.y;

      if (Math.abs(slope) > 1e-5) {
        const upDir = slope > 0 ? 1 : -1;
        const nextRx = THREE.MathUtils.clamp(
          j.rx + upDir * deficit * gain,
          j.minRx,
          j.maxRx,
        );
        j.rx = nextRx;
        j.targetRx = THREE.MathUtils.lerp(j.targetRx, nextRx, 0.55);
        j.vx *= 0.25;
        jointGroup.rotation.x = j.rx;
      } else {
        jointGroup.rotation.x = origRx;
      }
      jointGroup.updateMatrixWorld(true);
      return deficit;
    };

    liftJointAboveFloor(this.rig.head, 0, 0.28, 0, 0.235, 'head', this.rig.head, 2.3);
    liftJointAboveFloor(this.rig.leftUpperArm, 0, -0.15, 0, 0.11, 'leftUpperArm', this.rig.leftUpperArm, 2.5);
    liftJointAboveFloor(this.rig.leftLowerArm, 0, -0.12, 0, 0.105, 'leftUpperArm', this.rig.leftUpperArm, 2.7);
    liftJointAboveFloor(this.rig.leftHand, 0, -0.06, 0, 0.1, 'leftUpperArm', this.rig.leftUpperArm, 2.7);
    liftJointAboveFloor(this.rig.rightUpperArm, 0, -0.15, 0, 0.11, 'rightUpperArm', this.rig.rightUpperArm, 2.5);
    liftJointAboveFloor(this.rig.rightLowerArm, 0, -0.12, 0, 0.105, 'rightUpperArm', this.rig.rightUpperArm, 2.7);
    liftJointAboveFloor(this.rig.rightHand, 0, -0.06, 0, 0.1, 'rightUpperArm', this.rig.rightUpperArm, 2.7);

    liftJointAboveFloor(this.rig.leftLowerLeg, 0, -0.18, 0, 0.12, 'leftUpperLeg', this.rig.leftUpperLeg, 2.7);
    liftJointAboveFloor(this.rig.leftFoot, 0, -0.07, -0.045, 0.12, 'leftUpperLeg', this.rig.leftUpperLeg, 2.5);
    liftJointAboveFloor(this.rig.rightLowerLeg, 0, -0.18, 0, 0.12, 'rightUpperLeg', this.rig.rightUpperLeg, 2.7);
    liftJointAboveFloor(this.rig.rightFoot, 0, -0.07, -0.045, 0.12, 'rightUpperLeg', this.rig.rightUpperLeg, 2.5);

    const headCenter = this.getProbeWorldPos(this.rig.head, 0, 0.28, 0, this._probeA);
    const chestCenter = this.getProbeWorldPos(this.rig.chest, 0, 0.2, 0, this._probeB);
    const minTorsoBottom = Math.min(headCenter.y - 0.235, chestCenter.y - 0.155);
    if (minTorsoBottom < groundY + 0.002) {
      const lift = groundY + 0.002 - minTorsoBottom;
      this.pelvisWorldPos.y = Math.max(minPelvisY, this.pelvisWorldPos.y + lift);
      if (this.pelvisVel.y < 0) this.pelvisVel.y = 0;
      this.groundedContact = true;
      this.rig.pelvis.position.set(0, this.pelvisWorldPos.y - groundY, 0);
      this.rig.pelvis.updateMatrixWorld(true);
    }
  }

  public isPushComplete(): boolean {
    if (!this.active) return true;
    const horizSpeed = Math.hypot(this.pelvisVel.x, this.pelvisVel.z);
    return this.groundedContact && this.settleTime >= 0.16 && horizSpeed < 0.42;
  }

  public reset(): void {
    this.active = false;
    this.settleTime = 0;
    this.groundedContact = false;
    this.settled = false;
    this.bounceCount = 0;
    this.pendingImpactSpeed = 0;
    this.pelvisVel.set(0, 0, 0);
    this.rig.bodyPivot.scale.set(1, 1, 1);
    this.rig.bodyPivot.rotation.set(0, 0, 0);
    this.rig.pelvis.position.set(0, 0.88, 0);
    this.rig.pelvis.rotation.set(0, 0, 0, 'XYZ');
    this.rig.waist.rotation.set(0, 0, 0);
    this.rig.chest.rotation.set(0, 0, 0);
    this.rig.head.rotation.set(0, 0, 0);
    this.rig.leftUpperArm.rotation.set(0, 0, 0);
    this.rig.leftLowerArm.rotation.set(0, 0, 0);
    this.rig.leftHand.rotation.set(0, 0, 0);
    this.rig.rightUpperArm.rotation.set(0, 0, 0);
    this.rig.rightLowerArm.rotation.set(0, 0, 0);
    this.rig.rightHand.rotation.set(0, 0, 0);
    this.rig.leftUpperLeg.rotation.set(0, 0, 0);
    this.rig.leftLowerLeg.rotation.set(0, 0, 0);
    this.rig.leftFoot.rotation.set(0, 0, 0);
    this.rig.rightUpperLeg.rotation.set(0, 0, 0);
    this.rig.rightLowerLeg.rotation.set(0, 0, 0);
    this.rig.rightFoot.rotation.set(0, 0, 0);
  }
}
