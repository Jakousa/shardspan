const KEY_BINDINGS = {
  w: "w",
  a: "a",
  s: "s",
  d: "d",
  arrowup: "arrowUp",
  arrowdown: "arrowDown",
  arrowleft: "arrowLeft",
  arrowright: "arrowRight",
};

const CODE_BINDINGS = {
  ArrowUp: "arrowUp",
  ArrowDown: "arrowDown",
  ArrowLeft: "arrowLeft",
  ArrowRight: "arrowRight",
  Space: "space",
};

/**
 * Playable village plaza bounds matching the server world layout.
 */
export const VILLAGE_PLAZA_BOUNDS = {
  minX: -35.0,
  maxX: 35.0,
  minZ: -35.0,
  maxZ: 35.0,
};

/**
 * Authoritative XZ AABBs for the 5 village structures.
 * Mirrors `bootstrap_village_plugins_and_structures` in `crates/gameplay/src/village.rs`.
 */
export const VILLAGE_COLLIDERS = [
  { name: "well", minX: -1.25, maxX: 1.25, minZ: -1.25, maxZ: 1.25 },
  { name: "blacksmith", minX: -14.5, maxX: -9.5, minZ: -10.5, maxZ: -5.5 },
  { name: "herbalist", minX: 10.0, maxX: 14.0, minZ: -10.0, maxZ: -6.0 },
  { name: "house_west", minX: -21.0, maxX: -15.0, minZ: 7.0, maxZ: 13.0 },
  { name: "house_east", minX: 15.0, maxX: 21.0, minZ: 7.0, maxZ: 13.0 },
];

function isEditableTarget(target) {
  const tag = typeof target?.tagName === "string" ? target.tagName.toUpperCase() : "";
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    Boolean(target?.isContentEditable)
  );
}

