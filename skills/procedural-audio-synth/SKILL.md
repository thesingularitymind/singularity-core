---
name: procedural-audio-synth
description: Web Audio, Tone.js, and FluidSynth ambient soundscapes and responsive interactive SFX.
tags: [audio, synth, web-audio, fluidsynth, sound-design]
category: 3d-media
source: curated/singularity-mind
badge: singularity
repo: 
---
# Procedural Audio & Soundscapes

## Browser Web Audio Rules
- Always initialize or resume `AudioContext` inside a direct user click or keydown handler so browsers never throw autoplay errors.
- Route all voices through a master GainNode and DynamicsCompressorNode to guarantee zero clipping.

## Sound Design Craft
- Layer dark sci-fi ambience with two detuned low-pass sawtooth/triangle drones (+5 and -5 cents), slow LFO filter sweeps (0.08 Hz), and sparse pentatonic crystalline pings with stereo feedback delay.
- Shape UI and interaction SFX with short exponential envelopes (attack 5ms, decay 60 to 180ms) so clicks feel tactile and never fatiguing.
- Include a prominent one-click Mute toggle in the HUD.
