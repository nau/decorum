#!/usr/bin/env bash
# Namecheap DNS host records for one domain, through the Namecheap API.
#
# Credentials come from $NAMECHEAP_ENV (default ~/.config/namecheap/env), a file with:
#   NAMECHEAP_API_USER=…  NAMECHEAP_API_KEY=…
# Optional: NAMECHEAP_CLIENT_IP=… (else the current public IP from api.ipify.org; it must be on the API allow-list).
# The script never prints the credentials: they go to curl on stdin (-K -), not on the command line.
#
#   scripts/namecheap-dns.sh hosts decorum.computer                 # list the host records
#   scripts/namecheap-dns.sh set decorum.computer FILE [EMAILTYPE]  # REPLACE all host records with FILE
#   scripts/namecheap-dns.sh forwards decorum.computer              # list email forwards
#   scripts/namecheap-dns.sh forward decorum.computer MAILBOX TO    # REPLACE email forwards with MAILBOX → TO
#   MAILBOX "*" is a catch-all: every address of the domain (tested 2026-12-08).
#
# FILE has one record per line: TYPE HOST TTL VALUE, e.g. "A @ 1800 185.199.108.153". VALUE is the rest of
# the line, so a TXT value may contain spaces.
# Namecheap's setHosts replaces every record of the domain, so FILE must hold the full set.
# EMAILTYPE: FWD = Namecheap free email forwarding (Namecheap then adds its own MX records), MX = the MX
# records in FILE, NONE = no mail. Changes reach dns1.registrar-servers.com in about 1 minute. Pass it explicitly when mail matters.
set -euo pipefail

env_file=${NAMECHEAP_ENV:-$HOME/.config/namecheap/env}
[ -r "$env_file" ] || { echo "No credentials file: $env_file" >&2; exit 2; }
# shellcheck disable=SC1090
source "$env_file"
: "${NAMECHEAP_API_USER:?missing in $env_file}" "${NAMECHEAP_API_KEY:?missing in $env_file}"
NAMECHEAP_CLIENT_IP=${NAMECHEAP_CLIENT_IP:-$(curl -sS --fail --max-time 10 https://api.ipify.org)}

api() { # api COMMAND [key=value …]
  local cmd=$1
  shift
  {
    printf 'url = "https://api.namecheap.com/xml.response"\n'
    printf 'data-urlencode = "ApiUser=%s"\n' "$NAMECHEAP_API_USER"
    printf 'data-urlencode = "ApiKey=%s"\n' "$NAMECHEAP_API_KEY"
    printf 'data-urlencode = "UserName=%s"\n' "$NAMECHEAP_API_USER"
    printf 'data-urlencode = "ClientIp=%s"\n' "$NAMECHEAP_CLIENT_IP"
    printf 'data-urlencode = "Command=%s"\n' "$cmd"
    for kv in "$@"; do printf 'data-urlencode = "%s"\n' "$kv"; done
  } | curl -sS --fail --get -K -
}

split_domain() { # sets SLD and TLD; the TLD is everything after the first dot
  SLD=${1%%.*}
  TLD=${1#*.}
}

case "${1:-}" in
  hosts)
    split_domain "$2"
    api namecheap.domains.dns.getHosts "SLD=$SLD" "TLD=$TLD"
    ;;
  set)
    split_domain "$2"
    args=()
    n=0
    while read -r type host ttl address; do
      [ -z "${type:-}" ] && continue
      case "$type" in \#*) continue ;; esac
      n=$((n + 1))
      args+=("RecordType$n=$type" "HostName$n=$host" "Address$n=$address" "TTL$n=$ttl")
    done <"$3"
    [ "$n" -gt 0 ] || { echo "No records in $3" >&2; exit 2; }
    [ -n "${4:-}" ] && args+=("EmailType=$4")
    api namecheap.domains.dns.setHosts "SLD=$SLD" "TLD=$TLD" "${args[@]}"
    ;;
  forwards)
    api namecheap.domains.dns.getEmailForwarding "DomainName=$2"
    ;;
  forward)
    api namecheap.domains.dns.setEmailForwarding "DomainName=$2" "MailBox1=$3" "ForwardTo1=$4"
    ;;
  *)
    sed -n '2,20p' "$0" >&2
    exit 2
    ;;
esac
