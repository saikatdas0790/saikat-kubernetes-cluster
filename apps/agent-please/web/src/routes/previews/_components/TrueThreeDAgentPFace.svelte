<script lang="ts">
  import { onMount } from 'svelte';
  import * as THREE from 'three';

  type TrueThreeDAgentPFaceProps = {
    speaking?: boolean;
  };

  let { speaking = true }: TrueThreeDAgentPFaceProps = $props();
  let container: HTMLDivElement;

  onMount(() => {
    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true
    });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    camera.position.set(0, 0.2, 6.2);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x34433d, 2.4));
    const keyLight = new THREE.DirectionalLight(0xffffff, 3.2);
    keyLight.position.set(3, 4, 5);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xb8e8d5, 1.4);
    fillLight.position.set(-3, 1, 3);
    scene.add(fillLight);

    const panda = new THREE.Group();
    panda.position.y = -0.1;
    scene.add(panda);

    const sphere = new THREE.SphereGeometry(1, 48, 32);
    const materials = {
      black: new THREE.MeshStandardMaterial({
        color: 0x17211f,
        roughness: 0.72
      }),
      innerEar: new THREE.MeshStandardMaterial({
        color: 0x343e46,
        roughness: 0.8
      }),
      fur: new THREE.MeshStandardMaterial({
        color: 0xe5d7c6,
        roughness: 0.88
      }),
      cream: new THREE.MeshStandardMaterial({
        color: 0xf7f3e8,
        roughness: 0.82
      }),
      eyeWhite: new THREE.MeshStandardMaterial({
        color: 0xfafffc,
        roughness: 0.35
      }),
      iris: new THREE.MeshStandardMaterial({
        color: 0x2a6f6b,
        roughness: 0.35
      }),
      pupil: new THREE.MeshStandardMaterial({
        color: 0x102421,
        roughness: 0.3
      }),
      highlight: new THREE.MeshBasicMaterial({ color: 0xfafffc }),
      nose: new THREE.MeshStandardMaterial({
        color: 0x17211f,
        roughness: 0.45
      }),
      mouth: new THREE.MeshStandardMaterial({
        color: 0x5e1f24,
        roughness: 0.65
      }),
      tongue: new THREE.MeshStandardMaterial({
        color: 0xf27d6d,
        roughness: 0.65
      }),
      shirt: new THREE.MeshStandardMaterial({
        color: 0xfffcf6,
        roughness: 0.8
      }),
      bowTie: new THREE.MeshStandardMaterial({
        color: 0x10151a,
        roughness: 0.55
      }),
      gold: new THREE.MeshStandardMaterial({
        color: 0xd9a62e,
        metalness: 0.55,
        roughness: 0.35
      })
    };

    const addEllipsoid = (
      parent: THREE.Object3D,
      material: THREE.Material,
      position: [number, number, number],
      scale: [number, number, number]
    ) => {
      const mesh = new THREE.Mesh(sphere, material);
      mesh.position.set(...position);
      mesh.scale.set(...scale);
      parent.add(mesh);
      return mesh;
    };

    const body = new THREE.Group();
    body.position.y = -1.25;
    panda.add(body);
    addEllipsoid(body, materials.black, [0, 0, 0], [0.92, 0.82, 0.58]);
    addEllipsoid(body, materials.shirt, [0, 0.18, 0.48], [0.42, 0.55, 0.16]);
    addEllipsoid(body, materials.bowTie, [-0.18, 0.48, 0.62], [0.24, 0.14, 0.09]);
    addEllipsoid(body, materials.bowTie, [0.18, 0.48, 0.62], [0.24, 0.14, 0.09]);
    addEllipsoid(body, materials.gold, [0.42, 0.18, 0.62], [0.07, 0.07, 0.04]);

    const head = new THREE.Group();
    head.position.y = 0.25;
    panda.add(head);

    addEllipsoid(head, materials.black, [-0.78, 0.82, -0.08], [0.4, 0.4, 0.34]);
    addEllipsoid(head, materials.black, [0.78, 0.82, -0.08], [0.4, 0.4, 0.34]);
    addEllipsoid(head, materials.innerEar, [-0.78, 0.82, 0.15], [0.23, 0.23, 0.12]);
    addEllipsoid(head, materials.innerEar, [0.78, 0.82, 0.15], [0.23, 0.23, 0.12]);
    addEllipsoid(head, materials.fur, [0, 0.22, 0], [1, 0.96, 0.88]);
    addEllipsoid(head, materials.cream, [0, 0.16, 0.16], [0.88, 0.86, 0.76]);

    const leftPatch = addEllipsoid(
      head,
      materials.black,
      [-0.38, 0.4, 0.77],
      [0.27, 0.36, 0.16]
    );
    leftPatch.rotation.z = -0.28;
    const rightPatch = addEllipsoid(
      head,
      materials.black,
      [0.38, 0.4, 0.77],
      [0.27, 0.36, 0.16]
    );
    rightPatch.rotation.z = 0.28;

    addEllipsoid(head, materials.eyeWhite, [-0.37, 0.43, 0.94], [0.16, 0.18, 0.09]);
    addEllipsoid(head, materials.eyeWhite, [0.37, 0.43, 0.94], [0.16, 0.18, 0.09]);
    addEllipsoid(head, materials.iris, [-0.35, 0.43, 1.02], [0.1, 0.11, 0.05]);
    addEllipsoid(head, materials.iris, [0.35, 0.43, 1.02], [0.1, 0.11, 0.05]);
    addEllipsoid(head, materials.pupil, [-0.34, 0.43, 1.065], [0.055, 0.065, 0.025]);
    addEllipsoid(head, materials.pupil, [0.34, 0.43, 1.065], [0.055, 0.065, 0.025]);
    addEllipsoid(head, materials.highlight, [-0.38, 0.48, 1.095], [0.025, 0.025, 0.015]);
    addEllipsoid(head, materials.highlight, [0.3, 0.48, 1.095], [0.025, 0.025, 0.015]);

    addEllipsoid(head, materials.cream, [0, -0.08, 0.83], [0.43, 0.3, 0.2]);
    addEllipsoid(head, materials.nose, [0, 0.05, 1.03], [0.14, 0.1, 0.07]);

    const jaw = new THREE.Group();
    jaw.position.set(0, -0.18, 0.94);
    head.add(jaw);
    const mouth = addEllipsoid(
      jaw,
      materials.mouth,
      [0, 0, 0],
      [0.28, 0.025, 0.05]
    );
    const tongue = addEllipsoid(
      jaw,
      materials.tongue,
      [0, -0.03, 0.045],
      [0.16, 0.035, 0.025]
    );
    addEllipsoid(jaw, materials.cream, [0, -0.18, -0.08], [0.38, 0.2, 0.16]);

    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    );
    let animationFrame = 0;
    const timer = new THREE.Timer();
    timer.connect(document);

    const resize = () => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(height, 1);
      camera.updateProjectionMatrix();
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    resize();

    const render = (timestamp: number) => {
      animationFrame = requestAnimationFrame(render);
      timer.update(timestamp);
      const elapsed = timer.getElapsed();
      const isAnimating = speaking && !reducedMotion.matches;
      const speechEnergy = isAnimating
        ? Math.max(
            0,
            Math.min(
              1,
              0.55 + 0.35 * Math.sin(elapsed * 11)
                + 0.2 * Math.sin(elapsed * 17.3)
            )
          )
        : 0;
      mouth.scale.set(
        0.26 + speechEnergy * 0.06,
        0.025 + speechEnergy * 0.18,
        0.05
      );
      tongue.visible = speechEnergy > 0.18;
      tongue.scale.set(
        0.16,
        0.025 + speechEnergy * 0.045,
        0.025
      );
      jaw.rotation.x = speechEnergy * 0.16;
      jaw.position.y = -0.18 - speechEnergy * 0.05;
      panda.rotation.y = isAnimating
        ? Math.sin(elapsed * 0.7) * 0.07
        : -0.08;
      panda.position.y = isAnimating
        ? -0.1 + Math.sin(elapsed * 1.2) * 0.025
        : -0.1;
      renderer.render(scene, camera);
    };
    render(performance.now());

    return () => {
      cancelAnimationFrame(animationFrame);
      timer.disconnect();
      timer.dispose();
      resizeObserver.disconnect();
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const objectMaterials = Array.isArray(object.material)
            ? object.material
            : [object.material];
          objectMaterials.forEach((material) => material.dispose());
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  });
</script>

<div
  class="true-3d-face"
  bind:this={container}
  role="img"
  aria-label={speaking
    ? 'Agent P 3D face, speaking'
    : 'Agent P 3D face'}
></div>

<style>
  .true-3d-face {
    width: 100%;
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: 999px;
  }

  .true-3d-face :global(canvas) {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>