<script lang="ts">
  import { onMount } from 'svelte';
  import { agentPArt } from '../../agentPArt.js';

  type AgentPFaceProps = {
    speaking?: boolean;
    size?: number;
  };

  let { speaking = false, size = 128 }: AgentPFaceProps = $props();

  let breatheElement: HTMLDivElement;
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

      // The head stays composed: no rotation or eye animation — only the
      // breathing bob and the muzzle-masked mouth frames.
      const bobPhase = Math.sin((elapsed * 2 * Math.PI) / 2.4);
      breatheElement.style.transform = `translateY(${
        ((bobPhase - 1) / 2) * 3 * amplitude
      }px)`;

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

<div
  class="agent-p-face"
  style:--agent-p-face-size={`${size}px`}
  role="img"
  aria-label={speaking ? 'Agent P the panda, speaking' : 'Agent P the panda'}
>
  <div class="head-breathe" bind:this={breatheElement}>
    <img
      class="head-frame"
      src={agentPArt.headClosed.src}
      alt=""
      aria-hidden="true"
    />
    <img
      class="head-frame mouth"
      bind:this={smallMouthElement}
      src={agentPArt.headSmall.src}
      alt=""
      aria-hidden="true"
    />
    <img
      class="head-frame mouth"
      bind:this={wideMouthElement}
      src={agentPArt.headWide.src}
      alt=""
      aria-hidden="true"
    />
  </div>
</div>

<style>
  .agent-p-face {
    position: relative;
    width: var(--agent-p-face-size);
    height: var(--agent-p-face-size);
  }

  .head-breathe {
    position: relative;
    width: 100%;
    height: 100%;
    will-change: transform;
  }

  .head-frame {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .head-frame.mouth {
    opacity: 0;
    transition: opacity 90ms ease-out;
  }
</style>