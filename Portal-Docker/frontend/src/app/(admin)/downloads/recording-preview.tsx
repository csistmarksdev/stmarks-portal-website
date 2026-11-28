"use client";

import Image from "next/image";
import {
  Loader2,
  Maximize,
  Minimize,
  Music2,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  ThumbsDown,
  ThumbsUp,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import styles from "./recording-preview.module.css";

/** A text in both languages; either may be empty. */
export interface Bilingual {
  en?: string;
  ta?: string;
}

/**
 * Both languages, English first. A language left empty is skipped, and a
 * Tamil line identical to the English (a name, a number) is not repeated.
 */
function Both({ value, en, ta, as: Tag = "p" }: { value?: Bilingual; en: string; ta: string; as?: "p" | "span" }) {
  const english = value?.en?.trim();
  const tamil = value?.ta?.trim();
  return (
    <>
      {english ? <Tag className={en}>{english}</Tag> : null}
      {tamil && tamil !== english ? (
        <Tag className={ta} lang="ta">
          {tamil}
        </Tag>
      ) : null}
    </>
  );
}

/** Fullscreen: how long without activity before the controls step away. */
const IDLE_MS = 3000;
const BACK_SECONDS = 15;
const FORWARD_SECONDS = 30;
const RATES = [1, 1.25, 1.5, 2, 0.75] as const;

type Mode = "card" | "full" | "pip";

/** `m:ss`, or `h:mm:ss` for anything an hour or longer. */
function clock(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** "1 hr 43 min", "58 min", "45 sec" - the length as a person says it. */
function spoken(seconds: number) {
  if (!seconds) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h) return m ? `${h} hr ${m} min` : `${h} hr`;
  return m ? `${m} min` : `${Math.round(seconds)} sec`;
}

/** Remembered per recording in this browser: the like / dislike reaction. */
function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) setValue(JSON.parse(raw) as T);
    } catch {
      /* private mode - remembered for this visit only */
    }
  }, [key]);
  const save = useCallback(
    (next: T) => {
      setValue(next);
      try {
        if (next === null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* ignore */
      }
    },
    [key],
  );
  return [value, save] as const;
}

/**
 * A round control. Declared at module level, not inside the player: the
 * player re-renders several times a second while playing, and a component
 * declared inside it would be a new type each time - every button torn down
 * and rebuilt, losing keyboard focus mid-press.
 */
function Btn({
  label,
  onClick,
  children,
  active,
  disabled,
  variant = "ghost",
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  active?: boolean;
  disabled?: boolean;
  variant?: "ghost" | "ring";
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`${styles.btn} ${variant === "ring" ? styles.ring : ""}`}
      data-active={active || undefined}
    >
      {children}
    </button>
  );
}

interface DocumentPictureInPicture {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
}

/**
 * The recording as the website will play it.
 *
 * A card with the artwork, the category and length, the title in the display
 * serif, a line about the series and who it is from, and the description;
 * a full-width seek bar with elapsed and remaining time; back 15, play and
 * forward 30 in the middle; speed and repeat on the left, volume,
 * picture-in-picture and fullscreen on the right.
 *
 * Fullscreen lays it out over the cover image with the like / dislike
 * reaction in the control row. Picture-in-picture moves a
 * compact player into a floating window (Document Picture-in-Picture,
 * Chrome and Edge) so the recording keeps its controls while the editor
 * works; the button is hidden where the browser cannot do it.
 *
 * Keyboard, with focus anywhere in the player: Space or K play/pause,
 * J / L back 15 / forward 30, ← / → 5 s, M mute, F fullscreen.
 */
