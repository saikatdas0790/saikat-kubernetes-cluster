<script lang="ts">
  import { onMount } from 'svelte';

  type TrueThreeDAgentPFaceProps = {
    speaking?: boolean;
  };

  let { speaking = true }: TrueThreeDAgentPFaceProps = $props();

  let swayElement: HTMLDivElement;
  let tiltElement: HTMLDivElement;
  let breatheElement: HTMLDivElement;
  let gazeElement: HTMLImageElement;
  let smallMouthElement: HTMLImageElement;
  let wideMouthElement: HTMLImageElement;

  onMount(() => {
    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    );
    let animationFrame = 0;
    let previousTimestamp = performance.now();
    let elapsed = 0;
    // * One amplitude envelope eases every layer in and out together, so
    // starting and stopping never snaps mid-pose.
    let amplitude = 0;
    let mouthStep = -1;

    const render = (timestamp: number) => {
      animationFrame = requestAnimationFrame(render);
      const deltaSeconds = Math.min(
        (timestamp - previousTimestamp) / 1000,
        0.1
      );
      previousTimestamp = timestamp;
      elapsed += deltaSeconds;

      const target = speaking && !reducedMotion.matches ? 1 : 0;
      const easingRate = target > amplitude ? 0.9 : 1.4;
      amplitude +=
        (target - amplitude) * (1 - Math.exp(-easingRate * deltaSeconds));
      if (Math.abs(target - amplitude) < 0.001) {
        amplitude = target;
      }

      // Match the Rive 2.5D variant: one 2.4s sway+bob cycle, 1.8s gaze.
      const swayPhase = Math.sin((elapsed * 2 * Math.PI) / 2.4);
      swayElement.style.transform = `rotateY(${swayPhase * 4 * amplitude}deg)`;
      tiltElement.style.transform = `rotateX(${
        Math.sin((elapsed * 2 * Math.PI) / 16) * 0.5 * amplitude
      }deg)`;
      breatheElement.style.transform = `translateY(${
        ((swayPhase - 1) / 2) * 3 * amplitude
      }px)`;
      gazeElement.style.transform = `translateX(${
        Math.sin((elapsed * 2 * Math.PI) / 1.8) * 0.3 * amplitude
      }%)`;

      const cyclePosition = (elapsed % 0.66) / 0.66;
      const nextMouthStep =
        amplitude > 0.35
          ? cyclePosition < 0.34
            ? 0
            : cyclePosition < 0.67
              ? 1
              : 2
          : 0;
      if (nextMouthStep !== mouthStep) {
        mouthStep = nextMouthStep;
        smallMouthElement.style.opacity = mouthStep === 1 ? '1' : '0';
        wideMouthElement.style.opacity = mouthStep === 2 ? '1' : '0';
      }
    };
    animationFrame = requestAnimationFrame(render);

    return () => cancelAnimationFrame(animationFrame);
  });
</script>

<div class="rendered-head">
  <div class="head-sway" bind:this={swayElement}>
    <div class="head-tilt" bind:this={tiltElement}>
      <div class="head-breathe" bind:this={breatheElement}>
        <img
          class="head-frame closed"
          src="/agent-p/agent-p-head-closed.webp"
          alt=""
          aria-hidden="true"
        />
        <img
          class="head-frame eyes"
          bind:this={gazeElement}
          src="/agent-p/agent-p-head-closed.webp"
          alt=""
          aria-hidden="true"
        />
        <img
          class="head-frame mouth"
          bind:this={smallMouthElement}
          src="/agent-p/agent-p-head-small.webp"
          alt=""
          aria-hidden="true"
        />
        <img
          class="head-frame mouth"
          bind:this={wideMouthElement}
          src="/agent-p/agent-p-head-wide.webp"
          alt=""
          aria-hidden="true"
        />
      </div>
    </div>
  </div>
</div>

<style>
  .rendered-head {
    width: 100%;
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: 999px;
    perspective: 700px;
  }

  .head-sway,
  .head-tilt,
  .head-breathe {
    width: 100%;
    height: 100%;
    transform-style: preserve-3d;
    will-change: transform;
  }

  .head-breathe {
    position: relative;
  }

  .head-frame {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .head-frame.eyes {
    /* * A duplicate of the base frame masked to the eye band; translating it
       a fraction of a percent reads as the gaze shifting without new art. */
    -webkit-mask-image: radial-gradient(
      ellipse 34% 13% at 50% 44%,
      black 55%,
      transparent 100%
    );
    mask-image: radial-gradient(
      ellipse 34% 13% at 50% 44%,
      black 55%,
      transparent 100%
    );
    will-change: transform;
  }

  .head-frame.mouth {
    /* ! Mouth layers are masked to the muzzle so generation drift in the
       eyes and fur can never flicker between frames. */
    -webkit-mask-image: radial-gradient(
      ellipse 26% 22% at 50% 66%,
      black 62%,
      transparent 100%
    );
    mask-image: radial-gradient(
      ellipse 26% 22% at 50% 66%,
      black 62%,
      transparent 100%
    );
    opacity: 0;
    transition: opacity 90ms ease-out;
  }
</style>