function shortestAngleDelta(from, to) {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

/**
 * Keyboard and pointer controls for player character with camera-relative
 * movement, smooth facing, village wall-sliding collision, and local jump physics.
 */
export class PlayerControls {
  constructor(options = {}) {
    this.keys = {
      w: false,
      a: false,
      s: false,
      d: false,
      arrowUp: false,
      arrowDown: false,
      arrowLeft: false,
      arrowRight: false,
      space: false,
    };

    this.position = { x: 0.0, y: 0.0, z: 5.0 };
    this.yaw = Math.PI; // Face -Z into the village plaza toward the well & NPCs
    this.speed = 7.5; // units/sec (comfortable headroom below server 10.0 m/s cap)
    this.turnSpeed = 10.0; // rad/sec smooth facing interpolation rate
    this.sequence = 1;
    this.onCastCallback = null;

    this.isInputBlocked =
      typeof options.isInputBlocked === "function" ? options.isInputBlocked : null;
    this.enableVillageCollision = options.enableVillageCollision ?? true;
    this.playerRadius = options.playerRadius ?? 0.45;
    this.plazaBounds = options.plazaBounds ?? VILLAGE_PLAZA_BOUNDS;
    this.colliders = options.colliders ?? VILLAGE_COLLIDERS;

    // Local jump arc state
    this.jumpVelocity = 0.0;
    this.jumpSpeed = 7.0;
    this.gravity = 20.0;
    this.isGrounded = true;
    this.jumpOffset = 0.0;

    // Smooth server reconciliation state
    this._reconcileTarget = null;
    this.reconcileSnapDistance = 2.5;
    this.reconcileLerpRate = 12.0;

    if (typeof window !== "undefined") {
      this.initListeners();
    }
  }

  setKeyState(e, pressed) {
    if (pressed) {
      if (e?.ctrlKey || e?.metaKey || e?.altKey) {
        return;
      }
      if (this.isInputBlocked?.()) {
        return;
      }
      if (isEditableTarget(e?.target)) {
        return;
      }
    }
    const key = typeof e?.key === "string" ? e.key.toLowerCase() : "";
    const bound = KEY_BINDINGS[key] || CODE_BINDINGS[e?.code];
    if (bound) {
      this.keys[bound] = pressed;
    }
    if (e?.code === "Space" && pressed) {
      e?.preventDefault?.();
      if (!e?.repeat) {
        this.triggerJump();
        if (this.onCastCallback) {
          this.onCastCallback();
        }
      }
    }
  }

  initListeners() {
    window.addEventListener("keydown", (e) => {
      this.setKeyState(e, true);
    });

    window.addEventListener("keyup", (e) => {
      this.setKeyState(e, false);
    });

    window.addEventListener("blur", () => {
      this.clearKeys();
    });

    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          this.clearKeys();
        }
      });
    }
  }

  onCast(callback) {
    this.onCastCallback = callback;
  }

  clearKeys() {
    for (const k of Object.keys(this.keys)) {
      this.keys[k] = false;
    }
  }

  /**
   * Starts a local jump arc when grounded.
   * @returns {boolean} True if a jump was initiated.
   */
  triggerJump() {
    if (!this.isGrounded) {
      return false;
    }
    this.jumpVelocity = this.jumpSpeed;
    this.isGrounded = false;
    return true;
  }

  _stepJump(dt) {
    if (this.isGrounded && this.jumpOffset === 0.0) {
      return;
    }
    this.jumpVelocity -= this.gravity * dt;
    this.jumpOffset += this.jumpVelocity * dt;
    if (this.jumpOffset <= 0.0) {
      this.jumpOffset = 0.0;
      this.jumpVelocity = 0.0;
      this.isGrounded = true;
    }
    this.position.y = this.jumpOffset;
  }

  _stepReconcile(dt) {
    if (!this._reconcileTarget) {
      return;
    }
    const alpha = Math.min(1.0, this.reconcileLerpRate * dt);
    const dx = this._reconcileTarget.x - this.position.x;
    const dz = this._reconcileTarget.z - this.position.z;
    this.position.x += dx * alpha;
    this.position.z += dz * alpha;

    const preserveJumpY = !this.isGrounded && Math.abs(this._reconcileTarget.y) < 0.05;
    if (!preserveJumpY) {
      this.position.y += (this._reconcileTarget.y - this.position.y) * alpha;
    }

    const remainingXZ = Math.hypot(
      this._reconcileTarget.x - this.position.x,
      this._reconcileTarget.z - this.position.z
    );
    const remainingY = preserveJumpY ? 0.0 : Math.abs(this._reconcileTarget.y - this.position.y);
    if (remainingXZ < 0.01 && remainingY < 0.01) {
      this.position.x = this._reconcileTarget.x;
      this.position.z = this._reconcileTarget.z;
      if (!preserveJumpY) {
        this.position.y = this._reconcileTarget.y;
      }
      this._reconcileTarget = null;
    }
  }

  _hitsCollider(x, z, collider) {
    const r = this.playerRadius;
    return (
      x > collider.minX - r &&
      x < collider.maxX + r &&
      z > collider.minZ - r &&
      z < collider.maxZ + r
    );
  }

  _resolveCollision(nextX, nextZ) {
    const curX = this.position.x;
    const curZ = this.position.z;
    const r = this.playerRadius;

    let resolvedX = Math.max(
      this.plazaBounds.minX + r,
      Math.min(this.plazaBounds.maxX - r, nextX)
    );
    for (const c of this.colliders) {
      if (this._hitsCollider(resolvedX, curZ, c) && !this._hitsCollider(curX, curZ, c)) {
        resolvedX = curX;
        break;
      }
    }

    let resolvedZ = Math.max(
      this.plazaBounds.minZ + r,
      Math.min(this.plazaBounds.maxZ - r, nextZ)
    );
    for (const c of this.colliders) {
      if (this._hitsCollider(resolvedX, resolvedZ, c) && !this._hitsCollider(resolvedX, curZ, c)) {
        resolvedZ = curZ;
        break;
      }
    }

    return { x: resolvedX, z: resolvedZ };
  }

  /**
   * Applies camera-relative movement input in the XZ plane with optional
   * axis-separated wall-sliding collision and smooth character facing.
   *
   * @param {number} forwardInput - Forward/backward axis in [-1, 1] (+1 = camera forward).
   * @param {number} rightInput - Right/left strafe axis in [-1, 1] (+1 = camera right).
   * @param {number} dt - Delta time in seconds.
   * @param {number} [cameraYaw=0] - Active camera orbit yaw in radians.
   * @returns {{ moveX: number, moveZ: number, moving: boolean }}
   */
  applyCameraRelativeInput(forwardInput, rightInput, dt, cameraYaw = 0) {
    let fwd = Number.isFinite(forwardInput) ? forwardInput : 0.0;
    let rgt = Number.isFinite(rightInput) ? rightInput : 0.0;
    const mag = Math.hypot(fwd, rgt);
    if (mag < 1e-4) {
      return { moveX: 0.0, moveZ: 0.0, moving: false };
    }
    if (mag > 1.0) {
      fwd /= mag;
      rgt /= mag;
    }

    // Camera-relative basis vectors matching WorldRenderer orbitYaw
    const sinCam = Math.sin(cameraYaw);
    const cosCam = Math.cos(cameraYaw);
    const fwdX = -sinCam;
    const fwdZ = -cosCam;
    const rightX = cosCam;
    const rightZ = -sinCam;

    const moveX = fwdX * fwd + rightX * rgt;
    const moveZ = fwdZ * fwd + rightZ * rgt;

    const step = this.speed * dt;
    const nextX = this.position.x + moveX * step;
    const nextZ = this.position.z + moveZ * step;

    if (this.enableVillageCollision) {
      const resolved = this._resolveCollision(nextX, nextZ);
      this.position.x = resolved.x;
      this.position.z = resolved.z;
    } else {
      this.position.x = nextX;
      this.position.z = nextZ;
    }

    const targetYaw = Math.atan2(moveX, moveZ);
    const yawDiff = shortestAngleDelta(this.yaw, targetYaw);
    const turnAlpha = Math.min(1.0, this.turnSpeed * dt);
    this.yaw += yawDiff * turnAlpha;

    return { moveX, moveZ, moving: true };
  }

  /**
   * Advances player position, smooth reconciliation, and jump arc using camera-relative input.
   * @param {number} dt - Delta time in seconds.
   * @param {number} [cameraYaw=0] - Active camera orbit yaw in radians.
   */
  update(dt, cameraYaw = 0) {
    this._stepReconcile(dt);
    this._stepJump(dt);

    let forwardInput = 0.0;
    let rightInput = 0.0;

    if (this.keys.w || this.keys.arrowUp) forwardInput += 1.0;
    if (this.keys.s || this.keys.arrowDown) forwardInput -= 1.0;
    if (this.keys.d || this.keys.arrowRight) rightInput += 1.0;
    if (this.keys.a || this.keys.arrowLeft) rightInput -= 1.0;

    this.applyCameraRelativeInput(forwardInput, rightInput, dt, cameraYaw);
  }

  /**
   * Returns current kinematic snapshot for outgoing movement packet.
   */
  sample() {
    return {
      x: this.position.x,
      y: this.position.y,
      z: this.position.z,
      yaw: this.yaw,
      sequence: this.sequence++,
    };
  }

  setPosition(x, y, z) {
    this.position.x = x;
    this.position.y = y;
    this.position.z = z;
    this._reconcileTarget = null;
  }

  /**
   * Reconciles authoritative movement correction from server.
   * Corrections under 2.5m lerp smoothly; larger corrections snap immediately.
   * Preserves local jump height when the server reports ground y === 0 mid-jump.
   */
  reconcile(sequence, x, y, z) {
    if (this.sequence <= sequence) {
      this.sequence = sequence + 1;
    }

    const distXZ = Math.hypot(x - this.position.x, z - this.position.z);
    const preserveJumpY = !this.isGrounded && Math.abs(y) < 0.05;

    if (distXZ >= this.reconcileSnapDistance) {
      this.position.x = x;
      this.position.z = z;
      if (!preserveJumpY) {
        this.position.y = y;
      }
      this._reconcileTarget = null;
    } else {
      this._reconcileTarget = { x, y, z };
    }
  }
}

