"""nDPI protocol names for iptables -m ndpi (from libxt_ndpi.so / iptables --help)."""
import re
import subprocess
from functools import lru_cache
from pathlib import Path

# Fallback when libxt_ndpi.so / iptables help is unavailable.
# Synced from live `iptables -m ndpi --help` (214 options; dpi_check skipped).
STATIC_PROTOCOLS: tuple[str, ...] = (
    "afp", "aimini", "amazon", "apple", "apple_icloud", "apple_itunes", "applejuice",
    "armagetron", "avi", "ayiya", "battlefield", "bgp", "bittorrent", "ciscovpn",
    "citrix", "citrix_online", "cloudflare", "cnn", "coap", "collectd", "corba",
    "crossfire", "dcerpc", "deezer", "dhcp", "dhcpv6", "directconnect", "directdownload",
    "dns", "dofus", "drda", "dropbox", "eaq", "ebay", "edonkey", "egp", "epp",
    "facebook", "fasttrack", "fiesta", "filetopia", "flash", "florensia", "ftp",
    "ftpdata", "git", "gmail", "gnutella", "google", "google_maps", "gre", "gtp",
    "guildwars", "h323", "halflife2", "hangout", "hep", "hotmail", "hotspot_shield",
    "http", "http_application_activesync", "http_connect", "http_download", "http_proxy",
    "iax", "icecast", "icmp", "icmpv6", "igmp", "imap", "imaps", "instagram", "ipip",
    "ipp", "ipsec", "irc", "kakaotalk", "kakaotalk_voice", "kerberos", "kontiki",
    "lastfm", "ldap", "llmnr", "lotusnotes", "maplestory", "mdns", "megaco", "mgcp",
    "microsoft", "mms", "move", "mpeg", "mpegts", "mqtt", "ms_lync", "ms_one_drive",
    "msn", "mssql", "mysql", "netbios", "netflix", "netflow", "nfs", "noe", "ntp", "ocs",
    "office_365", "ogg", "opendns", "openft", "openvpn", "oracle", "oscar", "ospf",
    "pando", "pandora", "pcanywhere", "pop", "pops", "postgres", "pplive", "ppstream",
    "pptp", "qq", "qqlive", "quake", "quic", "quickplay", "quicktime", "radius", "rdp",
    "realmedia", "redis", "remotescan", "rsync", "rtcp", "rtmp", "rtp", "rtsp", "rx",
    "sap", "sctp", "sflow", "shoutcast", "sina", "sip", "skinny", "skyfile_postpaid",
    "skyfile_prepaid", "skyfile_rudics", "skype", "slack", "smb", "smtp", "smtps",
    "snapchat", "snmp", "socks", "socrates", "sopcast", "soulseek", "spotify", "ssdp",
    "ssh", "ssl", "ssl_no_cert", "starcraft", "stealthnet", "steam", "stun", "syslog",
    "teamspeak", "teamviewer", "telegram", "telnet", "teredo", "tftp", "thunder", "tor",
    "truphone", "tuenti", "tvants", "tvuplayer", "twitch", "twitter", "ubntac2",
    "ubuntuone", "unencryped_jabber", "upnp", "usenet", "vevo", "vhua", "viber",
    "vmware", "vnc", "vrrp", "warcraft3", "waze", "webex", "webm", "whatsapp",
    "whatsapp_voice", "whois_das", "wikipedia", "windows_update", "windowsmedia",
    "world_of_kung_fu", "worldofwarcraft", "xbox", "xdmcp", "yahoo", "youtube", "zattoo",
    "zmq",
)

_SKIP = frozenset({
    "init", "fini", "text", "data", "bss", "got", "plt", "gnu", "gcc", "cxa",
    "ndpi", "unknown", "dpi_check", "puts", "prot_long_str", "prot_short_str",
    "xtables_register_match", "xt_params", "ndpi_mt4_parse", "ndpi_mt4_print",
    "ndpi_mt4_reg", "ndpi_mt4_save", "ndpi_mt_check", "ndpi_mt_help",
    "ndpi_mt_init", "ndpi_mt_opts",
})

_PROTO_RE = re.compile(r"^[a-z][a-z0-9_]{2,}$")
_HELP_OPT_RE = re.compile(r"^--([a-z][a-z0-9_]{2,})\b", re.I)


def _label(proto_id: str) -> str:
    return proto_id.replace("_", " ").strip().title()


def _from_iptables_help() -> set[str]:
    try:
        r = subprocess.run(
            ["iptables", "-m", "ndpi", "--help"],
            capture_output=True,
            text=True,
            timeout=8,
        )
    except (OSError, subprocess.TimeoutExpired):
        return set()
    text = (r.stdout or "") + (r.stderr or "")
    found: set[str] = set()
    in_opts = False
    for line in text.splitlines():
        if "ndpi match options" in line.lower():
            in_opts = True
            continue
        if not in_opts:
            continue
        m = _HELP_OPT_RE.match(line.strip())
        if not m:
            continue
        name = m.group(1).lower()
        if name not in _SKIP and _PROTO_RE.match(name):
            found.add(name)
    return found


def _from_lib_strings() -> set[str]:
    paths = (
        "/usr/lib/x86_64-linux-gnu/xtables/libxt_ndpi.so",
        "/lib/xtables/libxt_ndpi.so",
    )
    found: set[str] = set()
    for lib_path in paths:
        if not Path(lib_path).exists():
            continue
        try:
            r = subprocess.run(
                ["strings", lib_path],
                capture_output=True,
                text=True,
                timeout=10,
            )
            if r.returncode != 0:
                continue
            for line in (r.stdout or "").splitlines():
                name = line.strip().lower()
                if name in _SKIP or not _PROTO_RE.match(name):
                    continue
                found.add(name)
        except (OSError, subprocess.TimeoutExpired):
            continue
    return found


@lru_cache(maxsize=1)
def protocol_ids() -> tuple[str, ...]:
    found: set[str] = set(STATIC_PROTOCOLS)
    found |= _from_iptables_help()
    found |= _from_lib_strings()
    return tuple(sorted(found))


def protocol_catalog() -> list[dict[str, str]]:
    return [{"id": pid, "label": _label(pid)} for pid in protocol_ids()]


def is_valid_protocol(proto_id: str) -> bool:
    return proto_id.strip().lower() in protocol_ids()
