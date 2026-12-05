<script lang="ts">
  import SelfHostedScreen from '#lib/self-hosted/SelfHostedScreen.svelte';

  const applications = [
    {
      name: 'Beszel', description: 'Server health and resource monitoring.', address: 'https://beszel.saikat.dev/',
      iconSource: 'https://raw.githubusercontent.com/henrygd/beszel/9305992e7c1fde03942f1a7992c61a6011b5e812/internal/site/public/static/icon.svg'
    },
    {
      name: 'Grafana', description: 'Dashboards for cluster metrics and logs.', address: 'https://grafana.saikat.dev/',
      iconSource: 'https://raw.githubusercontent.com/grafana/grafana/c63aa3c0bb4c576df2573a63b85ee462853584f4/public/img/grafana_icon.svg'
    },
    {
      name: 'Harbor', description: 'Registry for hosting and managing container images.', address: 'https://harbor.saikat.dev/',
      iconSource: 'https://raw.githubusercontent.com/goharbor/harbor/3cc8b5c161d34de16b27c17d1b2fc4bc5a7a046f/src/portal/src/favicon.ico'
    },
    {
      name: 'Headlamp', description: 'A web interface for exploring Kubernetes resources.', address: 'https://headlamp.saikat.dev/',
      iconSource: 'https://raw.githubusercontent.com/headlamp-k8s/headlamp/fcce84708a4c21e87fe3f8370f63c56cf0fff59c/frontend/public/favicon-32x32.png'
    },
    {
      name: 'Longhorn', description: 'Management console for Kubernetes persistent storage.', address: 'https://longhorn-ui.saikat.dev/',
      iconSource: 'https://raw.githubusercontent.com/longhorn/website/b01411d5ae1affcd7d5edea51e54c1ec0793fd41/static/img/logos/longhorn-icon-color.png'
    },
    {
      name: 'NetBird', description: 'Dashboard for managing a private WireGuard network.', address: 'https://netbird.saikat.dev/',
      iconSource: 'https://raw.githubusercontent.com/netbirdio/dashboard/91ec5a390bfdd48755f71ee4712f764ef499121d/src/app/favicon.ico'
    },
    {
      name: 'PhotoPrism', description: 'A photo library for browsing, organizing, and searching photos.', address: 'https://photoprism.saikat.dev/',
      iconSource: 'https://raw.githubusercontent.com/photoprism/photoprism/2ecd4eddde23f7ebbd333f81c201929c883e5b05/assets/static/icons/app.svg'
    },
    {
      name: 'RustFS', description: 'Console for S3-compatible object storage.', address: 'https://rust-fs.saikat.dev/rustfs/console/',
      iconSource: 'https://raw.githubusercontent.com/rustfs/console/93dee66461e92204b04d4af9cc2e9dea925fab1d/assets/logo-symbol.svg'
    }
  ];
</script>

<SelfHostedScreen {applications} />
