#!/usr/bin/env bash
# Probe an edge started with its sample's trusted-proxy setting enabled for the
# hop's address alone: a request through the hop reaches the backend with the
# client address the hop named, and a request from anywhere else is treated as
# it is without the setting, its forged client address replaced by the peer
# address.
set -euo pipefail

# shellcheck source=lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

if [[ "${PUBLIRA_ROUTING_TRUSTED_HOP}" != "1" ]]; then
  routing_fail "PUBLIRA_ROUTING_TRUSTED_HOP is '${PUBLIRA_ROUTING_TRUSTED_HOP}' (want 1)"
fi

routing_log "=== route probes behind a trusted hop ==="

assert_hop_client_address "web-storefront through the trusted hop" localhost / web-storefront
assert_hop_client_address "web-admin through the trusted hop" admin.localhost / web-admin
assert_hop_client_address "rpc through the trusted hop" localhost "/rpc/${PUBLIRA_ROUTING_PUBLIC_PROCEDURE}" api
assert_hop_client_address "images through the trusted hop" admin.localhost /images/cover api
assert_hop_client_address "images on an image host through the trusted hop" pictures.example.net /images/cover api

# Every request from the host arrives over IPv4, so the hop is also what gives
# the edge a client with an IPv6 address.
assert_hop_client_address "web-storefront for an IPv6 client through the trusted hop" localhost / web-storefront "${PUBLIRA_ROUTING_HOP_CLIENT_IPV6_ADDRESS}"
assert_hop_client_address "rpc for an IPv6 client through the trusted hop" localhost "/rpc/${PUBLIRA_ROUTING_PUBLIC_PROCEDURE}" api "${PUBLIRA_ROUTING_HOP_CLIENT_IPV6_ADDRESS}"

# The host is outside the trusted range, so its forged headers are replaced as
# they are on an edge that trusts nothing.
assert_forwarded_headers "web-storefront from outside the trusted range" GET localhost / web-storefront
assert_forwarded_headers "rpc from outside the trusted range" GET localhost "/rpc/${PUBLIRA_ROUTING_PUBLIC_PROCEDURE}" api
assert_forwarded_headers "image host from outside the trusted range" GET pictures.example.net /images/cover api

# Traefik takes its read timeout from the static configuration, which only
# this pass starts from traefik.yaml; the others start from the Dev
# Container's flags. nginx and Caddy start from the same sample either way.
if [[ "${PUBLIRA_ROUTING_PROXY}" == "traefik" ]]; then
  assert_upload_delivered "page upload of 129 MiB over 75 seconds reaches web-admin whole" admin.localhost /api/v1/episode-pages web-admin 135266304 75
  assert_upload_delivered "series import of 256 MiB over 75 seconds reaches web-admin whole" admin.localhost /api/v1/series-import web-admin 268435456 75
fi

routing_log "=== route probes behind a trusted hop passed ==="
