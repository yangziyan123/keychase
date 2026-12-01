import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { createCutaway, FOREGROUND_LAYER, STREET_BUILDING_LAYER } from "./cutaway.js";
import { createChaseInteractions } from "./chase-interactions.js";
import { createEndlessStreet } from "./endless.js";
import { PEDESTRIAN_MODELS } from "./pedestrians.js";
import { CHUNK_LENGTH, STREET_HALF_DEPTH } from "./route.js";

const easing = (value) => THREE.MathUtils.smoothstep(value, 0, 1);
const gesture = (elapsed, duration, easeIn, easeOut) =>
  easing(elapsed / easeIn) * easing((duration - elapsed) / easeOut);
const POLICE_DANGER_DISTANCE = 10;
const CALLOUT_DURATION = 1.05;

class Runner {
  constructor(model, lane) {
    this.model = model;
    this.lane = lane;
    this.parts = {};
    this.rotate = new THREE.Euler();
    this.extra = new THREE.Quaternion();
    this.reset();
    model.traverse((object) => {
      if (object.isMesh) {
        object.receiveShadow = true;
      }
      const name = object.name.replace(/[^a-z]/gi, "").toLowerCase();
      const prefix = ["head", "torso", "arml", "armr", "legl", "legr"].find((part) => name.startsWith(part));
      if (prefix && !this.parts[prefix]) this.parts[prefix] = { object, rest: object.quaternion.clone() };
    });
    if (Object.keys(this.parts).length !== 6) throw new Error("The runner model is missing a movable body part");

    // The Blender display poses have different fore-aft offsets on each side.
    for (const [left, right] of [["arml", "armr"], ["legl", "legr"]]) {
      const pair = [this.parts[left], this.parts[right]];
      const depth = (pair[0].object.position.z + pair[1].object.position.z) / 2;
      for (const { object, rest } of pair) {
        object.position.z = depth;
        this.rotate.setFromQuaternion(rest, "YXZ").x = 0;
        rest.setFromEuler(this.rotate);
      }
    }
  }

  pose(name, x, y = 0, z = 0) {
    const { object, rest } = this.parts[name];
    this.rotate.set(x, y, z, "YXZ");
    object.quaternion.copy(rest).multiply(this.extra.setFromEuler(this.rotate));
  }

  reset() {
    this.stride = 0;
  }

  update(position, origin, velocity, elapsed, seconds, {
    look = 0, signal = 0, reach = 0, reachSide = 1, evade = 0,
    wave = 0, flutter = 0, surrender = 0, turn = 0, stumble = 0,
  }) {
    const motion = Math.min(1, velocity / 3) * easing(elapsed / .15);
    const cadence = Math.min(2.8, 1.35 + velocity * .145);
    if (velocity > 0) this.stride += seconds * cadence * 2 * Math.PI;
    const stride = Math.sin(this.stride) * motion;
    const legSwing = stride * (.45 + .16 * Math.min(1, velocity / 9));
    const armSwing = -stride * .53;
    // Compensate for the rear boot's toe dipping as that leg swings back.
    const toeDrop = .52 * Math.abs(Math.sin(legSwing)) - .73 * (1 - Math.cos(legSwing));
    const lift = Math.cos(this.stride) ** 2 * .035 * motion;
    this.model.position.set(position.x - origin.x, .047 + toeDrop + lift - .12 * evade, position.z - origin.z);
    this.model.rotation.y = Math.atan2(position.dx, position.dz) + turn;
    this.pose("legl", legSwing);
    this.pose("legr", -legSwing);
    this.pose("arml", armSwing * (1 - wave - surrender) - 2.62 * surrender - .92 * stumble,
      .23 * wave, (-2.54 + flutter) * wave - .33 * surrender + .28 * evade - .62 * Math.abs(stumble));
    const rightGesture = Math.max(signal, reach, surrender);
    this.pose("armr", -armSwing * (1 - rightGesture) - 1.85 * signal - 1.45 * reach - 2.62 * surrender - .73 * stumble,
      .42 * reach * reachSide, .22 * signal + .33 * surrender - .23 * evade + .49 * Math.abs(stumble));
    this.pose("torso", .09 * motion + .34 * evade + .23 * reach + .61 * stumble,
      .27 * look, .029 * stride * motion - .17 * evade);
    this.pose("head", -.035 * motion - .16 * evade + .28 * stumble, 1.66 * look);
  }
}

function sideToward(position, target) {
  return (target.x - position.x) * position.dz - (target.z - position.z) * position.dx < 0 ? -1 : 1;
}