const FREECAM_KEY_BINDINGS = {
  w: "w",
  a: "a",
  s: "s",
  d: "d",
  c: "c",
  shift: "shift",
  arrowup: "arrowUp",
  arrowdown: "arrowDown",
  arrowleft: "arrowLeft",
  arrowright: "arrowRight",
};

const FREECAM_CODE_BINDINGS = {
  ArrowUp: "arrowUp",
  ArrowDown: "arrowDown",
  ArrowLeft: "arrowLeft",
  ArrowRight: "arrowRight",
  Space: "space",
  ShiftLeft: "shift",
  ShiftRight: "shift",
};

/**
 * Spectator Free-Cam controller for observing bot swarms and cross-node
 * migrations without moving the local player avatar.
 */
export class FreeCamController {
  constructor(options = {}) {
    this.enabled = false;
    this.position = { x: 0.0, y: 12.0, z: 22.0 };
    this.yaw = 0.0;
    this.pitch = -0.35;
    this.speed = 18.0;
    this.boostMultiplier = 2.0;
    this.turnSpeed = 2.0;
    this.isInputBlocked =
      typeof options.isInputBlocked === "function" ? options.isInputBlocked : null;
    this.keys = {
      w: false,
      a: false,
      s: false,
      d: false,
      c: false,
      shift: false,
      arrowUp: false,
      arrowDown: false,
      arrowLeft: false,
      arrowRight: false,
      space: false,
    };

    if (typeof window !== "undefined") {
      window.addEventListener("keydown", (e) => this.setKeyState(e, true));
      window.addEventListener("keyup", (e) => this.setKeyState(e, false));
      window.addEventListener("blur", () => this.clearKeys());
      if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener("visibilitychange", () => {
          if (document.hidden) {
            this.clearKeys();
          }
        });
      }
    }
  }

  setKeyState(e, pressed) {
    if (!this.enabled) return;
    if (pressed) {
      if (e?.ctrlKey || e?.metaKey || e?.altKey) {
        return;
      }
      if (this.isInputBlocked?.()) {
        return;
      }
      if (isEditableTarget(e?.target)) {
        return;
      }
    }
    const key = typeof e?.key === "string" ? e.key.toLowerCase() : "";
    const bound = FREECAM_KEY_BINDINGS[key] || FREECAM_CODE_BINDINGS[e?.code];
    if (bound) {
      this.keys[bound] = pressed;
    }
  }

  clearKeys() {
    for (const k of Object.keys(this.keys)) {
      this.keys[k] = false;
    }
  }

  activate(originPos = { x: 0, y: 0, z: 0 }, currentCameraPos = null) {
    this.enabled = true;
    this.clearKeys();
    const ox = Number(originPos?.x) || 0;
    const oy = Number(originPos?.y) || 0;
    const oz = Number(originPos?.z) || 0;

    if (
      currentCameraPos &&
      Number.isFinite(currentCameraPos.x) &&
      Number.isFinite(currentCameraPos.y) &&
      Number.isFinite(currentCameraPos.z)
    ) {
      this.position = {
        x: currentCameraPos.x,
        y: Math.max(2.0, currentCameraPos.y),
        z: currentCameraPos.z,
      };
    } else {
      this.position = { x: ox, y: oy + 10.0, z: oz + 16.0 };
    }

    const dx = ox - this.position.x;
    const dy = oy + 1.5 - this.position.y;
    const dz = oz - this.position.z;
    const horiz = Math.hypot(dx, dz) || 1.0;
    this.yaw = Math.atan2(-dx, -dz);
    this.pitch = Math.max(-1.45, Math.min(1.45, Math.atan2(dy, horiz)));
  }

  deactivate() {
    this.enabled = false;
    this.clearKeys();
  }

  applyMouseDrag(dx, dy) {
    if (!this.enabled) return;
    this.yaw -= dx * 0.005;
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - dy * 0.005));
  }

  getForwardVector() {
    const cosPitch = Math.cos(this.pitch);
    return {
      x: -Math.sin(this.yaw) * cosPitch,
      y: Math.sin(this.pitch),
      z: -Math.cos(this.yaw) * cosPitch,
    };
  }

  update(dt) {
    if (!this.enabled) return;
    if (this.keys.arrowLeft) this.yaw += this.turnSpeed * dt;
    if (this.keys.arrowRight) this.yaw -= this.turnSpeed * dt;

    const moveSpeed = this.speed * (this.keys.shift ? this.boostMultiplier : 1.0);
    let forwardInput = 0.0;
    let strafeInput = 0.0;
    let verticalInput = 0.0;

    if (this.keys.w || this.keys.arrowUp) forwardInput += 1.0;
    if (this.keys.s || this.keys.arrowDown) forwardInput -= 1.0;
    if (this.keys.d) strafeInput += 1.0;
    if (this.keys.a) strafeInput -= 1.0;
    if (this.keys.space) verticalInput += 1.0;
    if (this.keys.c) verticalInput -= 1.0;

    if (forwardInput !== 0.0) {
      const fwd = this.getForwardVector();
      this.position.x += fwd.x * forwardInput * moveSpeed * dt;
      this.position.y += fwd.y * forwardInput * moveSpeed * dt;
      this.position.z += fwd.z * forwardInput * moveSpeed * dt;
    }

    if (strafeInput !== 0.0) {
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      this.position.x += rightX * strafeInput * moveSpeed * dt;
      this.position.z += rightZ * strafeInput * moveSpeed * dt;
    }

    if (verticalInput !== 0.0) {
      this.position.y += verticalInput * moveSpeed * dt;
    }

    this.position.y = Math.max(1.0, this.position.y);
  }

  applyToCamera(camera) {
    if (!this.enabled || !camera) return;
    camera.position.set(this.position.x, this.position.y, this.position.z);
    const fwd = this.getForwardVector();
    camera.lookAt(
      this.position.x + fwd.x * 10.0,
      this.position.y + fwd.y * 10.0,
      this.position.z + fwd.z * 10.0
    );
  }
}