export function RecordingPreview({
  src,
  title: titles,
  artwork,
  background,
  category = { en: "Sermon", ta: "பிரசங்கம்" },
  subtitle,
  description,
}: {
  src: string;
  /** Shown in both languages - see `Both`. */
  title: Bilingual;
  artwork?: string;
  background?: string;
  /** The badge - "Sermon" / "பிரசங்கம்". */
  category?: Bilingual;
  /** The line under the title - the series and who it is from. */
  subtitle?: Bilingual;
  description?: Bilingual;
}) {
  /** For labels and the floating window's name: whichever language is there. */
  const title = titles.en?.trim() || titles.ta?.trim() || "Recording";
  const audio = useRef<HTMLAudioElement>(null);
  const root = useRef<HTMLElement>(null);

  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [rate, setRate] = useState<(typeof RATES)[number]>(1);
  const [loop, setLoop] = useState(false);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState("");
  const [fullscreen, setFullscreen] = useState(false);
  /** Fullscreen, playing, and nobody has touched anything for a while. */
  const [idle, setIdle] = useState(false);
  const chromeRef = useRef<HTMLDivElement>(null);
  const overControls = useRef(false);
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const [pipSupported, setPipSupported] = useState(false);

  const [reaction, setReaction] = useStored<"like" | "dislike" | null>(`recording-reaction:${src}`, null);

  const ready = duration > 0;
  const played = ready ? (position / duration) * 100 : 0;
  const loaded = ready ? Math.min(100, (buffered / duration) * 100) : 0;
  const backdrop = background ?? artwork;

  useEffect(() => {
    setPipSupported(typeof window !== "undefined" && "documentPictureInPicture" in window);
    const onChange = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    const player = audio.current;
    if (!player) return;
    player.playbackRate = rate;
    player.loop = loop;
    player.volume = volume;
    player.muted = muted;
  }, [rate, loop, volume, muted]);

  // A different file picked in the form: start again from the top.
  useEffect(() => {
    setPosition(0);
    setBuffered(0);
    setDuration(0);
    setError("");
  }, [src]);

  /*
   * Fullscreen calm: after IDLE_MS with no mouse, touch or key, the controls
   * fade away and the artwork and titles settle into their place. Any
   * activity brings them back. Only while playing - a paused player keeps its
   * controls - and never while the pointer rests on them.
   */
  useEffect(() => {
    if (!fullscreen || !playing) {
      setIdle(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!overControls.current) setIdle(true);
      }, IDLE_MS);
    };
    const wake = () => {
      setIdle(false);
      arm();
    };
    const events = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const name of events) document.addEventListener(name, wake, { passive: true });
    arm();
    return () => {
      clearTimeout(timer);
      for (const name of events) document.removeEventListener(name, wake);
    };
  }, [fullscreen, playing]);

  // How far the titles travel when the controls go: exactly the controls' height.
  useEffect(() => {
    const chrome = chromeRef.current;
    const host = root.current;
    if (!fullscreen || !chrome || !host) return;
    const observer = new ResizeObserver(() => {
      host.style.setProperty("--chrome-h", `${chrome.offsetHeight}px`);
    });
    observer.observe(chrome);
    return () => observer.disconnect();
  }, [fullscreen]);

  // Close the floating window with the player.
  useEffect(() => () => pipWindow?.close(), [pipWindow]);

  const seek = useCallback(
    (time: number) => {
      const player = audio.current;
      if (!player || !duration) return;
      player.currentTime = Math.min(duration, Math.max(0, time));
      setPosition(player.currentTime);
    },
    [duration],
  );

  const toggle = useCallback(async () => {
    const player = audio.current;
    if (!player) return;
    if (!player.paused) {
      player.pause();
      return;
    }
    setError("");
    try {
      if (player.error) player.load();
      await player.play();
    } catch {
      setError("Could not play this recording. Check the selected audio file and try again.");
    }
  }, []);

  async function toggleFullscreen() {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await root.current?.requestFullscreen?.();
  }

  async function togglePip() {
    if (pipWindow) {
      pipWindow.close();
      return;
    }
    const api = (window as unknown as { documentPictureInPicture?: DocumentPictureInPicture })
      .documentPictureInPicture;
    if (!api) return;
    if (document.fullscreenElement) await document.exitFullscreen();
    const win = await api.requestWindow({ width: 420, height: 230 });
    // The floating window starts blank: give it this page's styles.
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        const style = win.document.createElement("style");
        style.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n");
        win.document.head.append(style);
      } catch {
        if (sheet.href) {
          const link = win.document.createElement("link");
          link.rel = "stylesheet";
          link.href = sheet.href;
          win.document.head.append(link);
        }
      }
    }
    // The copied styles name their fonts by path ("/_next/static/media/...");
    // a blank window has no address to resolve those against, so give it ours.
    const base = win.document.createElement("base");
    base.href = window.location.origin;
    win.document.head.prepend(base);
    // The font variables (Inter, Fraunces, the Tamil faces) live on <html>.
    win.document.documentElement.className = document.documentElement.className;
    win.document.body.style.margin = "0";
    win.document.body.style.background = "#15111c";
    win.addEventListener("pagehide", () => setPipWindow(null), { once: true });
    setPipWindow(win);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    const target = event.target as HTMLElement;
    if (target.tagName === "INPUT" && (target as HTMLInputElement).type !== "range") return;
    const key = event.key.toLowerCase();
    const actions: Record<string, () => void> = {
      " ": () => void toggle(),
      k: () => void toggle(),
      j: () => seek(position - BACK_SECONDS),
      l: () => seek(position + FORWARD_SECONDS),
      m: () => setMuted((m) => !m),
      f: () => void toggleFullscreen(),
    };
    // Arrow keys on the seek bar are the slider's own; elsewhere they step 5 s.
    if (target.getAttribute("data-seek") === null) {
      actions.arrowleft = () => seek(position - 5);
      actions.arrowright = () => seek(position + 5);
    }
    // Space on a button presses that button.
    if (key === " " && target.tagName === "BUTTON") return;
    const action = actions[key];
    if (action) {
      event.preventDefault();
      action();
    }
  }

  /* ---------------------------------------------------------------- parts */

  const playButton = (
    <button
      type="button"
      className={styles.play}
      aria-label={waiting ? "Loading" : playing ? "Pause" : "Play"}
      onClick={() => void toggle()}
    >
      {waiting ? (
        <Loader2 className={styles.spin} />
      ) : playing ? (
        <Pause fill="currentColor" />
      ) : (
        <Play fill="currentColor" className={styles.playIcon} />
      )}
    </button>
  );

  const skip = (seconds: number) => (
    <Btn
      label={seconds < 0 ? `Back ${-seconds} seconds` : `Forward ${seconds} seconds`}
      disabled={!ready}
      onClick={() => seek(position + seconds)}
    >
      {seconds < 0 ? <RotateCcw /> : <RotateCw />}
      <span className={styles.skipNumber}>{Math.abs(seconds)}</span>
    </Btn>
  );

  const seekBar = (
    <div className={styles.seekWrap}>
      <div className={styles.seek}>
        <div className={styles.rail}>
          <div className={styles.buffered} style={{ width: `${loaded}%` }} />
          <div className={styles.played} style={{ width: `${played}%` }} />
        </div>
        <span aria-hidden className={styles.thumb} data-ready={ready || undefined} style={{ left: `${played}%` }} />
        <input
          type="range"
          data-seek=""
          min={0}
          max={duration || 0}
          step={5}
          value={position}
          disabled={!ready}
          aria-label="Seek"
          aria-valuetext={`${clock(position)} of ${clock(duration)}`}
          onChange={(event) => seek(event.currentTarget.valueAsNumber)}
        />
      </div>
      <div className={styles.times}>
        <span>{clock(position)}</span>
        <span>-{clock(Math.max(0, duration - position))}</span>
      </div>
    </div>
  );

  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const volumeControl = (
    <div className={styles.volume}>
      <Btn label={muted ? "Unmute" : "Mute"} onClick={() => setMuted((m) => !m)}>
        <VolumeIcon />
      </Btn>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={muted ? 0 : volume}
        aria-label="Volume"
        onChange={(event) => {
          setVolume(event.currentTarget.valueAsNumber);
          setMuted(event.currentTarget.valueAsNumber === 0);
        }}
        style={{ "--level": `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties}
      />
    </div>
  );

  const rateButton = (
    <button
      type="button"
      className={`${styles.btn} ${styles.ring} ${styles.rate}`}
      aria-label={`Playback speed ${rate}×`}
      title="Playback speed"
      onClick={() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length])}
    >
      {rate}×
    </button>
  );

  const meta = (
    <div className={styles.meta}>
      <div className={styles.tags}>
        <span className={styles.badge}>
          {/* Tamil has its own span: spaced capitals would break its letters apart. */}
          <Both value={category} en={styles.badgeEn} ta={styles.badgeTa} as="span" />
        </span>
        {ready ? <span className={styles.length}>· {spoken(duration)}</span> : null}
      </div>
      <div className={styles.titles}>
        <Both value={titles} en={styles.title} ta={styles.titleTa} />
      </div>
      {subtitle ? (
        <div className={styles.subtitles}>
          <Both value={subtitle} en={styles.subtitle} ta={styles.subtitleTa} />
        </div>
      ) : null}
    </div>
  );

  const art = (
    <div className={styles.art}>
      {artwork ? <Image src={artwork} alt="" fill unoptimized className={styles.cover} /> : <Music2 />}
      {playing ? (
        <span aria-hidden className={styles.eq}>
          <span />
          <span />
          <span />
        </span>
      ) : null}
    </div>
  );

  function render(mode: Mode) {
    if (mode === "pip") {
      return (
        <section className={styles.player} data-mode="pip" onKeyDown={onKeyDown} aria-label={`Recording: ${title}`}>
          <div className={styles.head}>
            {art}
            {meta}
          </div>
          {seekBar}
          <div className={styles.transport}>
            {skip(-BACK_SECONDS)}
            {playButton}
            {skip(FORWARD_SECONDS)}
          </div>
        </section>
      );
    }

    const full = mode === "full";
    return (
      <>
        {full && backdrop ? (
          <Image src={backdrop} alt="" fill unoptimized className={styles.stage} />
        ) : null}
        <div className={styles.head}>
          {art}
          <div className={styles.headText}>
            {meta}
            {!full && (description?.en?.trim() || description?.ta?.trim()) ? (
              <div className={styles.descriptions}>
                <Both value={description} en={styles.description} ta={styles.descriptionTa} />
              </div>
            ) : null}
          </div>
        </div>

        {full ? null : seekBar}

        {full ? (
          <div
            ref={chromeRef}
            className={styles.chrome}
            onPointerEnter={() => (overControls.current = true)}
            onPointerLeave={() => (overControls.current = false)}
          >
          {seekBar}
          <div className={styles.row}>
            <div className={styles.side}>
              {rateButton}
              <Btn label={loop ? "Repeat on" : "Repeat"} variant="ring" active={loop} onClick={() => setLoop((l) => !l)}>
                <Repeat />
              </Btn>
            </div>
            <div className={styles.center}>
              {skip(-BACK_SECONDS)}
              <Btn label="Like" active={reaction === "like"} onClick={() => setReaction(reaction === "like" ? null : "like")}>
                <ThumbsUp />
              </Btn>
              {playButton}
              <Btn
                label="Dislike"
                active={reaction === "dislike"}
                onClick={() => setReaction(reaction === "dislike" ? null : "dislike")}
              >
                <ThumbsDown />
              </Btn>
              {skip(FORWARD_SECONDS)}
            </div>
            <div className={`${styles.side} ${styles.end}`}>
              {volumeControl}
              {pipSupported ? (
                <Btn label="Picture-in-picture" variant="ring" onClick={() => void togglePip()}>
                  <PictureInPicture2 />
                </Btn>
              ) : null}
              <Btn label="Exit fullscreen" variant="ring" onClick={() => void toggleFullscreen()}>
                <Minimize />
              </Btn>
            </div>
          </div>
          </div>
        ) : (
          <>
            <div className={styles.transport}>
              {skip(-BACK_SECONDS)}
              {playButton}
              {skip(FORWARD_SECONDS)}
            </div>
            <div className={styles.row}>
              <div className={styles.side}>
                {rateButton}
                <Btn label={loop ? "Repeat on" : "Repeat"} variant="ring" active={loop} onClick={() => setLoop((l) => !l)}>
                  <Repeat />
                </Btn>
              </div>
              <div className={`${styles.side} ${styles.end}`}>
                {volumeControl}
                {pipSupported ? (
                  <Btn label="Picture-in-picture" variant="ring" active={Boolean(pipWindow)} onClick={() => void togglePip()}>
                    <PictureInPicture2 />
                  </Btn>
                ) : null}
                <Btn label="Fullscreen" variant="ring" onClick={() => void toggleFullscreen()}>
                  <Maximize />
                </Btn>
              </div>
            </div>
          </>
        )}
      </>
    );
  }

  return (
    <section
      ref={root}
      className={styles.player}
      data-mode={fullscreen ? "full" : "card"}
      data-idle={(fullscreen && idle) || undefined}
      aria-label={`Recording preview: ${title}`}
      onKeyDown={onKeyDown}
    >
      {pipWindow ? (
        <div className={styles.pipNotice}>
          <PictureInPicture2 />
          <span>Playing in a floating window.</span>
          <button type="button" onClick={() => pipWindow.close()}>
            Bring it back
          </button>
        </div>
      ) : (
        render(fullscreen ? "full" : "card")
      )}
      {pipWindow ? createPortal(render("pip"), pipWindow.document.body) : null}

      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}

      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onLoadedMetadata={({ currentTarget }) => {
          const d = currentTarget.duration;
          setDuration(Number.isFinite(d) ? d : 0);
        }}
        onDurationChange={({ currentTarget }) => {
          if (Number.isFinite(currentTarget.duration)) setDuration(currentTarget.duration);
        }}
        onTimeUpdate={({ currentTarget }) => setPosition(currentTarget.currentTime)}
        onProgress={({ currentTarget }) => {
          const ranges = currentTarget.buffered;
          if (ranges.length) setBuffered(ranges.end(ranges.length - 1));
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => setWaiting(false)}
        onCanPlay={() => setWaiting(false)}
        onError={() => {
          setPlaying(false);
          setWaiting(false);
          setError("Could not load the selected audio file.");
        }}
      />
    </section>
  );
}
