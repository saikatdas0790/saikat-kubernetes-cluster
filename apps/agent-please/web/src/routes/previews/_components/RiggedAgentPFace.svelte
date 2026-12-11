<script lang="ts">
  type RiggedAgentPFaceProps = {
    speaking?: boolean;
  };

  let { speaking = true }: RiggedAgentPFaceProps = $props();
</script>

<div class="rigged-face" class:speaking>
  <svg
    viewBox="-160 -160 320 320"
    role="img"
    aria-label={speaking
      ? 'Agent P rigged face, speaking'
      : 'Agent P rigged face'}
  >
    <g class="head">
      <circle cx="-112" cy="-82" r="54" fill="#1D2329" />
      <circle cx="112" cy="-82" r="54" fill="#1D2329" />
      <circle cx="-112" cy="-79" r="33" fill="#343E46" />
      <circle cx="112" cy="-79" r="33" fill="#343E46" />
      <path
        d="M0-124c79 0 139 55 147 137 8 74-52 124-147 124S-155 87-147 13C-139-69-79-124 0-124Z"
        fill="#E5D7C6"
      />
      <path
        d="M0-124c41 0 77 15 103 41 23 28 35 65 30 102-9 64-69 101-146 101-59 0-105-20-124-59-8-15-12-31-10-48C-139-69-79-124 0-124Z"
        fill="#F7F3E8"
      />
      <path
        d="M-54-43c31 0 47 27 41 53-6 29-29 53-61 53-27 0-46-22-43-47 3-27 33-59 63-59Zm108 0c-31 0-47 27-41 53 6 29 29 53 61 53 27 0 46-22 43-47-3-27-33-59-63-59Z"
        fill="#17211F"
      />
      <ellipse cx="-89" cy="77" rx="20" ry="10" fill="#F3B9B0" />
      <ellipse cx="89" cy="77" rx="20" ry="10" fill="#F3B9B0" />
      <g class="eyes">
        <circle cx="-58" cy="12" r="34" fill="#FAFFFC" />
        <circle cx="58" cy="12" r="34" fill="#FAFFFC" />
        <g transform="translate(-53 13)">
          <circle r="29" fill="#2A6F6B" />
          <circle r="21" fill="#102421" />
          <circle cx="-16" cy="-14" r="9" fill="#FAFFFC" />
          <circle cx="14" cy="16" r="5" fill="#FAFFFC" />
        </g>
        <g transform="translate(53 13)">
          <circle r="29" fill="#2A6F6B" />
          <circle r="21" fill="#102421" />
          <circle cx="-16" cy="-14" r="9" fill="#FAFFFC" />
          <circle cx="14" cy="16" r="5" fill="#FAFFFC" />
        </g>
      </g>
      <path
        d="M0 40c12 0 20 5 16 11-4 7-12 10-16 10s-12-3-16-10C-20 45-12 40 0 40Z"
        fill="#17211F"
      />
      <ellipse cx="-5" cy="46" rx="5" ry="2" fill="#52605D" />
      <g class="jaw">
        <path
          class="mouth-closed"
          d="M-27 72c11 16 43 16 54 0"
          fill="none"
          stroke="#8E443D"
          stroke-width="5"
          stroke-linecap="round"
        />
        <g class="mouth-open">
          <path
            d="M-30 69q30 11 60 0c-3 23-16 34-30 34S-27 92-30 69Z"
            fill="#8E443D"
          />
          <path
            d="M-14 96q14-14 28 0-13 11-28 0Z"
            fill="#F27D6D"
          />
        </g>
      </g>
    </g>
  </svg>
</div>

<style>
  .rigged-face {
    width: 100%;
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: 999px;
  }

  svg {
    display: block;
    width: 100%;
    height: 100%;
  }

  .head,
  .jaw,
  .eyes {
    transform-box: fill-box;
    transform-origin: center;
  }

  .mouth-open {
    opacity: 0;
  }

  .rigged-face.speaking .head {
    animation: agent-p-head-sway 2400ms ease-in-out infinite;
  }

  .rigged-face.speaking .eyes {
    animation: agent-p-eye-track 1800ms ease-in-out infinite;
  }

  .rigged-face.speaking .jaw {
    animation: agent-p-jaw-talk 360ms ease-in-out infinite;
  }

  .rigged-face.speaking .mouth-closed {
    animation: agent-p-rigged-closed 360ms steps(1, end) infinite;
  }

  .rigged-face.speaking .mouth-open {
    animation: agent-p-rigged-open 360ms steps(1, end) infinite;
  }

  @keyframes agent-p-head-sway {
    0%,
    100% {
      transform: perspective(600px) rotateY(-4deg) translateY(0);
    }

    50% {
      transform: perspective(600px) rotateY(4deg) translateY(-3px);
    }
  }

  @keyframes agent-p-eye-track {
    0%,
    100% {
      transform: translateX(-2px);
    }

    50% {
      transform: translateX(2px);
    }
  }

  @keyframes agent-p-jaw-talk {
    0%,
    100% {
      transform: translateY(0) scaleY(1);
    }

    50% {
      transform: translateY(4px) scaleY(1.08);
    }
  }

  @keyframes agent-p-rigged-closed {
    0%,
    49% {
      opacity: 1;
    }

    50%,
    100% {
      opacity: 0;
    }
  }

  @keyframes agent-p-rigged-open {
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
    .rigged-face.speaking .head,
    .rigged-face.speaking .eyes,
    .rigged-face.speaking .jaw,
    .rigged-face.speaking .mouth-closed,
    .rigged-face.speaking .mouth-open {
      animation: none;
    }
  }
</style>