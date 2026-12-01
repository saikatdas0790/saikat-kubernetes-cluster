<script lang="ts">
  import MetadataComponent from '../components/atoms/MetadataComponent.svelte';

  type SelfHostedApplication = { name: string; description: string; address: string };

  let { applications = [{ name: 'Example App', description: 'An offline directory preview.', address: 'https://example.org/' }] }: { applications?: readonly SelfHostedApplication[] } = $props();
</script>

<MetadataComponent title="Self-hosted Apps" description="A directory of applications I run on my Kubernetes cluster." />
<main class="page-shell">
  <header class="page-heading">
    <p class="eyebrow">Running on my Kubernetes cluster</p>
    <h1>Self-hosted Apps<span class="heading-dot">.</span></h1>
    <p class="page-description">This directory is public. Each application manages its own sign-in and access.</p>
  </header>
  <ul class="project-grid" aria-label="Self-hosted apps">
    {#each applications as application (application.address)}
      <li class="project-card">
        <a href={application.address}>
          <div class="project-card-body">
            <h2>{application.name}</h2>
            <p>{application.description}</p>
          </div>
        </a>
      </li>
    {/each}
  </ul>
</main>