function shiftLane(position, amount) {
  position.x -= position.dz * amount;
  position.z += position.dx * amount;
}

function placeShadow(shadow, runner, { dx, dz }) {
  const { x, z } = runner.model.position;
  shadow.position.set(x + .10 * dx + .12 * dz, .061, z + .10 * dz - .12 * dx);
  shadow.rotation.z = -Math.atan2(dz, dx);
}

function contactShadows(scene, count) {
  const size = 64;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const radius = Math.hypot((2 * x + 1) / size - 1, (2 * y + 1) / size - 1);
      const offset = (size * y + x) * 4;
      pixels.set([255, 255, 255, Math.round(255 * (1 - easing(radius)) ** 2)], offset);
    }
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const geometry = new THREE.PlaneGeometry(1, 1);
  const material = new THREE.MeshBasicMaterial({ color: "#263b47", map, opacity: .54, transparent: true, depthWrite: false });
  return Array.from({ length: count }, () => {
    const shadow = new THREE.Mesh(geometry, material);
    shadow.rotation.x = -Math.PI / 2;
    shadow.scale.set(1.72, 1.25, 1);
    scene.add(shadow);
    return shadow;
  });
}

function drawPedestrian(runner, shadow, encounter, route, chase, origin, delta) {
  const ahead = encounter.at - chase.thief;
  const passed = encounter.passedAt !== undefined;
  const age = passed ? chase.elapsed - encounter.passedAt : 0;
  if (ahead > 48 || age > 1.3) return;
  const crossingStart = Math.min(16, encounter.promptDistance);
  const crossing = crossingStart ? easing((crossingStart - ahead) / (crossingStart - 2)) : 0;
  const yielding = encounter.greeted ? easing((12 - ahead) / 10) : 0;
  const leaving = passed ? easing(age / 1.3) : 0;
  const impact = passed && encounter.promptDistance && !encounter.greeted ? gesture(age, .78, .06, .42) : 0;
  const lane = encounter.side * (2.65 * (1 - crossing) + 1.45 * yielding + 1.7 * leaving + 1.12 * impact);
  // The pedestrian walks along the street before stepping across the player's lane.
  const walkUp = Math.min(8, Math.max(0, ahead * .4));
  const position = route.sample(encounter.at - walkUp + .48 * impact, runner.lane + lane);
  const { dx, dz } = position;
  const across = encounter.side * (.65 - 1.3 * Math.max(yielding, leaving));
  const walkingAlong = walkUp > 0 && walkUp < 8;
  const along = walkingAlong ? 1 - crossing * 1.6 : -1;
  position.dx = along * dx + dz * across;
  position.dz = along * dz - dx * across;
  const walking = walkingAlong || (crossing > 0 && crossing < 1) || (leaving > 0 && leaving < 1);
  runner.model.visible = shadow.visible = true;
  runner.update(position, origin, walking ? 1.25 : 0, chase.elapsed, delta, {
    wave: yielding * (1 - leaving),
    flutter: Math.sin(chase.elapsed * 18) * .19,
    stumble: -impact,
    turn: encounter.side * impact * .55,
  });
  placeShadow(shadow, runner, position);
}

