import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  GitBranch,
  Layers,
  Maximize2,
  Mouse,
  Music2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { HotkeyMap } from '../types';
import { DEFAULT_HOTKEYS } from '../utils/hotkeys';

interface WalkthroughChip {
  keys: string;
  label: string;
}

interface WalkthroughStep {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  icon: React.ReactNode;
  chips: WalkthroughChip[];
  spotlightSelector?: string;
  interactiveHint?: string;
  cardPlacement?: 'center' | 'top' | 'bottom' | 'right' | 'left';
  bullets?: string[];
}

interface OnboardingWalkthroughProps {
  isOpen: boolean;
  hotkeys: HotkeyMap;
  paletteOpen: boolean;
  onComplete: () => void;
  onSkip: () => void;
}

interface SpotlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const OnboardingWalkthrough: React.FC<OnboardingWalkthroughProps> = ({
  isOpen,
  hotkeys,
  paletteOpen,
  onComplete,
  onSkip,
}) => {
  const [stepIdx, setStepIdx] = useState(0);
  const [completedInteractive, setCompletedInteractive] = useState<Record<string, boolean>>({});
  const [spotlightRect, setSpotlightRect] = useState<SpotlightRect | null>(null);

  const hk = useMemo(
    () => ({ ...DEFAULT_HOTKEYS, ...(hotkeys || {}) }),
    [hotkeys]
  );

  const steps: WalkthroughStep[] = useMemo(
    () => [
      {
        id: 'welcome',
        title: 'Welcome to Flownet',
        subtitle: 'Spatial Canvas Browser',
        description:
          'Instead of a cramped row of tiny tabs, every webpage lives as an interactive frame on an infinite canvas. Branch research paths, switch cleanly between full-screen splits, and organize workspaces your way.',
        icon: <Compass size={22} />,
        chips: [
          { keys: '9 Steps', label: 'Quick 60-second interactive tour' },
          { keys: 'Esc', label: 'Skip anytime' },
        ],
        cardPlacement: 'center',
      },
      {
        id: 'canvas-mouse',
        title: 'Navigate the Canvas',
        subtitle: 'Mouse & Trackpad Controls',
        description:
          'Moving around your spatial workspace stays out of the way of normal browsing inside webpages.',
        icon: <Mouse size={22} />,
        chips: [
          { keys: 'MMB Drag', label: 'Pan around the canvas' },
          { keys: 'Scroll', label: 'Zoom canvas (scrolls page inside a frame)' },
          { keys: 'Ctrl + Scroll', label: 'Scale webpage zoom %' },
          { keys: 'LMB Drag', label: 'Box-select multiple frames on empty canvas' },
        ],
        interactiveHint: 'Try zooming with Scroll or panning with Middle-Click!',
        cardPlacement: 'center',
      },
      {
        id: 'search-launcher',
        title: 'Open Pages & Search',
        subtitle: 'Instant Command Palette',
        description:
          'Type any URL or search query to open a new frame, or search already-open frame titles and press Enter to zoom straight to them.',
        icon: <Search size={22} />,
        spotlightSelector: '.hud-bottom-center .launcher-pill',
        chips: [
          { keys: hk['command-palette'], label: 'Open Search / URL launcher' },
          { keys: 'Enter', label: 'Open URL, search, or jump to open frame' },
        ],
        interactiveHint: `Try pressing ${hk['command-palette']} or clicking the highlighted Search button!`,
        cardPlacement: 'center',
      },
      {
        id: 'branching',
        title: 'Branch & Organize Frames',
        subtitle: 'Connected Research Trees',
        description:
          'Keep your thought process visible by branching links straight from their source page.',
        icon: <GitBranch size={22} />,
        chips: [
          { keys: 'Middle-Click Link', label: 'Open connected child frame' },
          { keys: 'Drag Top Bar', label: 'Move frame with edge snap (Alt ignores snap)' },
          { keys: 'Alt + Resize', label: 'Lock aspect ratio while resizing' },
          { keys: 'Drag Image', label: 'Drop web or desktop images into image frames' },
        ],
        bullets: [
          'Right-click any frame for Select Branch, Move Branch to Canvas, Keep Frame Alive, and Delete.',
          'Box-select multiple frames to move, delete, or send them to another canvas together.',
        ],
        cardPlacement: 'center',
      },
      {
        id: 'focus-split',
        title: 'Quick Zoom, Focus & Split View',
        subtitle: 'Fast Transitions & Multitasking',
        description:
          'Snap between birds-eye canvas overview, focused single-frame browsing, and side-by-side splits.',
        icon: <Maximize2 size={22} />,
        chips: [
          {
            keys: `Right-Hold + Left-Click`,
            label: `Quick zoom in/out (also Ctrl + 2-finger tap or ${hk['toggle-frame-zoom']})`,
          },
          { keys: hk['toggle-focus'], label: 'Fullscreen Focus Mode (recalls saved split)' },
          { keys: 'Ctrl + Tab', label: 'Frame Switcher (Tab flips Carousel ↔ Grid)' },
          {
            keys: `${hk['frame-back']} / ${hk['frame-forward']}`,
            label: 'Frame Back / Forward (remappable in Settings)',
          },
          { keys: `${hk['undo']} / ${hk['redo']}`, label: 'Undo / Redo canvas actions' },
        ],
        bullets: [
          'While in Focus Mode, drag any frame preview from Ctrl+Tab to a screen edge to create a saved Split View.',
        ],
        cardPlacement: 'center',
      },
      {
        id: 'canvases',
        title: 'Canvases & Private Mode',
        subtitle: 'Separate Workspaces',
        description:
          'Group projects into separate themed canvases with custom emojis and accent colors.',
        icon: <Layers size={22} />,
        spotlightSelector: '.workspace-pill-wrap',
        chips: [
          { keys: 'Canvas Pill', label: 'Create, switch, or edit canvases & colors' },
          { keys: 'Private Mode', label: 'Isolated cookies, no history, no saved logins' },
          { keys: 'Ctrl + Tab', label: 'Canvas Switcher with live mini-maps (when on canvas)' },
        ],
        cardPlacement: 'center',
      },
      {
        id: 'sidebars',
        title: 'Active Frames & Bookmarks Docks',
        subtitle: 'Quick Side Access',
        description:
          'Your left dock tracks every open frame on the current canvas, while the right dock keeps canvas-specific bookmarks ready.',
        icon: <Bookmark size={22} />,
        spotlightSelector: '.favicon-dock',
        chips: [
          { keys: 'Left Dock', label: 'Click to jump, right-click to mute/close' },
          { keys: 'Green Ripple', label: 'Shows frames actively outputting audio' },
          { keys: 'Right Dock', label: 'Drag any frame favicon right to pin a bookmark' },
        ],
        cardPlacement: 'center',
      },
      {
        id: 'hud-tools',
        title: 'Toolbar, Minimap & Music Widget',
        subtitle: 'Built-In Utilities',
        description:
          'Everything sits cleanly along the edges of the canvas without cluttering your webpages.',
        icon: <Music2 size={22} />,
        spotlightSelector: '.hud-bottom-left',
        chips: [
          { keys: hk['fit-view'], label: 'Fit All Frames' },
          { keys: 'Tidy Tree', label: 'Auto-arrange branches cleanly' },
          { keys: hk['bookmarks-vault'], label: 'Bookmarks & Folders Vault' },
          { keys: 'Downloads', label: 'Live progress ring around button' },
          { keys: 'Passwords', label: 'Protected by Windows Hello / system auth' },
          { keys: 'Extensions', label: 'Install & pin browser extensions' },
        ],
        bullets: [
          'Bottom-right Minimap lets you click or drag to jump anywhere on the canvas.',
          'Bottom-left Music Widget streams YouTube Music or Spotify with album art & playhead (disable anytime in Settings → General).',
        ],
        cardPlacement: 'top',
      },
      {
        id: 'done',
        title: "You're Ready to Flow!",
        subtitle: 'Top Everyday Shortcuts',
        description:
          'Customize every hotkey, the Acrylic glass theme, minimap, and music widget anytime in Settings. You can replay this tour from Settings → General.',
        icon: <Sparkles size={22} />,
        chips: [
          { keys: hk['command-palette'], label: 'Open URL / Search' },
          { keys: 'MMB Drag', label: 'Pan Canvas' },
          { keys: 'Middle-Click Link', label: 'Branch Frame' },
          { keys: 'Right-Hold + Left-Click', label: 'Zoom In / Out' },
        ],
        cardPlacement: 'center',
      },
    ],
    [hk]
  );

  const step = steps[stepIdx] || steps[0];
  const isFirst = stepIdx === 0;
  const isLast = stepIdx === steps.length - 1;
  const isInteractiveDone = Boolean(completedInteractive[step.id]);

  // Reset to step 0 each time walkthrough is reopened
  useEffect(() => {
    if (isOpen) {
      setStepIdx(0);
      setCompletedInteractive({});
    }
  }, [isOpen]);

  // Measure spotlight rect when step or window size changes
  useEffect(() => {
    if (!isOpen || !step.spotlightSelector) {
      setSpotlightRect(null);
      return;
    }
    const measure = () => {
      const el = document.querySelector(step.spotlightSelector!);
      if (!el) {
        setSpotlightRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) {
        setSpotlightRect(null);
        return;
      }
      const pad = 8;
      setSpotlightRect({
        left: Math.max(4, r.left - pad),
        top: Math.max(4, r.top - pad),
        width: r.width + pad * 2,
        height: r.height + pad * 2,
      });
    };
    measure();
    window.addEventListener('resize', measure);
    const timer = window.setTimeout(measure, 120);
    return () => {
      window.removeEventListener('resize', measure);
      window.clearTimeout(timer);
    };
  }, [isOpen, step.spotlightSelector, stepIdx]);

  // Interactive Step 2: Detect middle-mouse pan or canvas scroll wheel
  useEffect(() => {
    if (!isOpen || step.id !== 'canvas-mouse' || completedInteractive['canvas-mouse']) {
      return;
    }
    const markDone = () => {
      setCompletedInteractive((prev) => ({ ...prev, 'canvas-mouse': true }));
    };
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 1) markDone();
    };
    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest?.('.walkthrough-card')) {
        markDone();
      }
    };
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('wheel', onWheel, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('wheel', onWheel, true);
    };
  }, [isOpen, step.id, completedInteractive]);

  // Interactive Step 3: Detect when user opens the Search / Command Palette
  useEffect(() => {
    if (!isOpen || step.id !== 'search-launcher') return;
    if (paletteOpen) {
      setCompletedInteractive((prev) => ({ ...prev, 'search-launcher': true }));
    }
  }, [isOpen, step.id, paletteOpen]);

  // Keyboard navigation while walkthrough is open (and command palette is closed)
  useEffect(() => {
    if (!isOpen || paletteOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onSkip();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        if (isLast) onComplete();
        else setStepIdx((i) => Math.min(steps.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        setStepIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, paletteOpen, isLast, steps.length, onComplete, onSkip]);

  if (!isOpen) return null;

  const isInteractiveStep = Boolean(step.interactiveHint);
  const progressPct = ((stepIdx + 1) / steps.length) * 100;

  return (
    <div
      className={`walkthrough-layer ${paletteOpen ? 'palette-active' : ''}`}
      aria-live="polite"
    >
      {/* Glowing spotlight cutout ring (pointer-events: none so user can always click controls live) */}
      {spotlightRect && (
        <div
          className={`walkthrough-spotlight ${isInteractiveStep ? 'interactive' : ''}`}
          style={{
            left: spotlightRect.left,
            top: spotlightRect.top,
            width: spotlightRect.width,
            height: spotlightRect.height,
          }}
        />
      )}

      <div
        className={`walkthrough-card placement-${step.cardPlacement || 'center'}`}
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <div className="walkthrough-progress-track">
          <div
            className="walkthrough-progress-fill"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="walkthrough-header">
          <div className="walkthrough-icon-badge">{step.icon}</div>
          <div className="walkthrough-title-col">
            <div className="walkthrough-eyebrow">
              <span>{step.subtitle}</span>
              <span className="walkthrough-counter">
                {stepIdx + 1} / {steps.length}
              </span>
            </div>
            <h2 className="walkthrough-title">{step.title}</h2>
          </div>
          <button
            type="button"
            className="walkthrough-close-btn"
            onClick={onSkip}
            title="Skip walkthrough (Esc)"
          >
            <X size={16} />
          </button>
        </div>

        <p className="walkthrough-desc">{step.description}</p>

        {step.chips.length > 0 && (
          <div className="walkthrough-chips">
            {step.chips.map((chip, idx) => (
              <div key={idx} className="walkthrough-chip-row">
                <kbd className="walkthrough-kbd">{chip.keys}</kbd>
                <span className="walkthrough-chip-label">{chip.label}</span>
              </div>
            ))}
          </div>
        )}

        {step.bullets && step.bullets.length > 0 && (
          <ul className="walkthrough-bullets">
            {step.bullets.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        )}

        {step.interactiveHint && (
          <div
            className={`walkthrough-try-badge ${isInteractiveDone ? 'done' : ''}`}
          >
            {isInteractiveDone ? (
              <>
                <CheckCircle2 size={15} />
                <span>Nice! Control detected — click Next to continue.</span>
              </>
            ) : (
              <>
                <Sparkles size={14} />
                <span>{step.interactiveHint}</span>
              </>
            )}
          </div>
        )}

        <div className="walkthrough-footer">
          <button
            type="button"
            className="walkthrough-skip-btn"
            onClick={onSkip}
          >
            Skip tour
          </button>

          <div className="walkthrough-dots" aria-label="Walkthrough steps">
            {steps.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                className={`walkthrough-dot ${idx === stepIdx ? 'active' : ''} ${
                  idx < stepIdx ? 'visited' : ''
                }`}
                onClick={() => setStepIdx(idx)}
                title={s.title}
              />
            ))}
          </div>

          <div className="walkthrough-nav-btns">
            {!isFirst && (
              <button
                type="button"
                className="walkthrough-btn secondary"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
              >
                <ChevronLeft size={14} />
                <span>Back</span>
              </button>
            )}
            <button
              type="button"
              className="walkthrough-btn primary"
              onClick={() => {
                if (isLast) onComplete();
                else setStepIdx((i) => Math.min(steps.length - 1, i + 1));
              }}
            >
              <span>{isLast ? 'Start Browsing' : 'Next'}</span>
              {!isLast && <ChevronRight size={14} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
