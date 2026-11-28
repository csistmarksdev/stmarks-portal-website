"use client";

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
import Image from "next/image";
import { useTranslations } from "next-intl";
import {
  useSyncExternalStore,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import type { Locale } from "@/i18n/routing";
import { paletteFromImage, type CoverPalette } from "@/lib/cover-palette";
import { thumbnailOf } from "@/lib/portal-media";
import { cn } from "@/lib/utils";
import type { ImageAsset, LocalizedTextOptional } from "@/types/common";

import styles from "./recording-player.module.css";

interface RecordingPlayerProps {
  /** Shown in the reader's language first, the other beneath it. */
  title: LocalizedTextOptional;
  /** The line under the title - the occasion and who preached. */
  subtitle?: LocalizedTextOptional | null;
  locale: Locale;
  /** Already formatted for the reader, shown beside the length. */
  date?: string;
  src: string;
  background?: ImageAsset | null;
  artwork?: ImageAsset | null;
  /**
   * `none` in lists: a sermon is tens of megabytes and a page of them must
   * not start downloading until someone presses play. `metadata` on a
   * recording's own page, so the length shows before playing.
   */
  preload?: "none" | "metadata";
  /** `h1` on the sermon's own page, where the player is the page. */
  titleAs?: "h1" | "h2" | "p";
  className?: string;
}

/** Fullscreen: how long without activity before the controls step away. */
const IDLE_MS = 3000;
const BACK_SECONDS = 15;
const FORWARD_SECONDS = 30;
const RATES = [1, 1.25, 1.5, 2, 0.75] as const;

/** One player at a time: starting a recording pauses any other on the page. */
const PLAY_EVENT = "recording-player:play";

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

/** The space between a sliding line and the copy that follows it round. */
const GAP_PX = 48;

/**
 * A line that slides left to show itself, as a music player's title does.
 *
 * Only where the stylesheet keeps the line on one row (the phone layout) and
 * only when the text is longer than the row: it waits, slides left until the
 * copy that follows it is where it began, and goes round again. Elsewhere it
 * is plain text - on the desktop the titles wrap instead.
 */
function Marquee({ text }: { text: string }) {
  const box = useRef<HTMLSpanElement>(null);
  /** The text's own width when it overflows its row, in px; 0 when it fits. */
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // Fires once on observe, then on every resize (rotation, a font loading).
    const observer = new ResizeObserver(() => {
      const line = el.firstElementChild as HTMLElement | null;
      const oneRow = getComputedStyle(el).whiteSpace === "nowrap";
      // The first copy's own width (its box, not `scrollWidth`, which is 0 for
      // an inline element), without the gap the running state adds.
      const box = line?.getBoundingClientRect().width ?? 0;
      const natural = Math.round(box - (el.dataset.run !== undefined ? GAP_PX : 0));
      setWidth(oneRow && natural > el.clientWidth + 1 ? natural : 0);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);
  return (
    <span
      ref={box}
      className={styles.marquee}
      data-run={width ? "" : undefined}
      style={
        width
          ? ({
              "--marquee-shift": `${width + GAP_PX}px`,
              // About 32 px a second; the pause at the start is 22% of the cycle.
              "--marquee-time": `${((width + GAP_PX) / 32 / 0.78).toFixed(1)}s`,
            } as CSSProperties)
          : undefined
      }
    >
      <span className={styles.marqueeText}>{text}</span>
      {width ? (
        <span aria-hidden className={styles.marqueeText}>
          {text}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Both languages, the reader's first. A language left empty is skipped, and a
 * second line identical to the first (a name, a number) is not repeated.
 */
function Both({
  value,
  locale,
  en,
  ta,
  as: Tag = "p",
}: {
  value?: LocalizedTextOptional | null;
  locale: Locale;
  en: string;
  ta: string;
  as?: "p" | "span" | "h1" | "h2";
}) {
  const english = value?.en?.trim();
  const tamil = value?.ta?.trim();
  const lines = [
    english ? { lang: "en", text: english, className: en } : null,
    tamil && tamil !== english ? { lang: "ta", text: tamil, className: ta } : null,
  ].filter(Boolean) as { lang: Locale; text: string; className: string }[];
  if (locale === "ta") lines.reverse();
  return (
    <>
      {lines.map((line, index) => {
        // Only the first line carries the heading level; the translation is a
        // plain line under it.
        const El = index === 0 ? Tag : Tag === "span" ? "span" : "p";
        return (
          <El key={line.lang} lang={line.lang} className={line.className}>
            <Marquee text={line.text} />
          </El>
        );
      })}
    </>
  );
}

/**
 * Remembered per recording in this browser: the like / dislike reaction.
 *
 * Read in the initialiser rather than an effect. That is safe from a hydration
 * mismatch only because the reaction is shown in fullscreen alone, which the
 * server never renders.
 */
function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    if (typeof window === "undefined") return initial;
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial; // private mode - remembered for this visit only
    }
  });
  const save = (next: T) => {
    setValue(next);
    try {
      if (next === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };
  return [value, save] as const;
}

/**
 * The artwork tile, from the thumbnail.
 *
 * The tile is at most ~180 px, and the originals behind it run to several
 * megabytes - enough, from a small server, for the image optimiser's upstream
 * fetch to time out and leave a broken image. The thumbnail is already small,
 * so it is loaded as it is; if one is ever missing, the original stands in.
 */
function ArtImage({ url }: { url: string }) {
  const thumb = thumbnailOf(url);
  const [failed, setFailed] = useState(false);
  if (thumb && !failed) {
    return (
      <Image
        src={thumb}
        alt=""
        fill
        unoptimized
        className={styles.cover}
        onError={() => setFailed(true)}
      />
    );
  }
  return <Image src={url} alt="" fill sizes="(max-width: 640px) 80px, 184px" className={styles.cover} />;
}

/**
 * Whether this browser lets a page set the volume. iOS does not - an audio
 * element's volume is the hardware buttons' alone and stays at 1 whatever is
 * assigned - so there the volume row would be a slider that does nothing.
 * Assumed true on the server; checked once in the browser.
 */
let volumeSettable: boolean | undefined;
function canSetVolume() {
  if (volumeSettable === undefined) {
    try {
      const probe = document.createElement("audio");
      probe.volume = 0.5;
      volumeSettable = probe.volume === 0.5;
    } catch {
      volumeSettable = false;
    }
  }
  return volumeSettable;
}
function useVolumeSettable() {
  return useSyncExternalStore(noSubscribe, canSetVolume, () => true);
}

/** Document Picture-in-Picture: Chrome and Edge. False on the server. */
const noSubscribe = () => () => {};
function usePipSupported() {
  return useSyncExternalStore(
    noSubscribe,
    () => "documentPictureInPicture" in window,
    () => false,
  );
}

/** The lock screen, the notification shade and headphone buttons. */
function setMediaSession(
  player: HTMLAudioElement | null,
  details: { title: string; artist: string; artwork?: string },
) {
  if (!("mediaSession" in navigator)) return;
  const session = navigator.mediaSession;
  if (typeof MediaMetadata !== "undefined") {
    session.metadata = new MediaMetadata({
      title: details.title,
      artist: details.artist,
      artwork: details.artwork ? [{ src: details.artwork }] : [],
    });
  }
  session.setActionHandler("play", () => void player?.play());
  session.setActionHandler("pause", () => player?.pause());
  session.setActionHandler("seekbackward", () => player && (player.currentTime -= BACK_SECONDS));
  session.setActionHandler("seekforward", () => player && (player.currentTime += FORWARD_SECONDS));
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
      className={cn(styles.btn, variant === "ring" && styles.ring)}
      data-active={active || undefined}
    >
      {children}
    </button>
  );
}

interface DocumentPictureInPicture {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
}

/** The palette as the CSS custom properties `recording-player.module.css` reads. */
function paletteStyle(palette: CoverPalette | null): CSSProperties | undefined {
  if (!palette) return undefined;
  return {
    "--cover-ground-1": palette.ground1,
    "--cover-ground-2": palette.ground2,
    "--cover-ground-3": palette.ground3,
    ...(palette.accent
      ? {
          "--cover-accent": palette.accent,
          "--cover-accent-glow": palette.accentGlow,
          "--cover-accent-soft": palette.accentSoft,
          "--cover-on-accent": palette.onAccent,
        }
      : {}),
  } as CSSProperties;
}

/**
 * A sermon player - the same scheme as the Portal's preview.
 *
 * A card with the artwork, the "Sermon" badge, length and date, the title in
 * the display serif in both languages, and the line about who preached; a
 * full-width seek bar with elapsed and remaining time; and one row of
 * controls - speed and repeat, back 15 · play · forward 30, then volume,
 * picture-in-picture and fullscreen. Its colours are taken from the cover.
 *
 * Fullscreen lays it out over the cover with the like / dislike reaction in
 * the control row, and after a few quiet seconds of playing the controls step
 * away and the artwork settles - see `.chrome` in the stylesheet.
 * Picture-in-picture moves a compact player into a floating window (Document
 * Picture-in-Picture, Chrome and Edge); the button is hidden elsewhere.
 *
 * There is deliberately no download control.
 *
 * Keyboard, with focus anywhere in the player: Space or K play/pause,
 * J / L back 15 / forward 30, ← / → 5 s, M mute, F fullscreen. The lock screen
 * and headphone buttons work through the Media Session API.
 */
export function RecordingPlayer({
  title: titles,
  subtitle,
  locale,
  date,
  src,
  background,
  artwork,
  preload = "none",
  titleAs = "p",
  className,
}: RecordingPlayerProps) {
  const t = useTranslations("player");
  const id = useId();
  /** For labels and the lock screen: the reader's language, else the other. */
  const title =
    titles[locale]?.trim() || titles.en?.trim() || titles.ta?.trim() || "";
  const subtitleText = subtitle?.[locale]?.trim() || subtitle?.en?.trim() || "";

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
  const [failed, setFailed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  /** Fullscreen, playing, and nobody has touched anything for a while. */
  const [idle, setIdle] = useState(false);
  const chromeRef = useRef<HTMLDivElement>(null);
  const overControls = useRef(false);
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const pipSupported = usePipSupported();
  const volumeWorks = useVolumeSettable();
  const [palette, setPalette] = useState<CoverPalette | null>(null);

  const [reaction, setReaction] = useStored<"like" | "dislike" | null>(
    `recording-reaction:${src}`,
    null,
  );

  const cover = artwork ?? background ?? null;
  const backdrop = background ?? artwork ?? null;
  const ready = duration > 0;
  const played = ready ? (position / duration) * 100 : 0;
  const loaded = ready ? Math.min(100, (buffered / duration) * 100) : 0;

  // The colours, from the cover's tiny preview (already in the page).
  useEffect(() => {
    const source = cover?.blurDataURL ?? cover?.url;
    if (!source) return;
    let live = true;
    void paletteFromImage(source).then((next) => {
      if (live) setPalette(next);
    });
    return () => {
      live = false;
    };
  }, [cover?.blurDataURL, cover?.url]);

  useEffect(() => {
    const onChange = () => {
      setFullscreen(document.fullscreenElement === root.current);
      setIdle(false);
    };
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

  // Another player started: this one stops.
  useEffect(() => {
    const onOtherPlay = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== id) audio.current?.pause();
    };
    window.addEventListener(PLAY_EVENT, onOtherPlay);
    return () => window.removeEventListener(PLAY_EVENT, onOtherPlay);
  }, [id]);

  /*
   * Fullscreen calm: after IDLE_MS with no mouse, touch or key, the controls
   * fade away and the artwork and titles settle into their place. Any
   * activity brings them back. Only while playing - a paused player keeps its
   * controls - and never while the pointer rests on them.
   */
  useEffect(() => {
    // Leaving fullscreen or pausing resets `idle` in their own handlers.
    if (!fullscreen || !playing) return;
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

  // Plain functions: the React compiler memoises them.
  function seek(time: number) {
    const player = audio.current;
    if (!player || !duration) return;
    player.currentTime = Math.min(duration, Math.max(0, time));
    setPosition(player.currentTime);
  }

  async function toggle() {
    const player = audio.current;
    if (!player) return;
    if (!player.paused) {
      player.pause();
      return;
    }
    setFailed(false);
    try {
      if (player.error) player.load();
      await player.play();
    } catch {
      setFailed(true);
    }
  }

  function onPlay() {
    setPlaying(true);
    window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: id }));
    setMediaSession(audio.current, { title, artist: subtitleText, artwork: cover?.url });
  }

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
    // The font variables live on <html>.
    win.document.documentElement.className = document.documentElement.className;
    win.document.documentElement.lang = locale;
    win.document.title = title;
    win.document.body.style.margin = "0";
    win.document.body.style.background = palette?.ground3 ?? "#120e16";
    win.addEventListener("pagehide", () => setPipWindow(null), { once: true });
    setPipWindow(win);
  }

  function onKeyDown(event: KeyboardEvent) {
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

  /** "1 hr 26 min", "58 min" - the length as a person says it. */
  function spoken(seconds: number) {
    const h = Math.floor(seconds / 3600);
    const m = Math.round((seconds % 3600) / 60);
    if (h) return m ? t("lengthHM", { h, m }) : t("lengthH", { h });
    return m ? t("lengthM", { m }) : t("lengthS", { s: Math.round(seconds) });
  }

  /* ---------------------------------------------------------------- parts */

  const playButton = (
    <button
      type="button"
      className={styles.play}
      aria-label={waiting ? t("loading") : playing ? t("pause") : t("play")}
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
      label={seconds < 0 ? t("back") : t("forward")}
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
          aria-label={t("seek")}
          aria-valuetext={`${clock(position)} / ${clock(duration)}`}
          onChange={(event) => seek(event.currentTarget.valueAsNumber)}
        />
      </div>
      <div className={styles.times}>
        <span>{clock(position)}</span>
        <span aria-label={ready ? t("remaining", { time: clock(duration - position) }) : undefined}>
          -{clock(Math.max(0, duration - position))}
        </span>
      </div>
    </div>
  );

  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const volumeControl = (
    <div className={styles.volume}>
      <Btn label={muted ? t("unmute") : t("mute")} onClick={() => setMuted((m) => !m)}>
        <VolumeIcon />
      </Btn>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={muted ? 0 : volume}
        aria-label={t("volume")}
        onChange={(event) => {
          setVolume(event.currentTarget.valueAsNumber);
          setMuted(event.currentTarget.valueAsNumber === 0);
        }}
        style={{ "--level": `${(muted ? 0 : volume) * 100}%` } as CSSProperties}
      />
    </div>
  );

  const rateButton = (
    <button
      type="button"
      className={cn(styles.btn, styles.ring, styles.rate)}
      aria-label={t("speed", { rate })}
      title={t("speed", { rate })}
      onClick={() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length])}
    >
      {rate}×
    </button>
  );

  const repeatButton = (
    <Btn label={loop ? t("repeatOn") : t("repeat")} variant="ring" active={loop} onClick={() => setLoop((l) => !l)}>
      <Repeat />
    </Btn>
  );

  const meta = (heading: "h1" | "h2" | "p") => (
    <div className={styles.meta}>
      <div className={styles.tags}>
        <span className={styles.badge}>
          {/* Tamil has its own class: spaced capitals would break its letters apart. */}
          <span className={locale === "ta" ? styles.badgeTa : styles.badgeEn}>{t("badge")}</span>
        </span>
        {ready ? <span>· {spoken(duration)}</span> : null}
        {date ? <span>· {date}</span> : null}
      </div>
      <div className={styles.titles}>
        <Both value={titles} locale={locale} en={styles.title} ta={styles.titleTa} as={heading} />
      </div>
      {subtitle && (subtitle.en?.trim() || subtitle.ta?.trim()) ? (
        <div className={styles.subtitles}>
          <Both value={subtitle} locale={locale} en={styles.subtitle} ta={styles.subtitleTa} />
        </div>
      ) : null}
    </div>
  );

  const art = (
    <div className={styles.art}>
      {cover ? (
        <ArtImage key={cover.url} url={cover.url} />
      ) : (
        <Music2 />
      )}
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
        <section
          className={styles.player}
          data-mode="pip"
          style={paletteStyle(palette)}
          onKeyDown={onKeyDown}
          aria-label={t("region", { title })}
        >
          <div className={styles.head}>
            {art}
            {meta("p")}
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
    const controls = (
      <div className={styles.row}>
        <div className={styles.side}>
          {rateButton}
          {repeatButton}
        </div>
        <div className={styles.center}>
          {skip(-BACK_SECONDS)}
          {full ? (
            <Btn label={t("like")} active={reaction === "like"} onClick={() => setReaction(reaction === "like" ? null : "like")}>
              <ThumbsUp />
            </Btn>
          ) : null}
          {playButton}
          {full ? (
            <Btn
              label={t("dislike")}
              active={reaction === "dislike"}
              onClick={() => setReaction(reaction === "dislike" ? null : "dislike")}
            >
              <ThumbsDown />
            </Btn>
          ) : null}
          {skip(FORWARD_SECONDS)}
        </div>
        <div className={cn(styles.side, styles.end)}>
          {volumeControl}
          {pipSupported ? (
            <Btn label={t("pip")} variant="ring" active={Boolean(pipWindow)} onClick={() => void togglePip()}>
              <PictureInPicture2 />
            </Btn>
          ) : null}
          <Btn label={full ? t("exitFullscreen") : t("fullscreen")} variant="ring" onClick={() => void toggleFullscreen()}>
            {full ? <Minimize /> : <Maximize />}
          </Btn>
        </div>
      </div>
    );

    /*
      A phone: the iOS "Now Playing" arrangement in this player's own style -
      speed, back 15, the round play, forward 30 and repeat on one row, then
      the volume row (only where the browser lets a page set volume - not
      iOS). The same buttons as the desktop, arranged for a phone. No fullscreen and no picture-in-picture.
      Shown in place of `controls` by a container query.
    */
    const handheld = (
      <div className={styles.handheld}>
        <div className={styles.handheldRow}>
          {rateButton}
          {skip(-BACK_SECONDS)}
          {playButton}
          {skip(FORWARD_SECONDS)}
          {repeatButton}
        </div>

        {/* The desktop's own volume control, across its own row. */}
        {volumeWorks ? <div className={styles.handheldVolume}>{volumeControl}</div> : null}
      </div>
    );

    return (
      <>
        {full && backdrop ? (
          <Image src={backdrop.url} alt="" fill unoptimized className={styles.stage} />
        ) : null}
        <div className={styles.head}>
          {art}
          {meta(full ? "p" : titleAs)}
        </div>

        {full ? (
          <div
            ref={chromeRef}
            className={styles.chrome}
            onPointerEnter={() => (overControls.current = true)}
            onPointerLeave={() => (overControls.current = false)}
          >
            {seekBar}
            {controls}
          </div>
        ) : (
          <>
            {seekBar}
            <div className={styles.deskOnly}>{controls}</div>
            {handheld}
          </>
        )}
      </>
    );
  }

  return (
    <section
      ref={root}
      className={cn(styles.player, className)}
      data-mode={fullscreen ? "full" : "card"}
      data-idle={(fullscreen && idle) || undefined}
      style={paletteStyle(palette)}
      aria-label={t("region", { title })}
      onKeyDown={onKeyDown}
    >
      {pipWindow ? (
        <div className={styles.pipNotice}>
          <PictureInPicture2 />
          <span>{t("pipNotice")}</span>
          <button type="button" onClick={() => pipWindow.close()}>
            {t("bringBack")}
          </button>
        </div>
      ) : (
        render(fullscreen ? "full" : "card")
      )}
      {pipWindow ? createPortal(render("pip"), pipWindow.document.body) : null}

      {failed ? (
        <p role="alert" className={styles.error}>
          {t("error")}
        </p>
      ) : null}

      <audio
        ref={audio}
        src={src}
        preload={preload}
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
        onPlay={onPlay}
        onPause={() => {
          setPlaying(false);
          setIdle(false);
        }}
        onEnded={() => setPlaying(false)}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => setWaiting(false)}
        onCanPlay={() => setWaiting(false)}
        onError={() => {
          setPlaying(false);
          setWaiting(false);
          setFailed(true);
        }}
      />
    </section>
  );
}
