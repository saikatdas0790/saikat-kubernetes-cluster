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
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
    camera.position.set(0, 0, 5);

    const loader = new THREE.TextureLoader();
    const frameSources = [
      '/agent-p/agent-p-head-closed.webp',
      '/agent-p/agent-p-head-small.webp',
      '/agent-p/agent-p-head-wide.webp'
    ];
    const textures = frameSources.map((source) => {
      const texture = loader.load(source);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });

    // * The relief displacement turns the flat render into a rounded head:
    // bright muzzle fur sits forward, dark patches and the background recede.
    const headGeometry = new THREE.PlaneGeometry(2.9, 2.9, 128, 128);
    const headMaterial = new THREE.MeshStandardMaterial({
      map: textures[0],
      displacementMap: textures[0],
      displacementScale: 0.55,
      displacementBias: -0.28,
      roughness: 1,
      metalness: 0,
      transparent: true
    });
    scene.add(new THREE.AmbientLight(0xffffff, 2.6));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.4);
    keyLight.position.set(1.5, 2, 4);
    scene.add(keyLight);
    const head = new THREE.Mesh(headGeometry, headMaterial);
    scene.add(head);

    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    );
    const timer = new THREE.Timer();
    timer.connect(document);
    let animationFrame = 0;
    let mouthFrame = 0;
    let lastMouthSwitch = 0;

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

      if (isAnimating) {
        // Mouth cadence follows a speech-like energy envelope rather than a
        // metronome, so the talking reads naturally.
        const energy =
          0.5 +
          0.35 * Math.sin(elapsed * 9.4) +
          0.25 * Math.sin(elapsed * 15.7);
        if (elapsed - lastMouthSwitch > 0.09) {
          const nextFrame = energy > 0.72 ? 2 : energy > 0.38 ? 1 : 0;
          if (nextFrame !== mouthFrame) {
            mouthFrame = nextFrame;
            headMaterial.map = textures[mouthFrame];
            headMaterial.displacementMap = textures[mouthFrame];
            headMaterial.needsUpdate = true;
          }
          lastMouthSwitch = elapsed;
        }
        head.rotation.y = Math.sin(elapsed * 0.6) * 0.14;
        head.rotation.x = Math.sin(elapsed * 0.9) * 0.03;
        head.position.y = Math.sin(elapsed * 1.3) * 0.03;
        const nod = Math.max(0, Math.sin(elapsed * 9.4)) * 0.012;
        head.scale.setScalar(1 + nod);
      } else {
        if (mouthFrame !== 0) {
          mouthFrame = 0;
          headMaterial.map = textures[0];
          headMaterial.displacementMap = textures[0];
          headMaterial.needsUpdate = true;
        }
        head.rotation.y = 0;
        head.rotation.x = 0;
        head.position.y = 0;
        head.scale.setScalar(1);
      }

      renderer.render(scene, camera);
    };
    render(performance.now());

    return () => {
      cancelAnimationFrame(animationFrame);
      timer.disconnect();
      timer.dispose();
      resizeObserver.disconnect();
      headGeometry.dispose();
      headMaterial.dispose();
      textures.forEach((texture) => texture.dispose());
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
    ? 'Agent P 3D talking head, speaking'
    : 'Agent P 3D talking head'}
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