# Kubeadm Metadata Publication

Publish the canonical ClusterConfiguration through kubeadm's upload-config phase
only after all serving certificates and the explicit endpoint DNS are verified.
This role changes metadata, not static manifests, certificates or etcd membership.
Administrative kubeconfig cutover follows publication as a separate serial step.

Token discovery uses `kube-public/cluster-info`, independently of `kubeadm-config`.
Use `reconcile-bootstrap-discovery.yml` to repair only that endpoint. The
[`k8s_json_patch` module](https://docs.ansible.com/ansible/latest/collections/kubernetes/core/k8s_json_patch_module.html)
tests the original kubeconfig before replacing it, leaving the CA and JWS keys
intact. The BootstrapSigner refreshes signatures after the update.
