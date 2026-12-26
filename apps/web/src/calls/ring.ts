/** The sound of an incoming call, made here, so that no file has to be loaded. */

const TONES = [
  { frequency: 659, at: 0 },
  { frequency: 523, at: 0.22 },
];
const TONE_S = 0.2;
const EVERY_MS = 2500;
const VOLUME = 0.12;

/** Rings until the returned function is called. Silent if the browser wants a click on the page first. */
export function ring(): () => void {
  const audio = new AudioContext();
  const play = () => {
    if (audio.state !== 'running') return;
    for (const { frequency, at } of TONES) {
      const start = audio.currentTime + at;
      const tone = new OscillatorNode(audio, { frequency });
      const volume = new GainNode(audio, { gain: 0 });
      volume.gain.setTargetAtTime(VOLUME, start, 0.01);
      volume.gain.setTargetAtTime(0, start + TONE_S / 2, 0.05);
      tone.connect(volume).connect(audio.destination);
      tone.start(start);
      tone.stop(start + TONE_S * 2);
    }
  };
  audio.resume().then(play, () => undefined);
  const timer = setInterval(play, EVERY_MS);
  return () => {
    clearInterval(timer);
    void audio.close();
  };
}
