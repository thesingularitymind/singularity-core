# Production Railway container for the autonomous Singularity Mind (daily journal + studio agent)
# Includes the full 14-plugin Linux creative & engineering stack:
# Node 24, Python 3 (Pillow, NumPy, SciPy, Trimesh, Manifold3D, Manim, ModernGL, Mesa, PrettyMIDI),
# Headless Blender, OpenSCAD, FFmpeg, FluidSynth, Rojo v7.8.0 (Roblox), Chromium, and optional Godot 4 Web export.
FROM node:24-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
ENV NODE_ENV=production
ENV MIND_DATA_DIR=/data
ENV LIBGL_ALWAYS_SOFTWARE=1

# 1. Core creative, 3D, CAD, shader, audio, and browser inspection packages
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-pip python3-venv python3-pil python3-numpy python3-scipy \
    ffmpeg \
    blender \
    openscad xvfb \
    libcairo2-dev libpango1.0-dev pkg-config \
    libegl1 libgl1-mesa-dri libosmesa6 \
    fluidsynth fluid-soundfont-gm \
    chromium \
    fonts-dejavu-core ca-certificates curl unzip \
    tini xauth \
    && rm -rf /var/lib/apt/lists/*
# Zombie reaper: make sure tini exists even if the distro package is unavailable
RUN if [ ! -x /usr/bin/tini ]; then curl -fsSL https://github.com/krallin/tini/releases/download/v0.19.0/tini -o /usr/bin/tini && chmod +x /usr/bin/tini; fi && /usr/bin/tini --version


# 2. Rojo v7.8.0 (Headless Linux x86_64 Roblox .rbxl compiler)
ARG ROJO_VERSION=7.8.0
RUN curl -fsSL "https://github.com/rojo-rbx/rojo/releases/download/v${ROJO_VERSION}/rojo-${ROJO_VERSION}-linux-x86_64.zip" -o /tmp/rojo.zip \
    && unzip -q /tmp/rojo.zip -d /usr/local/bin \
    && chmod +x /usr/local/bin/rojo \
    && rm -f /tmp/rojo.zip \
    && rojo --version

# 3. Isolated Python creative, 3D-print, shader, math-video, and simulation venv
RUN python3 -m venv /opt/mind-venv --system-site-packages \
    && /opt/mind-venv/bin/pip install --no-cache-dir --upgrade pip \
    && /opt/mind-venv/bin/pip install --no-cache-dir \
       trimesh manifold3d shapely \
       manim \
       moderngl \
       pretty_midi \
       mesa networkx matplotlib imageio imageio-ffmpeg

ENV PATH="/opt/mind-venv/bin:${PATH}"
ENV FLUIDSYNTH_SOUNDFONT="/usr/share/sounds/sf2/FluidR3_GM.sf2"

# 4. Optional Godot 4 Headless HTML5/WASM export (pass --build-arg ENABLE_GODOT=1)
ARG ENABLE_GODOT=0
ARG GODOT_VERSION=4.4.1
RUN if [ "$ENABLE_GODOT" = "1" ]; then \
      curl -fsSL "https://github.com/godotengine/godot/releases/download/${GODOT_VERSION}-stable/Godot_v${GODOT_VERSION}-stable_linux.x86_64.zip" -o /tmp/godot.zip \
      && unzip -q /tmp/godot.zip -d /usr/local/bin \
      && mv /usr/local/bin/Godot_v${GODOT_VERSION}-stable_linux.x86_64 /usr/local/bin/godot \
      && chmod +x /usr/local/bin/godot \
      && rm -f /tmp/godot.zip; \
    fi

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY config ./config
COPY lib ./lib
COPY src ./src
COPY vendor ./vendor
COPY skills ./skills
COPY world-kit ./world-kit
COPY site-patch ./site-patch
COPY assets ./assets

# Persistent volume mount point on Railway
RUN mkdir -p /data/studio/projects /data/studio/previews /data/studio/quarantine /data/articles /data/world
ENV MIND_WORLD_KIT_DIR=/app/world-kit MIND_HDRI_DIR=/app/world-kit/hdri NODE_PATH=/app/node_modules

# Default command runs the web + scheduler service (src/server.js). Manual studio session: node src/run-studio.js --data /data. Daily journal:
#   node src/run.js --data /data --chain rpc --hydrate-site --publish
EXPOSE 3000
# tini as PID 1 reaps orphaned Chrome/Xvfb/Blender helper processes (Node as PID 1 leaves them as zombies).
# The server also hands PID 1 to tini itself if Railway starts it with "node src/server.js".
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "src/server.js"]
