import json
from pathlib import Path
PRIORITY = set(["chatgpt.com", "www.chatgpt.com", "chat.com", "www.chat.com", "openai.com", "www.openai.com", "chat.openai.com", "api.openai.com", "platform.openai.com", "auth.openai.com", "auth0.openai.com", "cdn.openai.com", "oaistatic.com", "oaiusercontent.com", "files.oaiusercontent.com", "ab.chatgpt.com", "ios.chatgpt.com", "android.chatgpt.com", "webrtc.chatgpt.com", "realtime.chatgpt.com", "openaiapi-site.azureedge.net", "production-openaicom.azureedge.net", "chatgpt.livekit.cloud", "livekit.cloud", "sentinel.openai.com", "setup.auth.openai.com", "accounts.openai.com", "login.openai.com", "beta.api.openai.com", "api.chatgpt.com"])
DOMAINS = set(PRIORITY)
for line in Path("geo-blocked-domains.txt").read_text(encoding="utf-8", errors="ignore").splitlines():
    d = line.strip().lower().lstrip(".")
    if d and not d.startswith("#"):
        DOMAINS.add(d)
filtered = sorted(DOMAINS)
Path("geo-rules.json").write_text(json.dumps({"version":1,"rules":[{"domain":d} for d in filtered]}, ensure_ascii=False))
print("geo rules", len(filtered), "chatgpt.com", "chatgpt.com" in filtered)
