import type { Bytes } from '@e2ee-chat/crypto';
import { useEffect, useRef, useState } from 'react';
import { type FileReference, WAVEFORM_MAX } from '../client/content.ts';
import { happened, lengthOf } from '../media/prepare.ts';
import { Icon } from './Icon.tsx';
import { formatDuration } from './format.ts';

const SPEEDS = [1, 1.5, 2];
const ICONS = ['play', 'clock', 'pause'] as const;

/** Shared by all players: the chosen speed, and who plays, because only one does at a time. */
const shared: { speed: number; playing: HTMLAudioElement | null } = { speed: 1, playing: null };

interface PlayerProps {
  file: FileReference;
  isLoading: boolean;
  /** Fetches and decrypts it. Undefined if that failed, which the caller explains. */
  onLoad: () => Promise<{ content: Bytes; type: string } | undefined>;
}

export function Player({ file, isLoading, onLoad }: PlayerProps) {
  const audio = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [canPlay, setCanPlay] = useState(true);
  const [speed, setSpeed] = useState(shared.speed);
  /** Both in milliseconds. The sender says how long it is, until the file itself does. */
  const [position, setPosition] = useState(0);
  const [length, setLength] = useState(file.duration ?? 0);
  /** False while the length is looked up, which moves through the file. */
  const isReady = useRef(false);

  useEffect(() => {
    const player = audio.current;
    return () => {
      if (!player) return;
      player.pause();
      URL.revokeObjectURL(player.src);
    };
  }, []);

  const prepare = async (player: HTMLAudioElement): Promise<boolean> => {
    if (isReady.current) return true;
    const loaded = await onLoad();
    // The message may be gone by now.
    if (!loaded || !player.isConnected) return false;
    URL.revokeObjectURL(player.src);
    player.src = URL.createObjectURL(new Blob([loaded.content], { type: loaded.type }));
    try {
      await happened(player, 'loadedmetadata');
      const measured = await lengthOf(player);
      if (measured !== undefined) setLength(measured);
    } catch {
      setCanPlay(false);
      return false;
    }
    player.currentTime = position / 1000;
    isReady.current = true;
    return true;
  };

  const toggle = async () => {
    const player = audio.current;
    if (!player || isLoading) return;
    if (isPlaying) {
      player.pause();
      return;
    }
    if (!(await prepare(player))) return;
    shared.playing?.pause();
    shared.playing = player;
    player.playbackRate = shared.speed;
    setSpeed(shared.speed);
    // After a long download the browser may want another press.
    await player.play().catch(() => undefined);
  };

  const time = formatDuration(position > 0 || isPlaying ? position : length);
  const { waveform } = file;
  const isVoice = file.kind === 'voice';
  const icon = isLoading ? 'clock' : isPlaying ? 'pause' : 'play';
  return (
    <div className={`player${isVoice ? ' is-voice' : ''}${isPlaying ? ' is-playing' : ''}`}>
      {!isVoice && <p className="player-name">{file.name || 'Audio'}</p>}
      <button type="button" className="play" onClick={() => void toggle()}>
        {ICONS.map((name) => (
          <span key={name} className={name === icon ? `is-shown is-${name}` : ''}>
            <Icon name={name} />
          </span>
        ))}
        <span className="visually-hidden">
          {isLoading ? 'Loading' : isPlaying ? 'Pause' : 'Play'}
        </span>
      </button>
      <div className={waveform ? 'track has-waveform' : 'track'}>
        {waveform && <Waveform bars={waveform} played={length > 0 ? position / length : 0} />}
        <input
          type="range"
          min={0}
          max={Math.max(length, 1)}
          step={100}
          value={Math.min(position, length)}
          aria-label="Position"
          aria-valuetext={`${formatDuration(position)} of ${formatDuration(length)}`}
          onChange={({ target }) => {
            const next = Number(target.value);
            setPosition(next);
            if (audio.current && isReady.current) audio.current.currentTime = next / 1000;
          }}
        />
      </div>
      <span className="player-time">{time}</span>
      <button
        type="button"
        className="speed"
        onClick={() => {
          const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] ?? 1;
          shared.speed = next;
          setSpeed(next);
          if (audio.current) audio.current.playbackRate = next;
        }}
      >
        <span className="visually-hidden">Speed </span>
        {speed}×
      </button>
      {!canPlay && <p className="attachment-problem">This browser cannot play this file.</p>}
      <audio
        ref={audio}
        onPlay={() => {
          setIsPlaying(true);
        }}
        onPause={() => {
          setIsPlaying(false);
        }}
        onTimeUpdate={({ currentTarget }) => {
          if (isReady.current) setPosition(currentTarget.currentTime * 1000);
        }}
        onEnded={({ currentTarget }) => {
          if (!isReady.current) return;
          currentTarget.currentTime = 0;
          setPosition(0);
        }}
      />
    </div>
  );
}

const BAR_WIDTH = 4;

/** How loud each part is. The part that was played is darker. */
export function Waveform({ bars, played }: { bars: readonly number[]; played: number }) {
  const height = WAVEFORM_MAX + 1;
  return (
    <svg
      className="waveform"
      viewBox={`0 0 ${String(bars.length * BAR_WIDTH)} ${String(height)}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {bars.map((level, index) => {
        const size = Math.max(level, 3);
        return (
          <rect
            key={index}
            className={(index + 0.5) / bars.length <= played ? 'is-played' : ''}
            x={index * BAR_WIDTH + 0.75}
            y={(height - size) / 2}
            width={BAR_WIDTH - 1.5}
            height={size}
            rx={1}
          />
        );
      })}
    </svg>
  );
}
