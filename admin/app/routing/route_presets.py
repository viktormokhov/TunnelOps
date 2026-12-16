from typing import Any

# Bare hosts only — build_client_route_rules adds www. + domain_suffix.
PRESETS: dict[str, dict[str, Any]] = {
    "youtube": {
        "label": "YouTube",
        "domains": [
            "accounts.youtube.com",
            "ggpht.com",
            "googlevideo.com",
            "i.ytimg.com",
            "m.youtube.com",
            "s.youtube.com",
            "signaler-pa.youtube.com",
            "youtu.be",
            "youtube-nocookie.com",
            "youtube.com",
            "youtubei.googleapis.com",
            "ytimg.com",
            "ytimg.net",
        ],
        "cidrs": [],
    },
    "chatgpt": {
        "label": "ChatGPT / OpenAI",
        "domains": [
            "chatgpt.com",
            "chat.openai.com",
            "openai.com",
            "oaistatic.com",
            "oaiusercontent.com",
            "auth0.openai.com",
            "cdn.openai.com",
            "api.openai.com",
        ],
        "cidrs": [],
    },
    "claude": {
        "label": "Claude / Anthropic",
        "domains": [
            "claude.ai",
            "anthropic.com",
            "api.anthropic.com",
        ],
        "cidrs": [],
    },
    "discord": {
        "label": "Discord",
        "domains": [
            "discord.com",
            "discord.gg",
            "discord.media",
            "discordapp.com",
            "discordapp.net",
            "discordcdn.com",
            "gateway.discord.gg",
        ],
        "cidrs": [],
    },
    "telegram": {
        "label": "Telegram",
        "domains": [
            "telegram.org",
            "t.me",
            "tx.me",
            "telegram.me",
            "cdn-telegram.org",
            "telegram-cdn.org",
        ],
        "cidrs": [],
    },
    "github": {
        "label": "GitHub",
        "domains": [
            "github.com",
            "githubusercontent.com",
            "githubassets.com",
            "github.io",
            "ghcr.io",
            "npm.pkg.github.com",
        ],
        "cidrs": [],
    },
    "instagram": {
        "label": "Instagram / Meta",
        "domains": [
            "instagram.com",
            "cdninstagram.com",
            "facebook.com",
            "fbcdn.net",
            "meta.com",
            "whatsapp.com",
            "whatsapp.net",
        ],
        "cidrs": [],
    },
    "twitter": {
        "label": "X / Twitter",
        "domains": [
            "x.com",
            "twitter.com",
            "twimg.com",
            "t.co",
            "pscp.tv",
        ],
        "cidrs": [],
    },
    "netflix": {
        "label": "Netflix",
        "domains": [
            "netflix.com",
            "netflix.net",
            "nflxvideo.net",
            "nflxso.net",
            "nflximg.net",
            "fast.com",
        ],
        "cidrs": [],
    },
    "spotify": {
        "label": "Spotify",
        "domains": [
            "spotify.com",
            "spotifycdn.com",
            "scdn.co",
            "spoti.fi",
        ],
        "cidrs": [],
    },
    "steam": {
        "label": "Steam",
        "domains": [
            "steampowered.com",
            "steamcommunity.com",
            "steamstatic.com",
            "steamcdn-a.akamaihd.net",
            "steamserver.net",
        ],
        "cidrs": [],
    },
    "twitch": {
        "label": "Twitch",
        "domains": [
            "twitch.tv",
            "twitchcdn.net",
            "jtvnw.net",
            "ttvnw.net",
            "twitchsvc.net",
        ],
        "cidrs": [],
    },
}


def list_presets() -> list[dict[str, Any]]:
    return [
        {
            "id": pid,
            "label": meta["label"],
            "domains": list(meta["domains"]),
            "cidrs": list(meta.get("cidrs") or []),
        }
        for pid, meta in sorted(PRESETS.items(), key=lambda x: x[1]["label"].lower())
    ]


def expand_preset(preset_id: str) -> dict[str, Any] | None:
    key = (preset_id or "").strip().lower()
    meta = PRESETS.get(key)
    if not meta:
        return None
    return {
        "id": key,
        "label": meta["label"],
        "domains": list(meta["domains"]),
        "cidrs": list(meta.get("cidrs") or []),
    }
