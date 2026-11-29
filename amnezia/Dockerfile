FROM amneziavpn/amneziawg-go:latest

LABEL maintainer="TunnelOPS"

RUN apk add --no-cache bash curl dumb-init \
 && apk --update upgrade --no-cache \
 && mkdir -p /opt/amnezia \
 && printf '%s\n' '#!/bin/bash' 'tail -f /dev/null' > /opt/amnezia/start.sh \
 && chmod a+x /opt/amnezia/start.sh

ENTRYPOINT ["dumb-init", "/opt/amnezia/start.sh"]
CMD [""]