export async function createStreet(view) {
  const callout = view.querySelector(".police-callout");
  const pedestrianCallout = view.querySelector(".pedestrian-callout");
  const rewardPanel = view.parentElement.querySelector(".bend-rewards");
  const compactHud = matchMedia("(max-width: 720px), (max-height: 650px)");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.01;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.setAttribute("aria-hidden", "true");
  view.prepend(renderer.domElement);
  const cutaway = createCutaway(renderer);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#a6ccbd");
  scene.add(new THREE.HemisphereLight("#f4fbf6", "#98a8a0", 1.69));
  const sun = new THREE.DirectionalLight("#fff2db", 1.94);
  sun.position.set(-23, 38, 25);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(Math.min(3072, renderer.capabilities.maxTextureSize));
  Object.assign(sun.shadow.camera, { left: -43, right: 43, top: 32, bottom: -32, near: 1, far: 104 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -.00045;
  sun.shadow.normalBias = .045;
  sun.shadow.radius = 3.1;
  sun.shadow.intensity = .83;
  sun.shadow.autoUpdate = false;
  const fill = new THREE.DirectionalLight("#e5f3ff", .66);
  fill.position.set(14, 10, 18);
  scene.add(sun, sun.target, fill);

  const land = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshStandardMaterial({ color: "#a7c8b5" }));
  land.rotation.x = -Math.PI / 2;
  land.position.y = -.27;
  land.receiveShadow = true;
  scene.add(land);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .08, 130);
  camera.layers.enable(FOREGROUND_LAYER);
  camera.layers.enable(STREET_BUILDING_LAYER);
  const focus = new THREE.Vector3(0, 2.31, -1.16);
  const cameraOffset = new THREE.Vector3(15, 22, 30);
  const cameraRight = new THREE.Vector3(cameraOffset.z, 0, -cameraOffset.x).normalize();
  const viewProjection = new THREE.Matrix4();
  const cameraFrustum = new THREE.Frustum();
  const policeBounds = new THREE.Sphere(new THREE.Vector3(), 1.4);
  const calloutPosition = new THREE.Vector3();
  const sightRay = new THREE.Raycaster();
  const sightPoint = new THREE.Vector3();
  const sightProjected = new THREE.Vector3();
  const sightScreen = new THREE.Vector2();
  let nextSightCheck = 0;
  let visibleRouteRadius = 55;
  let route;
  let follow;
  let interactions;
  let lookSide = -1;
  let policeSide = 1;
  let lastAction = null;
  let shadowCenter;
  let collisionFlash = 0;

  function resize() {
    const bounds = view.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const aspect = bounds.width / bounds.height;
    const density = Math.min(Math.max(devicePixelRatio, 1.25), 2, Math.sqrt(2_600_000 / (bounds.width * bounds.height)));
    renderer.setPixelRatio(density);
    renderer.setSize(Math.round(bounds.width), Math.round(bounds.height), false);
    cutaway.resize();
    const span = THREE.MathUtils.clamp(50 / aspect, 22, 27) / 1.15;
    camera.left = -span * aspect / 2;
    camera.right = span * aspect / 2;
    camera.top = span / 2;
    camera.bottom = -span / 2;
    camera.updateProjectionMatrix();
    // Load around the curve as well as along the current road segment.
    visibleRouteRadius = Math.max(55, Math.hypot(camera.right, camera.top) * 1.5 + STREET_HALF_DEPTH);
  }
  new ResizeObserver(resize).observe(view);
  resize();

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const files = ["thief", "police", "modules", "pedestrians"];
  const [thiefModel, policeModel, modules, pedestrians] = await Promise.all(files.map((file) =>
    loader.loadAsync(`${import.meta.env.BASE_URL}scene/${file}.glb`)));
  const endless = createEndlessStreet(modules.scene);
  scene.add(endless.world, thiefModel.scene, policeModel.scene, pedestrians.scene);
  const thief = new Runner(thiefModel.scene, .34);
  const police = new Runner(policeModel.scene, -.46);
  const pedestrianRunners = new Map(pedestrians.scene.children.map((model) =>
    [model.userData.pedestrianId, new Runner(model, thief.lane)]));
  if (PEDESTRIAN_MODELS.some((id) => !pedestrianRunners.has(id))) throw new Error("A pedestrian model is missing");
  const [thiefShadow, policeShadow, pedestrianShadow, recentShadow] = contactShadows(scene, 4);
  for (const shadow of [pedestrianShadow, recentShadow]) shadow.scale.set(1.04, .81, 1);
  sun.shadow.needsUpdate = true;

  function canSeePedestrian(model) {
    sightProjected.copy(model.position).y += .9;
    sightProjected.project(camera);
    if (Math.abs(sightProjected.x) > .92 || sightProjected.y < -.88 || sightProjected.y > .82) return false;

    // The compact layout moves the reward panel below the street as soon as the greeting appears.
    const rewardBounds = compactHud.matches || rewardPanel.hidden ? null : rewardPanel.getBoundingClientRect();
    const viewBounds = rewardBounds && view.getBoundingClientRect();
    // The cutaway removes building layers. Check the HUD and remaining street props.
    endless.world.updateMatrixWorld(true);
    for (const height of [1.2, 1.8]) {
      sightPoint.copy(model.position).y += height;
      sightProjected.copy(sightPoint).project(camera);
      if (Math.abs(sightProjected.y) > .95) continue;
      if (rewardBounds) {
        const screenX = viewBounds.left + (sightProjected.x + 1) * viewBounds.width / 2;
        const screenY = viewBounds.top + (1 - sightProjected.y) * viewBounds.height / 2;
        if (screenX >= rewardBounds.left && screenX <= rewardBounds.right
            && screenY >= rewardBounds.top && screenY <= rewardBounds.bottom) continue;
      }
      sightRay.setFromCamera(sightScreen.set(sightProjected.x, sightProjected.y), camera);
      sightRay.far = sightRay.ray.origin.distanceTo(sightPoint);
      if (sightRay.intersectObject(endless.world, true).length === 0) return true;
    }
    return false;
  }

  return {
    reset(seed, nextRoute) {
      endless.reset(seed);
      route = nextRoute;
      follow = undefined;
      interactions = createChaseInteractions();
      lastAction = null;
      callout.hidden = true;
      pedestrianCallout.hidden = true;
      nextSightCheck = 0;
      shadowCenter = undefined;
      thief.reset();
      police.reset();
      for (const runner of pedestrianRunners.values()) runner.reset();
    },
    draw(chase, delta) {
      const advancing = chase.phase === "running";
      const { action, age } = interactions.update(chase);
      const signal = action === "call" ? gesture(age, .82, .13, .25) : 0;
      const reach = action === "reach" ? gesture(age, .68, .09, .25) : 0;
      const evade = action === "reach" ? gesture(age - .07, .6, .10, .23) : 0;
      const wave = action === "breakaway" ? gesture(age, 1.18, .19, .28) : 0;
      const caught = action === "caught";
      const thiefPosition = route.sample(chase.thief, thief.lane);
      const policePosition = route.sample(chase.police, police.lane);
      if (caught) {
        // Put the officer beside the thief so their final poses are readable from this camera.
        const behind = thiefPosition.dx * cameraRight.x + thiefPosition.dz * cameraRight.z < 0 ? 1 : -1;
        policePosition.dx = -behind * cameraRight.x;
        policePosition.dz = -behind * cameraRight.z;
        policePosition.x = thiefPosition.x - 1.16 * policePosition.dx;
        policePosition.z = thiefPosition.z - 1.16 * policePosition.dz;
      }
      if (action !== lastAction || age === 0) {
        lookSide = sideToward(thiefPosition, policePosition);
        policeSide = sideToward(policePosition, thiefPosition);
        lastAction = action;
      }
      const glance = action === "call" ? gesture(age - .08, .94, .16, .24) : wave || .55 * evade;
      // Rebase both world axes around the player while the camera keeps its world-space offset.
      const origin = {
        x: Math.floor(thiefPosition.x / CHUNK_LENGTH) * CHUNK_LENGTH,
        z: Math.floor(thiefPosition.z / CHUNK_LENGTH) * CHUNK_LENGTH,
      };
      const targetX = thiefPosition.x + thiefPosition.dz * thief.lane + 2.9;
      const targetZ = thiefPosition.z - thiefPosition.dx * thief.lane - 1.16;
      follow ??= { x: targetX, z: targetZ };
      const response = 1 - Math.exp(-6 * delta);
      follow.x = THREE.MathUtils.lerp(follow.x, targetX, response);
      follow.z = THREE.MathUtils.lerp(follow.z, targetZ, response);
      const loadedNewChunks = endless.update(route, chase.police,
        chase.thief - visibleRouteRadius, chase.thief + visibleRouteRadius, origin);
      const animationDelta = advancing ? delta : 0;
      const { pedestrian, recentPedestrian, greetingOffer } = chase;
      const passing = recentPedestrian && chase.thief - recentPedestrian.at < 9 ? recentPedestrian : pedestrian;
      const dodge = passing.greeted ? easing((9 - Math.abs(passing.at - chase.thief)) / 7) : 0;
      const collisionAge = recentPedestrian?.promptDistance && !recentPedestrian.greeted
        ? chase.elapsed - recentPedestrian.passedAt : Infinity;
      const bump = gesture(collisionAge, .96, .055, .45);
      shiftLane(thiefPosition, lookSide * .52 * evade);
      shiftLane(thiefPosition, -passing.side * (.80 * dodge + .63 * bump));
      shiftLane(policePosition, -policeSide * .20 * reach);
      thief.update(thiefPosition, origin, chase.runningSpeed, chase.elapsed, animationDelta, {
        look: lookSide * (caught ? .66 : glance),
        wave: Math.max(wave, .8 * dodge),
        flutter: Math.sin(age * 20) * .25,
        evade: Math.max(evade, bump * .56),
        stumble: caught ? 0 : bump,
        surrender: caught ? 1 : 0,
        turn: caught ? .20 * lookSide : -passing.side * .43 * bump,
      });
      police.update(policePosition, origin, chase.policeSpeed, chase.elapsed, animationDelta, {
        signal,
        reach: caught ? .9 : reach,
        reachSide: caught ? 0 : policeSide,
        turn: policeSide * .18 * reach,
      });
      placeShadow(thiefShadow, thief, thiefPosition);
      placeShadow(policeShadow, police, policePosition);
      for (const runner of pedestrianRunners.values()) runner.model.visible = false;
      pedestrianShadow.visible = recentShadow.visible = false;
      const upcomingRunner = pedestrianRunners.get(pedestrian.model);
      const recentRunner = recentPedestrian ? pedestrianRunners.get(recentPedestrian.model) : null;
      drawPedestrian(upcomingRunner, pedestrianShadow, pedestrian, route, chase, origin, animationDelta);
      if (recentRunner) drawPedestrian(recentRunner, recentShadow, recentPedestrian, route, chase, origin, animationDelta);

      focus.set(follow.x - origin.x, 2.31, follow.z - origin.z);
      const flash = chase.phase === "paused" ? 0 : Math.max(0, 1 - collisionAge / .42);
      if (collisionFlash !== flash) {
        collisionFlash = flash;
        view.dataset.impact = String(flash > 0);
        view.style.setProperty("--collision-flash", flash);
      }
      if (advancing && !reducedMotion.matches && collisionAge < .29) {
        const impulse = (1 - collisionAge / .29) ** 2;
        focus.addScaledVector(cameraRight, Math.cos(collisionAge * 51) * .48 * impulse);
        focus.y += Math.sin(collisionAge * 67) * .21 * impulse;
      }
      const lightX = Math.round(follow.x / 16) * 16 - origin.x;
      const lightZ = Math.round(follow.z / 16) * 16 - origin.z;
      if (lightX !== shadowCenter?.x || lightZ !== shadowCenter?.z || loadedNewChunks) {
        shadowCenter = { x: lightX, z: lightZ };
        sun.position.set(lightX - 23, 38, lightZ + 25);
        sun.target.position.set(lightX, 0, lightZ);
        sun.shadow.needsUpdate = true;
      }
      camera.position.copy(focus).add(cameraOffset);
      camera.lookAt(focus);
      camera.updateMatrixWorld();
      cameraFrustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      policeBounds.center.copy(police.model.position).y += 1.18;
      let warning = "none";
      if (cameraFrustum.intersectsSphere(policeBounds)) {
        warning = chase.gap <= POLICE_DANGER_DISTANCE ? "danger" : "caution";
      }
      const calling = advancing && action === "call" && age < CALLOUT_DURATION && warning !== "none";
      callout.hidden = !calling;
      if (calling) {
        calloutPosition.copy(police.model.position).y += 2.72;
        calloutPosition.project(camera);
        callout.style.left = `${(calloutPosition.x + 1) * 50}%`;
        callout.style.top = `${(1 - calloutPosition.y) * 50}%`;
      }
      calloutPosition.copy(upcomingRunner.model.position).y += 2.55;
      calloutPosition.project(camera);
      const { x: markerX, y: markerY } = calloutPosition;
      const canMarkPedestrian = advancing && upcomingRunner.model.visible
        && Math.abs(markerX) < .91 && markerY > -.94 && markerY < .82;
      let pedestrianInSight = false;
      if (canMarkPedestrian && !pedestrian.promptDistance && chase.elapsed >= nextSightCheck) {
        nextSightCheck = chase.elapsed + .10;
        pedestrianInSight = canSeePedestrian(upcomingRunner.model);
      }
      const notice = chase.pedestrianNotice;
      if (greetingOffer || pedestrianInSight || (notice?.outcome === "avoided" && chase.elapsed < notice.until)) {
        calloutPosition.copy(thief.model.position).y += 2.25;
        calloutPosition.project(camera);
        view.style.setProperty("--pedestrian-x", `${(calloutPosition.x + 1) * 50}%`);
        view.style.setProperty("--pedestrian-y", `${(1 - calloutPosition.y) * 50}%`);
      }
      const pedestrianVisible = canMarkPedestrian && (greetingOffer || pedestrianInSight);
      pedestrianCallout.hidden = !pedestrianVisible;
      if (pedestrianVisible) {
        pedestrianCallout.style.left = `${(markerX + 1) * 50}%`;
        pedestrianCallout.style.top = `${(1 - markerY) * 50}%`;
      }
      cutaway.render(scene, camera, thief.model, upcomingRunner.model, recentRunner?.model);
      return { warning, pedestrianInSight };
    },
  };
}
