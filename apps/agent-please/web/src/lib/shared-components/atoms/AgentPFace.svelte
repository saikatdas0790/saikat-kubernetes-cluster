<script lang="ts">
  import { agentPArt } from '../../agentPArt.js';

  type AgentPFaceProps = {
    speaking?: boolean;
    size?: number;
  };

  let { speaking = false, size = 128 }: AgentPFaceProps = $props();
</script>

<div
  class="agent-p-face"
  class:speaking
  style:--agent-p-face-size={`${size}px`}
  role="img"
  aria-label={speaking ? 'Agent P the panda, speaking' : 'Agent P the panda'}
>
  <img
    class="face-frame closed-mouth"
    src={agentPArt.faceClosed.src}
    alt=""
    aria-hidden="true"
  />
  <img
    class="face-frame open-mouth"
    src={agentPArt.faceSpeaking.src}
    alt=""
    aria-hidden="true"
  />
</div>

<style>
  .agent-p-face {
    position: relative;
    width: var(--agent-p-face-size);
    height: var(--agent-p-face-size);
    overflow: hidden;
    border-radius: 999px;
  }

  .face-frame {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .open-mouth {
    opacity: 0;
  }

  .agent-p-face.speaking .closed-mouth {
    animation: agent-p-mouth-closed 360ms steps(1, end) infinite;
  }

  .agent-p-face.speaking .open-mouth {
    animation: agent-p-mouth-open 360ms steps(1, end) infinite;
  }

  @keyframes agent-p-mouth-closed {
    0%,
    49% {
      opacity: 1;
    }

    50%,
    100% {
      opacity: 0;
    }
  }

  @keyframes agent-p-mouth-open {
    0%,
    49% {
      opacity: 0;
    }

    50%,
    100% {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .agent-p-face.speaking .closed-mouth,
    .agent-p-face.speaking .open-mouth {
      animation: none;
    }

    .agent-p-face.speaking .open-mouth {
      opacity: 0;
    }
  }
</style>