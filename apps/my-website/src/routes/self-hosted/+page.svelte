<script lang="ts">
  import SelfHostedScreen from '#lib/self-hosted/SelfHostedScreen.svelte';

  const applications = [
    { name: 'Beszel', description: 'Server health and resource monitoring.', address: 'https://beszel.saikat.dev/' },
    { name: 'Grafana', description: 'Dashboards for cluster metrics and logs.', address: 'https://grafana.saikat.dev/' },
    { name: 'Headlamp', description: 'A web interface for exploring Kubernetes resources.', address: 'https://headlamp.saikat.dev/' },
    { name: 'Longhorn', description: 'Management console for Kubernetes persistent storage.', address: 'https://longhorn-ui.saikat.dev/' },
    { name: 'RustFS', description: 'Console for S3-compatible object storage.', address: 'https://rust-fs.saikat.dev/rustfs/console/' }
  ];
</script>

<SelfHostedScreen {applications} />
